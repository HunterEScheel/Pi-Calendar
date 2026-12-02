import { expect, test } from "vitest";
import { statusByPerson } from "./busy";
import type { CalEvent, Calendar } from "./types";

const cal = (id: string, spans = false): Calendar => ({ id, name: id, color: "#000000", description: null, show_on_web: true, show_on_pi: true, sort_order: 0, source: "local", spans_all: spans });
const H = 3600_000;
const T = Date.parse("2026-12-02T15:00:00Z");
const ev = (id: string, cals: string[], sh: number, eh: number, extra: Partial<CalEvent> = {}): CalEvent => ({
  id, calendar_id: cals[0], also_calendar_ids: cals.slice(1), series_id: null, original_start: null, is_exception: false,
  title: id, description: null, location: null, conference_url: null, color: null, transparency: "opaque", all_day: false,
  start_at: new Date(T + sh * H).toISOString(), end_at: new Date(T + eh * H).toISOString(), start_date: null, end_date: null,
  completed_at: null, notes: null, ...extra,
});

test("per person: multi-calendar events, Everyone, back-to-back chaining, free events ignored", () => {
  const people = [cal("dad"), cal("mom"), cal("kid")];
  const events = [
    ev("meeting", ["dad"], -0.5, 0.5),
    ev("call", ["dad"], 0.5, 1), // back-to-back -> dad busy until +1h
    ev("pickup", ["mom", "kid"], -0.25, 0.25),
    ev("dinner", ["everyone"], 3, 4),
    ev("gym", ["kid"], -1, 2, { transparency: "transparent" }),
  ];
  const s = Object.fromEntries(statusByPerson(events, people, new Set(["everyone"]), T).map((p) => [p.calendar.id, p]));
  expect(s.dad.busyUntil).toBe(T + 1 * H);
  expect(s.dad.next?.id).toBe("dinner");
  expect(s.mom.busyUntil).toBe(T + 0.25 * H);
  expect(s.kid.current.map((e) => e.id)).toEqual(["pickup"]); // gym shows as free
  expect(statusByPerson(events, people, new Set(["everyone"]), T + 3.5 * H).every((p) => p.busyUntil === T + 4 * H)).toBe(true);
});
