import { expect, test } from "vitest";
import { groupTrips } from "./trips";
import type { Location } from "./types";

const home: Location = { id: "h", name: "Home", color: "#000000", is_default: true, sort_order: 0 };
const cabin: Location = { id: "c", name: "Cabin", color: "#22c55e", is_default: false, sort_order: 1 };
const byId = new Map([home, cabin].map((l) => [l.id, l]));

test("consecutive away days become one trip; home days and gaps split trips", () => {
  const trips = groupTrips([
    { day: "2026-12-12", location_id: "c" },
    { day: "2026-12-11", location_id: "c" },
    { day: "2026-12-13", location_id: "c" },
    { day: "2026-12-14", location_id: "h" },
    { day: "2026-12-19", location_id: "c" },
  ], byId);
  expect(trips.map((t) => [t.location.name, t.first, t.last])).toEqual([
    ["Cabin", "2026-12-11", "2026-12-13"],
    ["Cabin", "2026-12-19", "2026-12-19"],
  ]);
});
