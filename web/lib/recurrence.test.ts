import { test } from "node:test";
import assert from "node:assert/strict";
import { describeRRule, expand, fromRRule, toRRule, type SeriesSpec } from "./recurrence.ts";
import { parseWall, wallToUtc } from "./tz.ts";

const base: SeriesSpec = {
  rrule: "FREQ=WEEKLY;BYDAY=MO",
  dtstartLocal: "2026-10-26T09:00:00", // Monday
  timeZone: "America/Chicago",
  allDay: false,
  durationMinutes: 60,
  durationDays: 1,
  exdates: [],
};

test("wallToUtc handles DST", () => {
  assert.equal(wallToUtc(parseWall("2026-10-26T09:00"), "America/Chicago").toISOString(), "2026-10-26T14:00:00.000Z"); // CDT
  assert.equal(wallToUtc(parseWall("2026-11-02T09:00"), "America/Chicago").toISOString(), "2026-11-02T15:00:00.000Z"); // CST
});

test("weekly series stays at 9am local across the DST change", () => {
  const occ = expand(base, new Date("2026-10-20T00:00:00Z"), new Date("2026-11-10T00:00:00Z"));
  assert.deepEqual(occ.map((o) => o.startAt), [
    "2026-10-26T14:00:00.000Z",
    "2026-11-02T15:00:00.000Z",
    "2026-11-09T15:00:00.000Z",
  ]);
  assert.equal(occ[0].endAt, "2026-10-26T15:00:00.000Z");
});

test("exdates and COUNT", () => {
  const occ = expand(
    { ...base, rrule: "FREQ=DAILY;COUNT=3", exdates: ["2026-10-27T14:00:00.000Z"] },
    new Date("2026-10-01"), new Date("2026-12-01"),
  );
  assert.deepEqual(occ.map((o) => o.startAt), ["2026-10-26T14:00:00.000Z", "2026-10-28T14:00:00.000Z"]);
});

test("UTC UNTIL is honored as an instant", () => {
  // Last occurrence at 2026-11-02 15:00Z should be included by UNTIL=...150000Z.
  const occ = expand({ ...base, rrule: "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261102T150000Z" }, new Date("2026-10-01"), new Date("2027-01-01"));
  assert.equal(occ.length, 2);
});

test("all-day yearly", () => {
  const occ = expand(
    { ...base, allDay: true, dtstartLocal: "2025-12-25T00:00:00", rrule: "FREQ=YEARLY" },
    new Date("2026-01-01"), new Date("2028-01-01"),
  );
  assert.deepEqual(occ.map((o) => [o.startDate, o.endDate]), [["2026-12-25", "2026-12-26"], ["2027-12-25", "2027-12-26"]]);
});

test("simple recurrence round trip + description", () => {
  const r = { freq: "WEEKLY" as const, interval: 2, byDay: ["MO", "WE"], end: { type: "count" as const, count: 5 } };
  assert.equal(toRRule(r), "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5");
  assert.deepEqual(fromRRule(toRRule(r)), r);
  assert.equal(describeRRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), "Every week on weekdays");
  assert.equal(fromRRule("FREQ=MONTHLY;BYDAY=2TU"), null);
});
