import type { Db } from "./db.ts";
import { HORIZON_DAYS, expand, windowFor, type SeriesSpec } from "./recurrence.ts";
import { formatWall, parseWall, utcToWall } from "./tz.ts";

// Event writes. Callers pass a user-scoped client (RLS enforces ownership) or,
// for the cron job, the admin client.

export interface EventInput {
  calendarId: string;
  /** Other calendars this event also belongs to (the event spans their columns). */
  alsoCalendarIds?: string[];
  title: string;
  allDay: boolean;
  /** Timed: ISO instant. All-day: YYYY-MM-DD. */
  start: string;
  /** Timed: ISO instant. All-day: YYYY-MM-DD, exclusive. */
  end: string;
  location?: string | null;
  description?: string | null;
  transparency?: "opaque" | "transparent";
  /** IANA zone the user is in; recurring events repeat in this zone's wall time. */
  timeZone: string;
  /** RRULE body for a recurring event; null/undefined = one-off. */
  rrule?: string | null;
}

export type Scope = "this" | "all";

/** Extra calendars, de-duplicated and never including the main calendar. */
function alsoIds(input: Pick<EventInput, "calendarId" | "alsoCalendarIds">): string[] {
  return [...new Set((input.alsoCalendarIds ?? []).filter((id) => id !== input.calendarId))];
}

interface SeriesRow {
  id: string;
  user_id: string;
  calendar_id: string;
  also_calendar_ids: string[];
  title: string;
  description: string | null;
  location: string | null;
  conference_url: string | null;
  color: string | null;
  transparency: string;
  all_day: boolean;
  rrule: string;
  dtstart_local: string;
  time_zone: string;
  duration_minutes: number;
  duration_days: number;
  exdates: string[];
  materialized_until: string | null;
}

const SERIES_COLS =
  "id, user_id, calendar_id, also_calendar_ids, title, description, location, conference_url, color, transparency, all_day, rrule, dtstart_local, time_zone, duration_minutes, duration_days, exdates, materialized_until";

function check<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as NonNullable<T>;
}

