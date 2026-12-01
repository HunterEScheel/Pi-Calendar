// .ics (iCalendar) parsing into a neutral shape the importer can store.
// Handles VTIMEZONE / IANA / Windows zone ids, floating times, all-day events,
// RRULE + EXDATE series, RECURRENCE-ID overrides and cancelled instances.
import ICAL from "ical.js";
import { formatWall, normalizeZone, wallToUtc } from "./tz.ts";

type ICalTime = InstanceType<typeof ICAL.Time>;
type ICalComponent = InstanceType<typeof ICAL.Component>;

export interface IcsFields {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  conferenceUrl: string | null;
  transparency: "opaque" | "transparent";
}

export interface IcsSingle extends IcsFields {
  kind: "single";
  allDay: boolean;
  startAt: string; // ISO instant (all-day: UTC midnight of startDate)
  endAt: string;
  startDate: string | null;
  endDate: string | null;
}

export interface IcsSeries extends IcsFields {
  kind: "series";
  allDay: boolean;
  rrule: string;
  dtstartLocal: string;
  timeZone: string;
  durationMinutes: number;
  durationDays: number;
  exdates: string[];
}

export interface IcsOverride extends Omit<IcsSingle, "kind"> {
  kind: "override";
  recurrenceId: string; // ISO instant of the original occurrence
  cancelled: boolean;
}

export interface ParsedIcs {
  calendarName: string | null;
  defaultTimeZone: string;
  singles: IcsSingle[];
  series: IcsSeries[];
  overrides: IcsOverride[];
  skipped: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

function dateStr(t: ICalTime) {
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}

function wallOf(t: ICalTime): Date {
  return new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second));
}

/** Resolve the IANA zone a time is expressed in, or null for UTC. */
function zoneOf(t: ICalTime, prop: InstanceType<typeof ICAL.Property> | null, fallback: string): string | null {
  const tzid = prop?.getParameter("tzid") as string | undefined;
  if (t.zone?.tzid === "UTC" || t.zone === ICAL.Timezone.utcTimezone) return null;
  if (tzid) return normalizeZone(tzid) ?? "__vtimezone__";
  return fallback; // floating time
}

/** Real instant for a date-time value. */
function instantOf(t: ICalTime, prop: InstanceType<typeof ICAL.Property> | null, fallback: string): Date {
  const zone = zoneOf(t, prop, fallback);
  if (zone === null) return new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second));
  if (zone === "__vtimezone__") return t.toJSDate(); // only defined by a VTIMEZONE in the file
  return wallToUtc(wallOf(t), zone);
}

function fields(ev: InstanceType<typeof ICAL.Event>, comp: ICalComponent): IcsFields {
  const url = (comp.getFirstPropertyValue("url") as string | null) ??
    (comp.getFirstPropertyValue("x-google-conference") as string | null);
  const transp = String(comp.getFirstPropertyValue("transp") ?? "OPAQUE").toUpperCase();
  return {
    uid: ev.uid || crypto.randomUUID(),
    title: ev.summary?.trim() || "(No title)",
    description: ev.description || null,
    location: ev.location || null,
    conferenceUrl: url && /^https?:\/\//.test(url) ? url : null,
    transparency: transp === "TRANSPARENT" ? "transparent" : "opaque",
  };
}

function timing(ev: InstanceType<typeof ICAL.Event>, comp: ICalComponent, tz: string) {
  const start = ev.startDate;
  const startProp = comp.getFirstProperty("dtstart");
  if (start.isDate) {
    let end = ev.endDate;
    if (!end || end.compare(start) <= 0) {
      end = start.clone();
      end.day += 1;
    }
    const startDate = dateStr(start);
    const endDate = dateStr(end);
    return {
      allDay: true,
      startAt: `${startDate}T00:00:00.000Z`,
      endAt: `${endDate}T00:00:00.000Z`,
      startDate,
      endDate,
    };
  }
  const s = instantOf(start, startProp, tz);
  const endT = ev.endDate;
  const e = endT ? instantOf(endT, comp.getFirstProperty("dtend") ?? startProp, tz) : s;
  return {
    allDay: false,
    startAt: s.toISOString(),
    endAt: (e < s ? s : e).toISOString(),
    startDate: null,
    endDate: null,
  };
}

