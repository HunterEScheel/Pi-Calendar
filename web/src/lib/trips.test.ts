import { expect, test } from "vitest";
import { groupTrips } from "./trips";
import { resolveWhere } from "./where";
import type { Location } from "./types";

const home: Location = { id: "h", name: "Home", color: "#000000", is_default: true, sort_order: 0 };
const cabin: Location = { id: "c", name: "Cabin", color: "#22c55e", is_default: false, sort_order: 1 };
const gma: Location = { id: "g", name: "Grandma", color: "#f59e0b", is_default: false, sort_order: 2 };
const byId = new Map([home, cabin, gma].map((l) => [l.id, l]));

test("household and per-person trips are grouped separately", () => {
  const trips = groupTrips([
    { day: "2026-12-12", location_id: "c", calendar_id: null },
    { day: "2026-12-11", location_id: "c", calendar_id: null },
    { day: "2026-12-13", location_id: "c", calendar_id: null },
    { day: "2026-12-14", location_id: "h", calendar_id: null },
    { day: "2026-12-12", location_id: "g", calendar_id: "kids" },
    { day: "2026-12-13", location_id: "g", calendar_id: "kids" },
    { day: "2026-12-19", location_id: "c", calendar_id: null },
  ], byId);
  expect(trips.map((t) => [t.calendarId, t.location.name, t.first, t.last])).toEqual([
    [null, "Cabin", "2026-12-11", "2026-12-13"],
    ["kids", "Grandma", "2026-12-12", "2026-12-13"],
    [null, "Cabin", "2026-12-19", "2026-12-19"],
  ]);
});

test("a person's own pick beats the household pick, which beats the default", () => {
  const picks = new Map([["2026-12-12|", "c"], ["2026-12-12|kids", "g"], ["2026-12-13|dad", "h"]]);
  const w = (day: string, cal: string | null = null) => resolveWhere(picks, byId, home, day, cal);
  expect(w("2026-12-12").location?.name).toBe("Cabin");
  expect(w("2026-12-12", "kids")).toMatchObject({ personal: true, location: { name: "Grandma" } });
  expect(w("2026-12-12", "dad")).toMatchObject({ personal: false, location: { name: "Cabin" } });
  expect(w("2026-12-13", "dad")).toMatchObject({ personal: true, isDefault: true }); // dad stays home
  expect(w("2026-12-14", "dad")).toMatchObject({ explicit: false, isDefault: true });
});
