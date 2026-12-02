import type { Location } from "./types";

/** Where someone (or, for a day summary, everyone) is on a given day. */
export interface DayWhere {
  location: Location | null; // null with mixed=true: people are in different places
  isDefault: boolean; // the default (home) location
  explicit: boolean; // someone picked it (vs. falling back to the default)
  mixed?: boolean; // day summary only: people are split up
}

export interface DayPick {
  day: string;
  calendar_id: string | null; // person (calendar); null only in legacy household rows
  location_id: string;
}

export const whereKey = (day: string, calendarId: string | null) => `${day}|${calendarId ?? ""}`;

/** One person's location on a day: their pick, else a legacy household pick, else the default. */
export function resolveWhere(
  picks: Map<string, string>,
  byId: Map<string, Location>,
  defaultLocation: Location | null,
  day: string,
  calendarId: string | null,
): DayWhere {
  const loc = (calendarId && byId.get(picks.get(whereKey(day, calendarId)) ?? "")) || byId.get(picks.get(whereKey(day, null)) ?? "");
  if (loc) return { location: loc, isDefault: loc.is_default, explicit: true };
  return { location: defaultLocation, isDefault: true, explicit: false };
}

/** Day summary across people: their shared location, or mixed when they're split up. */
export function commonWhere(
  picks: Map<string, string>,
  byId: Map<string, Location>,
  defaultLocation: Location | null,
  day: string,
  peopleIds: string[],
): DayWhere {
  if (!peopleIds.length) return resolveWhere(picks, byId, defaultLocation, day, null);
  const each = peopleIds.map((id) => resolveWhere(picks, byId, defaultLocation, day, id));
  const first = each[0];
  if (each.every((w) => w.location?.id === first.location?.id)) return { ...first, explicit: each.some((w) => w.explicit) };
  return { location: null, isDefault: false, explicit: true, mixed: true };
}
