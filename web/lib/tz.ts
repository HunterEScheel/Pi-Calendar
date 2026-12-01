// Time-zone math without dependencies. A "wall" time is a local clock reading
// (YYYY-MM-DDTHH:mm[:ss]) in some IANA zone; instants are UTC.

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of an instant in a zone, as a Date whose UTC fields hold the wall time. */
export function utcToWall(instant: Date, tz: string): Date {
  const p = Object.fromEntries(fmt(tz).formatToParts(instant).map((x) => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second));
}

function offsetMs(instant: number, tz: string): number {
  return utcToWall(new Date(instant), tz).getTime() - Math.floor(instant / 1000) * 1000;
}

/** Instant for a wall-clock time (given as a Date whose UTC fields are the wall time) in a zone. DST-safe. */
export function wallToUtc(wall: Date, tz: string): Date {
  const guess = wall.getTime();
  let t = guess - offsetMs(guess, tz);
  const o2 = offsetMs(t, tz);
  if (guess - o2 !== t) t = guess - o2; // crossed a DST boundary
  return new Date(t);
}

/** "YYYY-MM-DDTHH:mm[:ss]" -> wall Date (UTC fields). */
export function parseWall(s: string): Date {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) throw new Error(`bad wall time: ${s}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
}

export function formatWall(w: Date): string {
  return w.toISOString().slice(0, 19);
}

/** Common Windows (Outlook/Exchange) zone names seen in .ics files. */
export const WINDOWS_ZONES: Record<string, string> = {
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Atlantic Standard Time": "America/Halifax",
  "GMT Standard Time": "Europe/London",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Bucharest",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "UTC": "UTC",
};

export function normalizeZone(tzid: string | null | undefined): string | null {
  if (!tzid) return null;
  const cleaned = tzid.replace(/^\/[^/]+\/[^/]+\//, ""); // e.g. "/mozilla.org/20050126_1/America/New_York"
  if (isValidTimeZone(cleaned)) return cleaned;
  return WINDOWS_ZONES[tzid] ?? null;
}
