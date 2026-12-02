import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { LOCATION_COLUMNS, type Location } from "./types";
import { addDays, toDateString } from "./time";
import { commonWhere, resolveWhere, whereKey, type DayPick, type DayWhere } from "./where";

export { resolveWhere, commonWhere, type DayPick, type DayWhere };

/**
 * Loads the location list and per-person picks for [start, end), live-updating
 * through Realtime. Days are plain calendar dates (no time zone).
 * `peopleIds` are the calendars that count as people (have their own column).
 */
export function useDayLocations(start: Date, end: Date, peopleIds: string[]) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [picks, setPicks] = useState<Map<string, string>>(new Map());

  const from = toDateString(start);
  const to = toDateString(addDays(end, -1));

  const loadLocations = useCallback(async () => {
    const { data } = await supabase.from("locations").select(LOCATION_COLUMNS).order("sort_order").order("name");
    if (data) setLocations(data as Location[]);
  }, []);

  const loadPicks = useCallback(async () => {
    const { data } = await supabase.from("day_locations").select("day, calendar_id, location_id").gte("day", from).lte("day", to);
    if (data) setPicks(new Map((data as DayPick[]).map((r) => [whereKey(r.day, r.calendar_id), r.location_id])));
  }, [from, to]);

  useEffect(() => {
    loadLocations();
  }, [loadLocations]);
  useEffect(() => {
    loadPicks();
  }, [loadPicks]);

  useEffect(() => {
    const ch = supabase
      .channel("picalendar-locations")
      .on("postgres_changes", { event: "*", schema: "picalendar", table: "locations" }, () => loadLocations())
      .on("postgres_changes", { event: "*", schema: "picalendar", table: "day_locations" }, () => loadPicks())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [loadLocations, loadPicks]);

  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const defaultLocation = useMemo(() => locations.find((l) => l.is_default) ?? null, [locations]);
  const peopleKey = peopleIds.join(",");

  /** A person's location (with calendarId), or the day summary across people (without). */
  const whereOn = useCallback(
    (d: Date, calendarId: string | null = null) =>
      calendarId
        ? resolveWhere(picks, byId, defaultLocation, toDateString(d), calendarId)
        : commonWhere(picks, byId, defaultLocation, toDateString(d), peopleKey ? peopleKey.split(",") : []),
    [picks, byId, defaultLocation, peopleKey],
  );

  return { locations, defaultLocation, whereOn, reload: () => Promise.all([loadLocations(), loadPicks()]) };
}

function eachDay(first: string, last: string): string[] {
  const days: string[] = [];
  for (let d = new Date(`${first}T12:00:00`); toDateString(d) <= last; d = addDays(d, 1)) {
    days.push(toDateString(d));
    if (days.length > 366) throw new Error("Pick a range of a year or less");
  }
  return days;
}

/**
 * Sets where each person in `who` will be for every day in [first, last].
 * Picking the default location clears their picks (they fall back to it).
 */
export async function setDaysLocation(first: string, last: string, locationId: string, defaultId: string | null, who: string[]) {
  if (!who.length) throw new Error("Pick at least one person");
  if (locationId === defaultId) {
    const { error } = await supabase.from("day_locations").delete().gte("day", first).lte("day", last).in("calendar_id", who);
    if (error) throw new Error(error.message);
    return;
  }
  const days = eachDay(first, last);
  const rows = who.flatMap((calendarId) => days.map((day) => ({ day, calendar_id: calendarId, location_id: locationId })));
  const { error } = await supabase.from("day_locations").upsert(rows, { onConflict: "day,calendar_id" });
  if (error) throw new Error(error.message);
}
