import "server-only";
import { supabaseAdmin } from "./supabase/server";

// Google Calendar write-through for the web app. Writes go to Google first,
// then the returned event is upserted into Supabase immediately so every
// client (web via postgres_changes, Pi via broadcast ping) updates without
// waiting for the next 10-minute poll. mapEvent mirrors
// api/supabase/functions/_shared/google.ts: keep the two in sync.

const API = "https://www.googleapis.com/calendar/v3";

export class GoogleReauthRequired extends Error {}

export async function getAccessToken(userId: string): Promise<string> {
  const db = supabaseAdmin();
  const { data: acct, error } = await db.from("google_accounts")
    .select("refresh_token, access_token, access_token_expires_at, needs_reauth")
    .eq("user_id", userId).single();
  if (error || !acct) throw new GoogleReauthRequired("Google account not connected");
  if (acct.needs_reauth) throw new GoogleReauthRequired("Google access expired; sign in again");

  if (acct.access_token && acct.access_token_expires_at &&
      new Date(acct.access_token_expires_at).getTime() - Date.now() > 60_000) {
    return acct.access_token;
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: acct.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const body = await res.json();
  if (!res.ok) {
    if (body.error === "invalid_grant") {
      await db.from("google_accounts").update({ needs_reauth: true }).eq("user_id", userId);
      throw new GoogleReauthRequired("Google access revoked; sign in again");
    }
    throw new Error(`Google token refresh failed: ${res.status}`);
  }
  await db.from("google_accounts").update({
    access_token: body.access_token,
    access_token_expires_at: new Date(Date.now() + body.expires_in * 1000).toISOString(),
  }).eq("user_id", userId);
  return body.access_token;
}

export interface EventInput {
  title: string;
  allDay: boolean;
  /** Timed: ISO instant. All-day: YYYY-MM-DD. */
  start: string;
  /** Timed: ISO instant. All-day: YYYY-MM-DD, exclusive. */
  end: string;
  location?: string | null;
  description?: string | null;
  timeZone?: string;
}

function toGoogleBody(input: Partial<EventInput>) {
  const body: Record<string, unknown> = {};
  if (input.title !== undefined) body.summary = input.title;
  if (input.location !== undefined) body.location = input.location ?? "";
  if (input.description !== undefined) body.description = input.description ?? "";
  if (input.start !== undefined && input.end !== undefined) {
    if (input.allDay) {
      body.start = { date: input.start.slice(0, 10), dateTime: null };
      body.end = { date: input.end.slice(0, 10), dateTime: null };
    } else {
      body.start = { dateTime: new Date(input.start).toISOString(), timeZone: input.timeZone, date: null };
      body.end = { dateTime: new Date(input.end).toISOString(), timeZone: input.timeZone, date: null };
    }
  }
  return body;
}

async function gfetch(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
  if (res.status === 204 || res.status === 410) return null; // deleted / already gone
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error?.message ?? `Google API ${res.status}`);
  return body;
}

interface CalRow { id: string; google_calendar_id: string; access_role: string; user_id: string }

async function loadCalendar(userId: string, calendarId: string): Promise<CalRow> {
  const { data, error } = await supabaseAdmin().from("calendars")
    .select("id, google_calendar_id, access_role, user_id")
    .eq("id", calendarId).eq("user_id", userId).single();
  if (error || !data) throw new Error("Calendar not found");
  if (data.access_role !== "owner" && data.access_role !== "writer") throw new Error("Calendar is read-only");
  return data;
}

async function upsertFromGoogle(item: GEvent, userId: string, calendarRowId: string) {
  const { data, error } = await supabaseAdmin().from("events")
    .upsert(mapEvent(item, userId, calendarRowId), { onConflict: "calendar_id,google_event_id" })
    .select("id").single();
  if (error) throw error;
  return data.id as string;
}

export async function createEvent(userId: string, calendarId: string, input: EventInput) {
  const cal = await loadCalendar(userId, calendarId);
  const token = await getAccessToken(userId);
  const item = await gfetch(token, `/calendars/${encodeURIComponent(cal.google_calendar_id)}/events`, {
    method: "POST",
    body: JSON.stringify(toGoogleBody(input)),
  });
  return upsertFromGoogle(item, userId, cal.id);
}

