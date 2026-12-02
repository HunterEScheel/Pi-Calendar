export interface Calendar {
  id: string;
  name: string;
  description: string | null;
  color: string;
  show_on_web: boolean;
  show_on_pi: boolean;
  sort_order: number;
  source: "local" | "ics";
  /** Events stretch across every calendar column (e.g. "Everyone"). */
  spans_all: boolean;
}

/** Instants are UTC ISO strings. All-day events use start_date/end_date (end exclusive). */
export interface CalEvent {
  id: string;
  calendar_id: string;
  /** Other calendars this event also belongs to. */
  also_calendar_ids: string[];
  series_id: string | null;
  original_start: string | null;
  is_exception: boolean;
  title: string;
  description: string | null;
  location: string | null;
  conference_url: string | null;
  color: string | null;
  transparency: string;
  all_day: boolean;
  start_at: string;
  end_at: string;
  start_date: string | null;
  end_date: string | null;
  completed_at: string | null;
  notes: string | null;
}

export interface Series {
  id: string;
  rrule: string;
  time_zone: string;
}

export interface Device {
  id: string;
  name: string;
  timezone: string;
  days: number;
  day_start_hour: number;
  day_end_hour: number;
  last_seen_at: string | null;
  created_at: string;
}

export const CALENDAR_COLUMNS = "id, name, description, color, show_on_web, show_on_pi, sort_order, source, spans_all";
export const EVENT_COLUMNS =
  "id, calendar_id, also_calendar_ids, series_id, original_start, is_exception, title, description, location, conference_url, color, transparency, all_day, start_at, end_at, start_date, end_date, completed_at, notes";

export const PALETTE = ["#4285f4", "#f4511e", "#33b679", "#8e24aa", "#f6bf26", "#039be5", "#e67c73", "#0b8043", "#3f51b5", "#616161"];

/** A place we can be (admin-maintained list; one is the default, e.g. Home). */
export interface Location {
  id: string;
  name: string;
  color: string;
  is_default: boolean;
  sort_order: number;
  address: string | null;
}

export const LOCATION_COLUMNS = "id, name, color, is_default, sort_order, address";

/** Map search link for an address (opens the phone's maps app on mobile). */
export const mapsUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** Every calendar an event belongs to, main calendar first. */
export const calendarsOf = (e: Pick<CalEvent, "calendar_id" | "also_calendar_ids">) => [e.calendar_id, ...(e.also_calendar_ids ?? [])];
