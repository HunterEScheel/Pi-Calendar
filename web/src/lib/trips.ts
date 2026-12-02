import type { Location } from "./types";
import type { DayPick } from "./where";
import { addDays, parseDate, toDateString } from "./time";

export interface Trip {
  location: Location;
  calendarIds: string[]; // the people on this trip
  first: string;
  last: string;
}

/**
 * Groups each person's consecutive days at the same non-default location into
 * trips, then merges identical trips (same place and dates) across people.
 */
export function groupTrips(rows: Pick<DayPick, "day" | "location_id" | "calendar_id">[], byId: Map<string, Location>): Trip[] {
  const perPerson: Trip[] = [];
  const open = new Map<string, Trip>();
  for (const r of [...rows].sort((a, b) => a.day.localeCompare(b.day))) {
    const loc = byId.get(r.location_id);
    if (!loc || loc.is_default || !r.calendar_id) continue;
    const prev = open.get(r.calendar_id);
    if (prev && prev.location.id === loc.id && toDateString(addDays(parseDate(prev.last), 1)) === r.day) {
      prev.last = r.day;
    } else {
      const t: Trip = { location: loc, calendarIds: [r.calendar_id], first: r.day, last: r.day };
      perPerson.push(t);
      open.set(r.calendar_id, t);
    }
  }
  const merged = new Map<string, Trip>();
  for (const t of perPerson) {
    const k = `${t.location.id}|${t.first}|${t.last}`;
    const m = merged.get(k);
    if (m) m.calendarIds.push(...t.calendarIds);
    else merged.set(k, { ...t, calendarIds: [...t.calendarIds] });
  }
  return [...merged.values()].sort((a, b) => a.first.localeCompare(b.first) || a.location.name.localeCompare(b.location.name));
}
