import "server-only";
import type { Db } from "./supabase/server";
import { parseIcs } from "./ics";
import { SERIES_COLS, materializeSeries, type SeriesRow } from "./events-server";
import { PALETTE } from "./types";

export interface ImportResult {
  calendarId: string;
  calendarName: string;
  events: number;
  series: number;
  overrides: number;
  skipped: number;
}

function check<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as NonNullable<T>;
}

/**
 * Imports an .ics file into a calendar. Re-importing the same file updates
 * events in place (matched by UID) instead of duplicating them, and keeps
 * completion marks and notes.
 */
export async function importIcs(
  db: Db,
  userId: string,
  text: string,
  opts: { calendarId?: string; newCalendarName?: string; fileName?: string; timeZone: string },
): Promise<ImportResult> {
  const parsed = parseIcs(text, opts.timeZone);

  let calendarId = opts.calendarId;
  let calendarName: string;
  if (calendarId) {
    const cal = check(await db.from("calendars").select("id, name").eq("id", calendarId).single()) as { name: string };
    calendarName = cal.name;
  } else {
    calendarName = (opts.newCalendarName || parsed.calendarName || opts.fileName?.replace(/\.ics$/i, "") || "Imported").slice(0, 200);
    const { count: n } = await db.from("calendars").select("id", { count: "exact", head: true });
    const cal = check(await db.from("calendars").insert({
      user_id: userId,
      name: calendarName,
      source: "ics",
      color: PALETTE[(n ?? 0) % PALETTE.length],
      sort_order: n ?? 0,
    }).select("id").single()) as { id: string };
    calendarId = cal.id;
  }

  const base = (f: { title: string; description: string | null; location: string | null; conferenceUrl: string | null; transparency: string }) => ({
    user_id: userId,
    calendar_id: calendarId,
    title: f.title.slice(0, 1024),
    description: f.description,
    location: f.location,
    conference_url: f.conferenceUrl,
    transparency: f.transparency,
  });

  // One-off events: upsert by UID.
  const singles = parsed.singles.map((s) => ({
    ...base(s),
    ical_uid: s.uid,
    all_day: s.allDay,
    start_at: s.startAt,
    end_at: s.endAt,
    start_date: s.startDate,
    end_date: s.endDate,
  }));
  for (let i = 0; i < singles.length; i += 500) {
    check(await db.from("events").upsert(singles.slice(i, i + 500), { onConflict: "calendar_id,ical_uid" }));
  }

  // Cancelled occurrences become exdates on their series.
  const extraEx = new Map<string, string[]>();
  for (const o of parsed.overrides.filter((o) => o.cancelled)) {
    extraEx.set(o.uid, [...(extraEx.get(o.uid) ?? []), o.recurrenceId]);
  }

  // Series: upsert by UID, then regenerate occurrences.
  const seriesByUid = new Map<string, string>();
  for (const s of parsed.series) {
    const row = check(await db.from("event_series").upsert({
      ...base(s),
      ical_uid: s.uid,
      all_day: s.allDay,
      rrule: s.rrule,
      dtstart_local: s.dtstartLocal,
      time_zone: s.timeZone,
      duration_minutes: s.durationMinutes,
      duration_days: s.durationDays,
      exdates: [...new Set([...s.exdates, ...(extraEx.get(s.uid) ?? [])])],
    }, { onConflict: "calendar_id,ical_uid" }).select(SERIES_COLS).single()) as SeriesRow;
    seriesByUid.set(s.uid, row.id);
    await materializeSeries(db, row, "replace");
  }

  // Modified occurrences: store as exception rows of their series.
  let overrides = 0;
  for (const o of parsed.overrides) {
    const seriesId = seriesByUid.get(o.uid);
    if (o.cancelled) {
      if (seriesId) check(await db.from("events").delete().eq("series_id", seriesId).eq("original_start", o.recurrenceId));
      continue;
    }
    const timing = { all_day: o.allDay, start_at: o.startAt, end_at: o.endAt, start_date: o.startDate, end_date: o.endDate };
    if (seriesId) {
      check(await db.from("events").upsert(
        { ...base(o), ...timing, series_id: seriesId, original_start: o.recurrenceId, is_exception: true },
        { onConflict: "series_id,original_start" },
      ));
    } else {
      // Orphan override (its series wasn't in the file): keep it as a one-off.
      check(await db.from("events").upsert({ ...base(o), ...timing, ical_uid: `${o.uid}#${o.recurrenceId}` }, { onConflict: "calendar_id,ical_uid" }));
    }
    overrides++;
  }

  return {
    calendarId: calendarId!,
    calendarName,
    events: singles.length,
    series: parsed.series.length,
    overrides,
    skipped: parsed.skipped,
  };
}
