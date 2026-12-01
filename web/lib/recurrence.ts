// Recurring events are stored as a series (RRULE + wall-clock start + zone) and
// materialized into individual `events` rows for a rolling window. Expanding in
// wall-clock time then converting each occurrence keeps "9am every Monday" at
// 9am across DST changes.
import * as rruleNs from "rrule";
import { formatWall, parseWall, utcToWall, wallToUtc } from "./tz.ts";

// rrule ships ESM (bundlers) and CJS (node --test); pick RRule from whichever shape loaded.
type RRuleMod = typeof import("rrule");
const RRule = ((rruleNs as unknown as RRuleMod).RRule ??
  (rruleNs as unknown as { default: RRuleMod }).default.RRule) as RRuleMod["RRule"];

export const HORIZON_DAYS = 730; // materialize two years ahead
export const PAST_DAYS = 730; // and at most two years back

export interface SeriesSpec {
  rrule: string; // RRULE body, e.g. "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10" (no "RRULE:" prefix needed)
  dtstartLocal: string; // wall time "YYYY-MM-DDTHH:mm:ss" (all-day: T00:00:00)
  timeZone: string;
  allDay: boolean;
  durationMinutes: number; // timed events
  durationDays: number; // all-day events (>= 1)
  exdates: string[]; // ISO instants of excluded original starts
}

export interface Occurrence {
  originalStart: string; // ISO instant; identifies the occurrence within its series
  startAt: string;
  endAt: string;
  startDate: string | null;
  endDate: string | null;
}

function ruleFor(spec: SeriesSpec) {
  const body = spec.rrule.replace(/^RRULE:/i, "").trim();
  const opts = RRule.parseString(body);
  // An UNTIL in UTC ("...Z") is a real instant; move it into the same wall frame as dtstart.
  if (opts.until && /UNTIL=\d{8}T\d{6}Z/i.test(body) && !spec.allDay) {
    opts.until = utcToWall(opts.until, spec.timeZone);
  }
  return new RRule({ ...opts, dtstart: parseWall(spec.dtstartLocal) });
}

/** True if the rule has an end (COUNT or UNTIL). */
export function isFinite(spec: Pick<SeriesSpec, "rrule">): boolean {
  return /(^|;)(COUNT|UNTIL)=/i.test(spec.rrule);
}

export function expand(spec: SeriesSpec, from: Date, to: Date): Occurrence[] {
  const rule = ruleFor(spec);
  const ex = new Set(spec.exdates.map((d) => new Date(d).toISOString()));
  // Search a little wider in wall time, then filter on real instants.
  const wFrom = new Date(from.getTime() - 2 * 86400_000);
  const wTo = new Date(to.getTime() + 2 * 86400_000);
  const out: Occurrence[] = [];
  for (const wall of rule.between(wFrom, wTo, true)) {
    if (spec.allDay) {
      const startDate = wall.toISOString().slice(0, 10);
      const end = new Date(wall.getTime() + Math.max(1, spec.durationDays) * 86400_000);
      const endDate = end.toISOString().slice(0, 10);
      const originalStart = `${startDate}T00:00:00.000Z`;
      if (ex.has(originalStart)) continue;
      if (end.getTime() <= from.getTime() - 86400_000 || wall.getTime() >= to.getTime() + 86400_000) continue;
      out.push({ originalStart, startAt: originalStart, endAt: `${endDate}T00:00:00.000Z`, startDate, endDate });
    } else {
      const start = wallToUtc(wall, spec.timeZone);
      const iso = start.toISOString();
      if (ex.has(iso)) continue;
      const end = new Date(start.getTime() + Math.max(0, spec.durationMinutes) * 60_000);
      if (end <= from || start >= to) continue;
      out.push({ originalStart: iso, startAt: iso, endAt: end.toISOString(), startDate: null, endDate: null });
    }
  }
  return out;
}

/** Default materialization window for a series. */
export function windowFor(spec: SeriesSpec, now = new Date()) {
  const first = spec.allDay ? new Date(`${spec.dtstartLocal.slice(0, 10)}T00:00:00Z`) : wallToUtc(parseWall(spec.dtstartLocal), spec.timeZone);
  const from = new Date(Math.max(first.getTime(), now.getTime() - PAST_DAYS * 86400_000));
  const to = new Date(now.getTime() + HORIZON_DAYS * 86400_000);
  return { from, to };
}

// ---------------------------------------------------------------------------
// UI helpers: a simple recurrence model <-> RRULE.

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

export interface SimpleRecurrence {
  freq: Freq;
  interval: number;
  byDay: string[]; // WEEKLY only
  end: { type: "never" } | { type: "until"; date: string } | { type: "count"; count: number };
}

export function toRRule(r: SimpleRecurrence): string {
  const parts = [`FREQ=${r.freq}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.freq === "WEEKLY" && r.byDay.length) parts.push(`BYDAY=${r.byDay.join(",")}`);
  if (r.end.type === "count") parts.push(`COUNT=${Math.max(1, r.end.count)}`);
  if (r.end.type === "until") parts.push(`UNTIL=${r.end.date.replaceAll("-", "")}T235959`);
  return parts.join(";");
}

/** Parses RRULEs this UI can edit; returns null for anything more complex (kept as-is). */
export function fromRRule(rrule: string): SimpleRecurrence | null {
  const kv = Object.fromEntries(
    rrule.replace(/^RRULE:/i, "").split(";").filter(Boolean).map((p) => p.split("=") as [string, string]),
  );
  const allowed = new Set(["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL", "WKST"]);
  if (Object.keys(kv).some((k) => !allowed.has(k.toUpperCase()))) return null;
  const freq = kv.FREQ as Freq;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  if (kv.BYDAY && (freq !== "WEEKLY" || /\d/.test(kv.BYDAY))) return null;
  const end: SimpleRecurrence["end"] = kv.COUNT
    ? { type: "count", count: +kv.COUNT }
    : kv.UNTIL
      ? { type: "until", date: `${kv.UNTIL.slice(0, 4)}-${kv.UNTIL.slice(4, 6)}-${kv.UNTIL.slice(6, 8)}` }
      : { type: "never" };
  return { freq, interval: Math.max(1, +(kv.INTERVAL ?? 1)), byDay: kv.BYDAY ? kv.BYDAY.split(",") : [], end };
}

const DAY_NAMES: Record<string, string> = { SU: "Sun", MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat" };

export function describeRRule(rrule: string): string {
  const r = fromRRule(rrule);
  if (!r) return "Custom repeat";
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[r.freq];
  let s = r.interval > 1 ? `Every ${r.interval} ${unit}s` : `Every ${unit}`;
  if (r.freq === "WEEKLY" && r.byDay.length) {
    const weekdays = ["MO", "TU", "WE", "TH", "FR"];
    s += r.byDay.length === 5 && weekdays.every((d) => r.byDay.includes(d)) ? " on weekdays" : ` on ${r.byDay.map((d) => DAY_NAMES[d]).join(", ")}`;
  }
  if (r.end.type === "count") s += `, ${r.end.count} times`;
  if (r.end.type === "until") s += `, until ${r.end.date}`;
  return s;
}

export { formatWall };
