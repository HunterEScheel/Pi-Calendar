import type { Location } from "./types";
import type { DayPick } from "./where";
import { addDays, parseDate, toDateString } from "./time";

export interface Trip {
  location: Location;
  calendarId: string | null; // null = whole household
  first: string;
  last: string;
}

/**
 * Groups consecutive days at the same non-default location into trips,
 * separately for the household and for each person, sorted by start date.
 */
export function groupTrips(rows: Pick<DayPick, "day" | "location_id" | "calendar_id">[], byId: Map<string, Location>): Trip[] {
  const trips: Trip[] = [];
  const open = new Map<string, Trip>(); // who -> latest trip
  const sorted = [...rows].sort((a, b) => a.day.localeCompare(b.day));
  for (const r of sorted) {
    const loc = byId.get(r.location_id);
    if (!loc || loc.is_default) continue;
    const who = r.calendar_id ?? "";
    const prev = open.get(who);
    if (prev && prev.location.id === loc.id && toDateString(addDays(parseDate(prev.last), 1)) === r.day) {
      prev.last = r.day;
    } else {
      const t: Trip = { location: loc, calendarId: r.calendar_id ?? null, first: r.day, last: r.day };
      trips.push(t);
      open.set(who, t);
    }
  }
  return trips.sort((a, b) => a.first.localeCompare(b.first) || (a.calendarId ? 1 : 0) - (b.calendarId ? 1 : 0));
}
