import type { Location } from "./types";
import { addDays, parseDate, toDateString } from "./time";

export interface Trip {
  location: Location;
  first: string;
  last: string;
}

/** Groups consecutive days at the same non-default location into trips. */
export function groupTrips(rows: { day: string; location_id: string }[], byId: Map<string, Location>): Trip[] {
  const trips: Trip[] = [];
  for (const r of [...rows].sort((a, b) => a.day.localeCompare(b.day))) {
    const loc = byId.get(r.location_id);
    if (!loc || loc.is_default) continue;
    const prev = trips[trips.length - 1];
    if (prev && prev.location.id === loc.id && toDateString(addDays(parseDate(prev.last), 1)) === r.day) prev.last = r.day;
    else trips.push({ location: loc, first: r.day, last: r.day });
  }
  return trips;
}