function timing(input: Pick<EventInput, "allDay" | "start" | "end">) {
  if (input.allDay) {
    const startDate = input.start.slice(0, 10);
    let endDate = input.end.slice(0, 10);
    if (endDate <= startDate) endDate = new Date(Date.parse(`${startDate}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
    return { all_day: true, start_at: `${startDate}T00:00:00Z`, end_at: `${endDate}T00:00:00Z`, start_date: startDate, end_date: endDate };
  }
  const s = new Date(input.start);
  const e = new Date(input.end);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) throw new Error("Invalid date");
  return { all_day: false, start_at: s.toISOString(), end_at: (e < s ? s : e).toISOString(), start_date: null, end_date: null };
}

function seriesSpec(s: SeriesRow): SeriesSpec {
  return {
    rrule: s.rrule,
    dtstartLocal: String(s.dtstart_local).replace(" ", "T"),
    timeZone: s.time_zone,
    allDay: s.all_day,
    durationMinutes: s.duration_minutes,
    durationDays: s.duration_days,
    exdates: s.exdates ?? [],
  };
}

function templateFields(s: Pick<SeriesRow, "title" | "description" | "location" | "conference_url" | "color" | "transparency">) {
  return {
    title: s.title,
    description: s.description,
    location: s.location,
    conference_url: s.conference_url,
    color: s.color,
    transparency: s.transparency,
  };
}

/**
 * Writes occurrence rows for a series. "replace" regenerates the whole series
 * (after an edit/import); "append" only adds rows past what already exists.
 * Exception rows (individually edited occurrences) are never touched, and
 * app-only fields (completed_at, notes) survive because upserts don't send them.
 */
export async function materialize(db: Db, s: SeriesRow, mode: "replace" | "append", now = new Date()) {
  const spec = seriesSpec(s);
  const win = windowFor(spec, now);
  const from = mode === "append" && s.materialized_until ? new Date(s.materialized_until) : win.from;
  const occ = expand(spec, from, win.to);

  const exceptions = new Set(
    check(await db.from("events").select("original_start").eq("series_id", s.id).eq("is_exception", true))
      .map((r: { original_start: string }) => new Date(r.original_start).toISOString()),
  );
  const rows = occ
    .filter((o) => !exceptions.has(o.originalStart))
    .map((o) => ({
      user_id: s.user_id,
      calendar_id: s.calendar_id,
      also_calendar_ids: s.also_calendar_ids ?? [],
      series_id: s.id,
      original_start: o.originalStart,
      is_exception: false,
      ...templateFields(s),
      all_day: s.all_day,
      start_at: o.startAt,
      end_at: o.endAt,
      start_date: o.startDate,
      end_date: o.endDate,
    }));

  for (let i = 0; i < rows.length; i += 500) {
    check(await db.from("events").upsert(rows.slice(i, i + 500), {
      onConflict: "series_id,original_start",
      ignoreDuplicates: mode === "append",
    }));
  }

  if (mode === "replace") {
    // Remove generated rows that are no longer part of the rule.
    const keep = new Set(rows.map((r) => r.original_start));
    const existing = check(await db.from("events").select("id, original_start").eq("series_id", s.id).eq("is_exception", false));
    const stale = existing
      .filter((r: { original_start: string }) => !keep.has(new Date(r.original_start).toISOString()))
      .map((r: { id: string }) => r.id);
    for (let i = 0; i < stale.length; i += 300) {
      check(await db.from("events").delete().in("id", stale.slice(i, i + 300)));
    }
  }
  check(await db.from("event_series").update({ materialized_until: win.to.toISOString() }).eq("id", s.id));
  return rows.length;
}

function seriesTimingFrom(input: EventInput) {
  const t = timing(input);
  if (t.all_day) {
    const days = Math.max(1, Math.round((Date.parse(t.end_at) - Date.parse(t.start_at)) / 86400_000));
    return { all_day: true, dtstart_local: `${t.start_date}T00:00:00`, duration_days: days, duration_minutes: 0 };
  }
  const wall = utcToWall(new Date(t.start_at), input.timeZone);
  return {
    all_day: false,
    dtstart_local: formatWall(wall),
    duration_minutes: Math.round((Date.parse(t.end_at) - Date.parse(t.start_at)) / 60_000),
    duration_days: 1,
  };
}

async function createSeries(db: Db, userId: string, input: EventInput) {
  const row = check(await db.from("event_series").insert({
    user_id: userId,
    calendar_id: input.calendarId,
    also_calendar_ids: alsoIds(input),
    title: input.title,
    description: input.description ?? null,
    location: input.location ?? null,
    transparency: input.transparency ?? "opaque",
    rrule: input.rrule!.replace(/^RRULE:/i, ""),
    time_zone: input.timeZone,
    ...seriesTimingFrom(input),
  }).select(SERIES_COLS).single()) as SeriesRow;
  await materialize(db, row, "replace");
  return row.id;
}

export async function createEvent(db: Db, userId: string, input: EventInput): Promise<string> {
  if (input.rrule) return createSeries(db, userId, input);
  const row = check(await db.from("events").insert({
    user_id: userId,
    calendar_id: input.calendarId,
    also_calendar_ids: alsoIds(input),
    title: input.title,
    description: input.description ?? null,
    location: input.location ?? null,
    transparency: input.transparency ?? "opaque",
    ...timing(input),
  }).select("id").single()) as { id: string };
  return row.id;
}

async function loadEvent(db: Db, id: string) {
  return check(await db.from("events")
    .select("id, user_id, calendar_id, series_id, original_start, start_at, all_day, start_date")
    .eq("id", id).single()) as {
      id: string; user_id: string; calendar_id: string; series_id: string | null; original_start: string | null;
      start_at: string; all_day: boolean; start_date: string | null;
    };
}

async function loadSeries(db: Db, id: string) {
  return check(await db.from("event_series").select(SERIES_COLS).eq("id", id).single()) as SeriesRow;
}

export async function updateEvent(db: Db, id: string, input: EventInput, scope: Scope): Promise<string> {
  const ev = await loadEvent(db, id);
  const fields = {
    calendar_id: input.calendarId,
    also_calendar_ids: alsoIds(input),
    title: input.title,
    description: input.description ?? null,
    location: input.location ?? null,
    transparency: input.transparency ?? "opaque",
  };

  // One-off event (optionally becoming recurring).
  if (!ev.series_id) {
    if (input.rrule) {
      const newId = await createSeries(db, ev.user_id, input);
      check(await db.from("events").delete().eq("id", ev.id));
      return newId;
    }
    check(await db.from("events").update({ ...fields, ...timing(input) }).eq("id", ev.id));
    return ev.id;
  }

  if (scope === "this") {
    check(await db.from("events").update({ ...fields, ...timing(input), is_exception: true }).eq("id", ev.id));
    return ev.id;
  }

  // scope === "all"
  const s = await loadSeries(db, ev.series_id);
  if (!input.rrule) {
    // "Does not repeat": collapse the series into this one event.
    const newId = await createEvent(db, ev.user_id, { ...input, rrule: null });
    check(await db.from("event_series").delete().eq("id", s.id));
    return newId;
  }

  // Shift the series start by however much this occurrence moved (in wall time).
  const t = seriesTimingFrom(input);
  let dtstartLocal = t.dtstart_local;
  if (ev.original_start) {
    if (t.all_day) {
      const delta = Date.parse(`${t.dtstart_local.slice(0, 10)}T00:00:00Z`) - Date.parse(ev.original_start);
      dtstartLocal = formatWall(new Date(parseWall(String(s.dtstart_local).slice(0, 10)).getTime() + delta)).slice(0, 10) + "T00:00:00";
    } else {
      const wallOrig = s.all_day
        ? parseWall(ev.original_start.slice(0, 10))
        : utcToWall(new Date(ev.original_start), s.time_zone);
      const delta = parseWall(t.dtstart_local).getTime() - wallOrig.getTime();
      const base = s.all_day ? parseWall(String(s.dtstart_local).slice(0, 10)) : parseWall(String(s.dtstart_local).replace(" ", "T"));
      dtstartLocal = formatWall(new Date(base.getTime() + delta));
    }
  }
  const timingChanged = dtstartLocal !== String(s.dtstart_local).replace(" ", "T") || t.all_day !== s.all_day;
  const updated = check(await db.from("event_series").update({
    ...fields,
    rrule: input.rrule.replace(/^RRULE:/i, ""),
    all_day: t.all_day,
    dtstart_local: dtstartLocal,
    duration_minutes: t.duration_minutes,
    duration_days: t.duration_days,
    time_zone: s.time_zone,
    // Moving the series invalidates per-occurrence exclusions.
    ...(timingChanged ? { exdates: [] } : {}),
  }).eq("id", s.id).select(SERIES_COLS).single()) as SeriesRow;

  // Keep exceptions on the same calendars as their series.
  check(await db.from("events")
    .update({ calendar_id: input.calendarId, also_calendar_ids: alsoIds(input) })
    .eq("series_id", s.id).eq("is_exception", true));
  await materialize(db, updated, "replace");
  return ev.id;
}

export async function deleteEvent(db: Db, id: string, scope: Scope) {
  const ev = await loadEvent(db, id);
  if (!ev.series_id) {
    check(await db.from("events").delete().eq("id", ev.id));
    return;
  }
  if (scope === "all") {
    check(await db.from("event_series").delete().eq("id", ev.series_id));
    return;
  }
  const s = await loadSeries(db, ev.series_id);
  if (ev.original_start) {
    check(await db.from("event_series").update({ exdates: [...(s.exdates ?? []), ev.original_start] }).eq("id", s.id));
  }
  check(await db.from("events").delete().eq("id", ev.id));
}

/** Daily job: extend every series whose materialized window is running out. */
export async function extendAllSeries(admin: Db, now = new Date()) {
  const threshold = new Date(now.getTime() + (HORIZON_DAYS - 30) * 86400_000).toISOString();
  const rows = check(await admin.from("event_series").select(SERIES_COLS)
    .or(`materialized_until.is.null,materialized_until.lt.${threshold}`).limit(500)) as SeriesRow[];
  let added = 0;
  for (const s of rows) added += await materialize(admin, s, "append", now);
  return { series: rows.length, added };
}

export { materialize as materializeSeries, type SeriesRow, SERIES_COLS };