async function loadEvent(userId: string, eventId: string) {
  const { data, error } = await supabaseAdmin().from("events")
    .select("id, calendar_id, google_event_id").eq("id", eventId).eq("user_id", userId).single();
  if (error || !data) throw new Error("Event not found");
  return data;
}

export async function updateEvent(
  userId: string,
  eventId: string,
  input: Partial<EventInput> & { calendarId?: string },
) {
  const ev = await loadEvent(userId, eventId);
  const cal = await loadCalendar(userId, ev.calendar_id);
  const token = await getAccessToken(userId);
  const base = `/calendars/${encodeURIComponent(cal.google_calendar_id)}/events/${encodeURIComponent(ev.google_event_id)}`;
  let item = await gfetch(token, base, { method: "PATCH", body: JSON.stringify(toGoogleBody(input)) });

  if (input.calendarId && input.calendarId !== cal.id) {
    const dest = await loadCalendar(userId, input.calendarId);
    item = await gfetch(token, `${base}/move?destination=${encodeURIComponent(dest.google_calendar_id)}`, {
      method: "POST",
    });
    // Keep app-only fields across the move.
    const { data: old } = await supabaseAdmin().from("events")
      .select("completed_at, notes").eq("id", ev.id).single();
    await supabaseAdmin().from("events").delete().eq("id", ev.id);
    const newId = await upsertFromGoogle(item, userId, dest.id);
    if (old) await supabaseAdmin().from("events").update(old).eq("id", newId);
    return newId;
  }
  return upsertFromGoogle(item, userId, cal.id);
}

export async function deleteEvent(userId: string, eventId: string) {
  const ev = await loadEvent(userId, eventId);
  const cal = await loadCalendar(userId, ev.calendar_id);
  const token = await getAccessToken(userId);
  await gfetch(
    token,
    `/calendars/${encodeURIComponent(cal.google_calendar_id)}/events/${encodeURIComponent(ev.google_event_id)}`,
    { method: "DELETE" },
  );
  await supabaseAdmin().from("events").delete().eq("id", ev.id);
}

/** Kicks the sync-calendars edge function for one user. */
export async function triggerSync(userId: string) {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/sync-calendars`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SYNC_SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId }),
  });
  return res.json().catch(() => ({ status: res.status }));
}

// ---------------------------------------------------------------------------
type GEvent = Record<string, any>;

const GOOGLE_EVENT_COLORS: Record<string, string> = {
  "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73", "5": "#f6bf26", "6": "#f4511e",
  "7": "#039be5", "8": "#616161", "9": "#3f51b5", "10": "#0b8043", "11": "#d50000",
};

function addDaysStr(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function mapEvent(item: GEvent, userId: string, calendarRowId: string) {
  const allDay = Boolean(item.start?.date);
  const startDate: string | null = allDay ? item.start.date : null;
  const endDate: string | null = allDay ? (item.end?.date ?? addDaysStr(item.start.date, 1)) : null;
  const startAt = allDay ? `${startDate}T00:00:00Z` : new Date(item.start.dateTime).toISOString();
  const endAt = allDay
    ? `${endDate}T00:00:00Z`
    : new Date(item.end?.dateTime ?? item.start.dateTime).toISOString();
  const video = item.conferenceData?.entryPoints?.find((e: GEvent) => e.entryPointType === "video");
  return {
    user_id: userId,
    calendar_id: calendarRowId,
    google_event_id: item.id as string,
    recurring_event_id: item.recurringEventId ?? null,
    etag: item.etag ?? null,
    status: item.status ?? "confirmed",
    title: item.summary || "(No title)",
    description: item.description ?? null,
    location: item.location ?? null,
    html_link: item.htmlLink ?? null,
    conference_url: item.hangoutLink ?? video?.uri ?? null,
    organizer_email: item.organizer?.email ?? null,
    attendees: (item.attendees ?? []).map((a: GEvent) => ({
      email: a.email,
      name: a.displayName ?? null,
      response: a.responseStatus ?? null,
      self: a.self ?? false,
    })),
    color: item.colorId ? GOOGLE_EVENT_COLORS[item.colorId] ?? null : null,
    transparency: item.transparency ?? "opaque",
    all_day: allDay,
    start_at: startAt,
    end_at: endAt < startAt ? startAt : endAt,
    start_date: startDate,
    end_date: endDate,
    google_updated_at: item.updated ?? null,
  };
}
