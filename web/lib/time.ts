// Local-time helpers. Everything stored is UTC; the browser's timezone is the display zone.
import type { CalEvent } from "./types";

export type View = "day" | "3day" | "week" | "month";

/** View options shown in the UI, with keyboard shortcuts. */
export const VIEWS: { id: View; label: string; short: string; keys: string[] }[] = [
  { id: "day", label: "1 day", short: "1D", keys: ["1", "d"] },
  { id: "3day", label: "3 days", short: "3D", keys: ["3", "x"] },
  { id: "week", label: "1 week", short: "1W", keys: ["7", "w"] },
  { id: "month", label: "1 month", short: "1M", keys: ["m"] },
];

export const MS_HOUR = 3600_000;
export const MS_DAY = 86400_000;

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  // Calendar-day arithmetic (DST safe), not +24h.
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Parses 'YYYY-MM-DD' as local midnight. */
export function parseDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function toDateString(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${toDateString(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Local start (inclusive) and end (exclusive) of an event. */
export function eventBounds(e: Pick<CalEvent, "all_day" | "start_at" | "end_at" | "start_date" | "end_date">) {
  if (e.all_day && e.start_date && e.end_date) {
    return { start: parseDate(e.start_date), end: parseDate(e.end_date) };
  }
  return { start: new Date(e.start_at), end: new Date(e.end_at) };
}

export function viewRange(view: View, anchor: Date): { start: Date; end: Date; days: Date[] } {
  const a = startOfDay(anchor);
  let start: Date;
  let count: number;
  switch (view) {
    case "day": start = a; count = 1; break;
    case "3day": start = a; count = 3; break;
    case "week": start = addDays(a, -a.getDay()); count = 7; break;
    case "month": {
      const first = new Date(a.getFullYear(), a.getMonth(), 1);
      start = addDays(first, -first.getDay());
      count = 42;
      break;
    }
  }
  const days = Array.from({ length: count }, (_, i) => addDays(start, i));
  return { start, end: addDays(start, count), days };
}

export function stepAnchor(view: View, anchor: Date, dir: 1 | -1): Date {
  switch (view) {
    case "day": return addDays(anchor, dir);
    case "3day": return addDays(anchor, 3 * dir);
    case "week": return addDays(anchor, 7 * dir);
    case "month": return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
  }
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const fmtTime = (d: Date) => timeFmt.format(d);
export const fmtDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
export const fmtRangeTitle = (view: View, start: Date, end: Date) => {
  if (view === "month") {
    const mid = addDays(start, 15);
    return mid.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  const last = addDays(end, -1);
  if (sameDay(start, last)) return start.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  return `${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${last.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
};

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
