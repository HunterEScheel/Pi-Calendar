import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { LOCATION_COLUMNS, type Location } from "./types";
import { addDays, toDateString } from "./time";
import { resolveWhere, whereKey as key, type DayPick, type DayWhere } from "./where";

export { resolveWhere, type DayPick, type DayWhere };

/**
 * Loads the location list and the per-day picks for [start, end), live-updating
 * through Realtime. Days are plain calendar dates (no time zone).
 */
export function useDayLocations(start: Date, end: Date) {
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
    if (data) setPicks(new Map((data as DayPick[]).map((r) => [key(r.day, r.calendar_id), r.location_id])));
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

  /** Household location (no calendar) or a person's (with calendarId). */
  const whereOn = useCallback(
    (d: Date, calendarId: string | null = null) => resolveWhere(picks, byId, defaultLocation, toDateString(d), calendarId),
    [picks, byId, defaultLocation],
  );

  /** True when this person isn't where the household is that day. */
  const differs = useCallback(
    (d: Date, calendarId: string) => whereOn(d, calendarId).location?.id !== whereOn(d).location?.id,
    [whereOn],
  );

  return { locations, defaultLocation, whereOn, differs, reload: () => Promise.all([loadLocations(), loadPicks()]) };
}

/** Sentinel: a person's days follow the household again. */
export const SAME_AS_EVERYONE = "__household__";

function eachDay(first: string, last: string): string[] {
  const days: string[] = [];
  for (let d = new Date(`${first}T12:00:00`); toDateString(d) <= last; d = addDays(d, 1)) {
    days.push(toDateString(d));
    if (days.length > 366) throw new Error("Pick a range of a year or less");
  }
  return days;
}

/**
 * Sets where `who` will be for every day in [first, last].
 * who = null: the household; picking the default location clears household picks.
 * who = a calendar: that person's own pick; SAME_AS_EVERYONE clears it (they follow the household).
 */
export async function setDaysLocation(
  first: string,
  last: string,
  locationId: string,
  defaultId: string | null,
  who: (string | null)[],
) {
  for (const calendarId of who) {
    const clear = calendarId === null ? locationId === defaultId : locationId === SAME_AS_EVERYONE;
    if (clear) {
      let q = supabase.from("day_locations").delete().gte("day", first).lte("day", last);
      q = calendarId === null ? q.is("calendar_id", null) : q.eq("calendar_id", calendarId);
      const { error } = await q;
      if (error) throw new Error(error.message);
      continue;
    }
    const rows = eachDay(first, last).map((day) => ({ day, calendar_id: calendarId, location_id: locationId }));
    const { error } = await supabase.from("day_locations").upsert(rows, { onConflict: "day,calendar_id" });
    if (error) throw new Error(error.message);
  }
}
