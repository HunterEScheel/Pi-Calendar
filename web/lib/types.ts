export interface Calendar {
  id: string;
  google_calendar_id: string;
  summary: string;
  display_name: string | null;
  description: string | null;
  color: string;
  time_zone: string | null;
  access_role: string;
  is_primary: boolean;
  show_on_web: boolean;
  show_on_pi: boolean;
  sync_enabled: boolean;
  sort_order: number;
  last_synced_at: string | null;
}

export interface Attendee {
  email: string;
  name: string | null;
  response: string | null;
  self: boolean;
}

/** Instants are UTC ISO strings. All-day events use start_date/end_date (end exclusive). */
export interface CalEvent {
  id: string;
  calendar_id: string;
  google_event_id: string;
  recurring_event_id: string | null;
  title: string;
  description: string | null;
  location: string | null;
  html_link: string | null;
  conference_url: string | null;
  attendees: Attendee[];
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

export const calendarName = (c: Pick<Calendar, "summary" | "display_name">) => c.display_name || c.summary;
export const isWritable = (c: Pick<Calendar, "access_role">) => c.access_role === "owner" || c.access_role === "writer";

export const EVENT_COLUMNS =
  "id, calendar_id, google_event_id, recurring_event_id, title, description, location, html_link, conference_url, attendees, color, transparency, all_day, start_at, end_at, start_date, end_date, completed_at, notes";
