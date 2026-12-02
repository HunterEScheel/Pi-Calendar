import { expect, test } from "vitest";
import { groupTrips } from "./trips";
import { commonWhere, resolveWhere } from "./where";
import type { Location } from "./types";

const home: Location = { id: "h", name: "Home", color: "#000000", is_default: true, sort_order: 0, address: null };
const abd: Location = { id: "a", name: "Aberdeen", color: "#f59e0b", is_default: false, sort_order: 1, address: "123 Main St, Aberdeen, SD" };
const sf: Location = { id: "s", name: "Sioux Falls", color: "#8e24aa", is_default: false, sort_order: 2, address: null };
const byId = new Map([home, abd, sf].map((l) => [l.id, l]));

test("per-person trips; identical trips merge across people", () => {
  const rows = [
    ...["2026-12-11", "2026-12-12", "2026-12-13"].flatMap((day) => [
      { day, location_id: "a", calendar_id: "kathryn" },
      { day, location_id: "a", calendar_id: "hunter" },
    ]),
    { day: "2026-12-19", location_id: "s", calendar_id: "hunter" },
    { day: "2026-12-14", location_id: "h", calendar_id: "kathryn" },
  ];
  expect(groupTrips(rows, byId).map((t) => [t.calendarIds, t.location.name, t.first, t.last])).toEqual([
    [["kathryn", "hunter"], "Aberdeen", "2026-12-11", "2026-12-13"],
    [["hunter"], "Sioux Falls", "2026-12-19", "2026-12-19"],
  ]);
});

test("day summary: shared place, or split when people differ", () => {
  const picks = new Map([["2026-12-12|kathryn", "a"], ["2026-12-12|hunter", "a"], ["2026-12-13|hunter", "s"]]);
  const people = ["kathryn", "hunter"];
  expect(commonWhere(picks, byId, home, "2026-12-12", people).location?.name).toBe("Aberdeen");
  expect(commonWhere(picks, byId, home, "2026-12-13", people)).toMatchObject({ mixed: true, location: null });
  expect(commonWhere(picks, byId, home, "2026-12-14", people)).toMatchObject({ isDefault: true, explicit: false });
  expect(resolveWhere(picks, byId, home, "2026-12-13", "kathryn").location?.name).toBe("Home");
});
