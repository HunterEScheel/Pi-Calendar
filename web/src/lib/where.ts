import type { Location } from "./types";

/** Where someone is on a given day. */
export interface DayWhere {
  location: Location | null;
  isDefault: boolean; // true when it's the default (home) location
  explicit: boolean; // a pick exists (household or personal)
  personal: boolean; // the pick is this person's own (overrides the household)
}

export interface DayPick {
  day: string;
  calendar_id: string | null; // null = whole household
  location_id: string;
}

export const whereKey = (day: string, calendarId: string | null) => `${day}|${calendarId ?? ""}`;

/**
 * Resolves where a person (or, with no calendar, the household) is on a day:
 * their own pick, else the household pick, else the default location.
 */
export function resolveWhere(
  picks: Map<string, string>,
  byId: Map<string, Location>,
  defaultLocation: Location | null,
  day: string,
  calendarId: string | null = null,
): DayWhere {
  const own = calendarId ? byId.get(picks.get(whereKey(day, calendarId)) ?? "") : undefined;
  if (own) return { location: own, isDefault: own.is_default, explicit: true, personal: true };
  const household = byId.get(picks.get(whereKey(day, null)) ?? "");
  if (household) return { location: household, isDefault: household.is_default, explicit: true, personal: false };
  return { location: defaultLocation, isDefault: true, explicit: false, personal: false };
}

