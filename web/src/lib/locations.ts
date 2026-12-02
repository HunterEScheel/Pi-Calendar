import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { LOCATION_COLUMNS, type Location } from "./types";
import { addDays, toDateString } from "./time";

/** Where we are on a given day: the explicit pick, else the default location. */
export interface DayWhere {
  location: Location | null;
  isDefault: boolean; // true when it's the default (home) location
  explicit: boolean; // true when someone set this day
}

/**
 * Loads the location list and per-day picks for [start, end), live-updating
 * through Realtime. Days are plain calendar dates (no time zone).
 */
export function useDayLocations(start: Date, end: Date) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [picks, setPicks] = useState<Map<string, string>>(new Map()); // day -> location_id

  const from = toDateString(start);
  const to = toDateString(addDays(end, -1));

  const loadLocations = useCallback(async () => {
    const { data } = await supabase.from("locations").select(LOCATION_COLUMNS).order("sort_order").order("name");
    if (data) setLocations(data as Location[]);
  }, []);

  const loadPicks = useCallback(async () => {
    const { data } = await supabase.from("day_locations").select("day, location_id").gte("day", from).lte("day", to);
    if (data) setPicks(new Map((data as { day: string; location_id: string }[]).map((r) => [r.day, r.location_id])));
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

  const whereOn = useCallback(
    (d: Date): DayWhere => {
      const id = picks.get(toDateString(d));
      const loc = (id && byId.get(id)) || null;
      if (loc) return { location: loc, isDefault: loc.is_default, explicit: true };
      return { location: defaultLocation, isDefault: true, explicit: false };
    },
    [picks, byId, defaultLocation],
  );

  return { locations, defaultLocation, whereOn, reload: () => Promise.all([loadLocations(), loadPicks()]) };
}

/** Sets (or clears, when locationId is null / the default) every day in [first, last]. */
export async function setDaysLocation(first: string, last: string, locationId: string | null, defaultId: string | null) {
  if (!locationId || locationId === defaultId) {
    const { error } = await supabase.from("day_locations").delete().gte("day", first).lte("day", last);
    if (error) throw new Error(error.message);
    return;
  }
  const rows: { day: string; location_id: string }[] = [];
  for (let d = new Date(`${first}T12:00:00`); toDateString(d) <= last; d = addDays(d, 1)) {
    rows.push({ day: toDateString(d), location_id: locationId });
    if (rows.length > 366) throw new Error("Pick a range of a year or less");
  }
  const { error } = await supabase.from("day_locations").upsert(rows, { onConflict: "day" });
  if (error) throw new Error(error.message);
}
