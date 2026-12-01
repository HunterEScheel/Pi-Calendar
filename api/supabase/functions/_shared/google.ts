// Minimal Google Calendar REST client (fetch only, no SDK) for Deno edge functions.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";

export class GoogleAuthError extends Error {}
export class SyncTokenExpired extends Error {}

export interface GoogleAccountRow {
  user_id: string;
  refresh_token: string;
  access_token: string | null;
  access_token_expires_at: string | null;
}

export interface AccessToken {
  token: string;
  expiresAt: Date;
  refreshed: boolean;
}

export async function getAccessToken(acct: GoogleAccountRow): Promise<AccessToken> {
  if (
    acct.access_token &&
    acct.access_token_expires_at &&
    new Date(acct.access_token_expires_at).getTime() - Date.now() > 60_000
  ) {
    return { token: acct.access_token, expiresAt: new Date(acct.access_token_expires_at), refreshed: false };
  }
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!,
      client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
      refresh_token: acct.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const body = await res.json();
  if (!res.ok) {
    if (body.error === "invalid_grant") throw new GoogleAuthError("refresh token revoked or expired");
    throw new Error(`token refresh failed: ${res.status} ${JSON.stringify(body)}`);
  }
  return {
    token: body.access_token,
    expiresAt: new Date(Date.now() + body.expires_in * 1000),
    refreshed: true,
  };
}

async function gget(token: string, path: string, params: Record<string, string>) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 410) throw new SyncTokenExpired();
  if (res.status === 401) throw new GoogleAuthError("access token rejected");
  if (!res.ok) throw new Error(`GET ${path} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

export interface GCalendarListEntry {
  id: string;
  summary: string;
  summaryOverride?: string;
  description?: string;
  backgroundColor?: string;
  timeZone?: string;
  accessRole: string;
  primary?: boolean;
  deleted?: boolean;
}

export async function listCalendars(token: string): Promise<GCalendarListEntry[]> {
  const out: GCalendarListEntry[] = [];
  let pageToken: string | undefined;
  do {
    const params: Record<string, string> = { maxResults: "250" };
    if (pageToken) params.pageToken = pageToken;
    const page = await gget(token, "/users/me/calendarList", params);
    out.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out.filter((c) => !c.deleted);
}

// deno-lint-ignore no-explicit-any
export type GEvent = Record<string, any>;

export interface EventsPage {
  items: GEvent[];
  nextSyncToken: string;
}

/**
 * Full sync (window) when syncToken is null, otherwise incremental.
 * Throws SyncTokenExpired on 410 so the caller can fall back to a full sync.
 */
export async function listEvents(
  token: string,
  calendarId: string,
  opts: { syncToken?: string | null; timeMin?: string; timeMax?: string },
): Promise<EventsPage> {
  const items: GEvent[] = [];
  let pageToken: string | undefined;
  let nextSyncToken = "";
  do {
    const params: Record<string, string> = { singleEvents: "true", maxResults: "2500" };
    if (opts.syncToken) {
      params.syncToken = opts.syncToken;
    } else {
      if (opts.timeMin) params.timeMin = opts.timeMin;
      if (opts.timeMax) params.timeMax = opts.timeMax;
      params.showDeleted = "false";
    }
    if (pageToken) params.pageToken = pageToken;
    const page = await gget(token, `/calendars/${encodeURIComponent(calendarId)}/events`, params);
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
    if (page.nextSyncToken) nextSyncToken = page.nextSyncToken;
  } while (pageToken);
  return { items, nextSyncToken };
}

const GOOGLE_EVENT_COLORS: Record<string, string> = {
  "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73", "5": "#f6bf26", "6": "#f4511e",
  "7": "#039be5", "8": "#616161", "9": "#3f51b5", "10": "#0b8043", "11": "#d50000",
};

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Map a Google event to an events row (sync-owned columns only). */
export function mapEvent(item: GEvent, userId: string, calendarRowId: string) {
  const allDay = Boolean(item.start?.date);
  const startDate: string | null = allDay ? item.start.date : null;
  const endDate: string | null = allDay ? (item.end?.date ?? addDays(item.start.date, 1)) : null;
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
