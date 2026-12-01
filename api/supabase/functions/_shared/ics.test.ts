import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs } from "./ics.ts";
import { expand } from "./recurrence.ts";

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//EN
X-WR-CALNAME:Family
X-WR-TIMEZONE:America/Chicago
BEGIN:VTIMEZONE
TZID:Custom/Zone
BEGIN:STANDARD
DTSTART:19701101T020000
TZOFFSETFROM:-0500
TZOFFSETTO:-0600
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700308T020000
TZOFFSETFROM:-0600
TZOFFSETTO:-0500
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:single-utc@test
DTSTART:20261203T180000Z
DTEND:20261203T190000Z
SUMMARY:Lunch
LOCATION:Cafe
END:VEVENT
BEGIN:VEVENT
UID:single-tz@test
DTSTART;TZID=America/New_York:20261204T090000
DTEND;TZID=America/New_York:20261204T100000
SUMMARY:Call NYC
TRANSP:TRANSPARENT
END:VEVENT
BEGIN:VEVENT
UID:vtz@test
DTSTART;TZID=Custom/Zone:20261205T090000
DTEND;TZID=Custom/Zone:20261205T093000
SUMMARY:Custom zone
END:VEVENT
BEGIN:VEVENT
UID:allday@test
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261226
SUMMARY:Holidays
END:VEVENT
BEGIN:VEVENT
UID:weekly@test
DTSTART;TZID=America/Chicago:20261026T090000
DTEND;TZID=America/Chicago:20261026T093000
RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4
EXDATE;TZID=America/Chicago:20261109T090000
SUMMARY:Standup
END:VEVENT
BEGIN:VEVENT
UID:weekly@test
RECURRENCE-ID;TZID=America/Chicago:20261102T090000
DTSTART;TZID=America/Chicago:20261102T100000
DTEND;TZID=America/Chicago:20261102T103000
SUMMARY:Standup (moved)
END:VEVENT
BEGIN:VEVENT
UID:cancelled@test
DTSTART:20261210T180000Z
STATUS:CANCELLED
SUMMARY:Nope
END:VEVENT
END:VCALENDAR`;

test("parses singles, zones, all-day, series, overrides", () => {
  const p = parseIcs(ICS, "UTC");
  assert.equal(p.calendarName, "Family");
  assert.equal(p.defaultTimeZone, "America/Chicago");
  const byUid = Object.fromEntries(p.singles.map((s) => [s.uid, s]));
  assert.equal(byUid["single-utc@test"].startAt, "2026-12-03T18:00:00.000Z");
  assert.equal(byUid["single-tz@test"].startAt, "2026-12-04T14:00:00.000Z");
  assert.equal(byUid["single-tz@test"].transparency, "transparent");
  assert.equal(byUid["vtz@test"].startAt, "2026-12-05T15:00:00.000Z");
  assert.deepEqual([byUid["allday@test"].startDate, byUid["allday@test"].endDate], ["2026-12-24", "2026-12-26"]);
  assert.equal(p.skipped, 1);

  assert.equal(p.series.length, 1);
  const s = p.series[0];
  assert.equal(s.timeZone, "America/Chicago");
  assert.equal(s.dtstartLocal, "2026-10-26T09:00:00");
  assert.equal(s.durationMinutes, 30);
  assert.deepEqual(s.exdates, ["2026-11-09T15:00:00.000Z"]);
  const occ = expand(s, new Date("2026-10-01"), new Date("2027-01-01"));
  assert.deepEqual(occ.map((o) => o.startAt), [
    "2026-10-26T14:00:00.000Z", "2026-11-02T15:00:00.000Z", "2026-11-16T15:00:00.000Z",
  ]);

  assert.equal(p.overrides.length, 1);
  assert.equal(p.overrides[0].recurrenceId, "2026-11-02T15:00:00.000Z");
  assert.equal(p.overrides[0].startAt, "2026-11-02T16:00:00.000Z");
});
