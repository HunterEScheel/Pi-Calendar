// RRULE <-> simple recurrence model and human-readable descriptions.
// Dependency-free: imported by the edge functions AND the web app (via @shared).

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