export function parseIcs(text: string, userTimeZone: string): ParsedIcs {
  const root = new ICAL.Component(ICAL.parse(text));
  const cal = root.name === "vcalendar" ? root : root.getFirstSubcomponent("vcalendar") ?? root;

  for (const vtz of cal.getAllSubcomponents("vtimezone")) {
    try {
      ICAL.TimezoneService.register(vtz);
    } catch { /* ignore malformed zones */ }
  }
  const defaultTimeZone =
    normalizeZone(cal.getFirstPropertyValue("x-wr-timezone") as string | null) ?? userTimeZone;
  const calendarName = (cal.getFirstPropertyValue("x-wr-calname") as string | null) || null;

  const out: ParsedIcs = { calendarName, defaultTimeZone, singles: [], series: [], overrides: [], skipped: 0 };

  for (const comp of cal.getAllSubcomponents("vevent")) {
    try {
      const ev = new ICAL.Event(comp);
      if (!ev.startDate) {
        out.skipped++;
        continue;
      }
      const status = String(comp.getFirstPropertyValue("status") ?? "").toUpperCase();
      const f = fields(ev, comp);
      const t = timing(ev, comp, defaultTimeZone);

      if (ev.isRecurrenceException()) {
        const rid = ev.recurrenceId;
        const ridIso = rid.isDate
          ? `${dateStr(rid)}T00:00:00.000Z`
          : instantOf(rid, comp.getFirstProperty("recurrence-id"), defaultTimeZone).toISOString();
        out.overrides.push({ kind: "override", ...f, ...t, recurrenceId: ridIso, cancelled: status === "CANCELLED" });
        continue;
      }
      if (status === "CANCELLED") {
        out.skipped++;
        continue;
      }

      const rruleProp = comp.getFirstPropertyValue("rrule");
      if (rruleProp) {
        const start = ev.startDate;
        const startProp = comp.getFirstProperty("dtstart");
        // Series expand in wall time of a real IANA zone; UTC/VTIMEZONE-only starts use the default zone.
        let timeZone = defaultTimeZone;
        let wall: Date;
        if (start.isDate) {
          wall = wallOf(start);
        } else {
          const z = zoneOf(start, startProp, defaultTimeZone);
          if (z && z !== "__vtimezone__") {
            timeZone = z;
            wall = wallOf(start);
          } else {
            const instant = instantOf(start, startProp, defaultTimeZone);
            const p = new Intl.DateTimeFormat("en-US", {
              timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
              hour: "2-digit", minute: "2-digit", second: "2-digit",
            }).formatToParts(instant);
            const g = Object.fromEntries(p.map((x) => [x.type, x.value]));
            wall = new Date(Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour, +g.minute, +g.second));
          }
        }
        const exdates: string[] = [];
        for (const prop of comp.getAllProperties("exdate")) {
          for (const v of prop.getValues() as ICalTime[]) {
            exdates.push(v.isDate ? `${dateStr(v)}T00:00:00.000Z` : instantOf(v, prop, timeZone).toISOString());
          }
        }
        const durMs = new Date(t.endAt).getTime() - new Date(t.startAt).getTime();
        out.series.push({
          kind: "series",
          ...f,
          allDay: t.allDay,
          rrule: (rruleProp as InstanceType<typeof ICAL.Recur>).toString(),
          dtstartLocal: formatWall(wall),
          timeZone,
          durationMinutes: Math.round(durMs / 60_000),
          durationDays: Math.max(1, Math.round(durMs / 86400_000)),
          exdates,
        });
        continue;
      }

      out.singles.push({ kind: "single", ...f, ...t });
    } catch {
      out.skipped++;
    }
  }
  return out;
}
