import { calendarsOf, type CalEvent, type Calendar } from "./types";

export interface PersonStatus {
  calendar: Calendar;
  busyUntil: number | null; // ms, when currently busy
  current: CalEvent[];
  next: CalEvent | null;
}

/**
 * Busy/free right now for each person (calendar). An event counts for every
 * calendar it's tied to; events on "All columns" calendars (e.g. Everyone)
 * count for everybody. All-day and "show as free" events never make anyone busy.
 * Back-to-back events extend "busy until".
 */
export function statusByPerson(events: CalEvent[], people: Calendar[], spanning: Set<string>, now: number): PersonStatus[] {
  const blocking = events
    .filter((e) => !e.all_day && e.transparency !== "transparent")
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
  return people.map((calendar) => {
    const mine = blocking.filter((e) => calendarsOf(e).some((id) => id === calendar.id || spanning.has(id)));
    const current = mine.filter((e) => Date.parse(e.start_at) <= now && Date.parse(e.end_at) > now);
    let busyUntil: number | null = null;
    if (current.length) {
      busyUntil = Math.max(...current.map((e) => Date.parse(e.end_at)));
      // Chain events that start before (or exactly when) the current stretch ends.
      for (const e of mine) {
        if (Date.parse(e.start_at) <= busyUntil && Date.parse(e.end_at) > busyUntil) busyUntil = Date.parse(e.end_at);
      }
    }
    const next = mine.find((e) => Date.parse(e.start_at) > (busyUntil ?? now)) ?? null;
    return { calendar, busyUntil, current, next };
  });
}
