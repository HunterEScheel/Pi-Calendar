import { expect, test } from "vitest";
import { laneRuns, placeInLanes } from "./lanes";

const lanes = ["work", "family", "kids"];
const none = new Set<string>();

test("runs: adjacent calendars merge, gaps split, spanning covers all", () => {
  expect(laneRuns(["work"], lanes, none)).toEqual([[0, 1]]);
  expect(laneRuns(["family", "work"], lanes, none)).toEqual([[0, 2]]);
  expect(laneRuns(["work", "kids"], lanes, none)).toEqual([[0, 1], [2, 1]]);
  expect(laneRuns(["everyone"], lanes, new Set(["everyone"]))).toEqual([[0, 3]]);
  expect(laneRuns(["hidden"], lanes, none)).toEqual([[0, 3]]);
});

type E = { id: string; cals: string[]; s: number; e: number };
const H = 3600_000;
const place = (items: E[]) =>
  Object.fromEntries(
    placeInLanes(items, lanes, (x) => x.cals, none, (x) => ({ start: x.s * H, end: x.e * H }))
      .map((p) => [`${p.item.id}@${p.x0.toFixed(3)}`, [+p.x1.toFixed(3), p.under]]),
  );

test("multi-calendar event spans its columns underneath; single events sit in their lane", () => {
  expect(place([
    { id: "both", cals: ["work", "family"], s: 9, e: 10 },
    { id: "w", cals: ["work"], s: 9, e: 10 },
    { id: "k", cals: ["kids"], s: 9, e: 10 },
  ])).toEqual({
    "both@0.000": [0.667, true],
    "w@0.000": [0.333, false],
    "k@0.667": [1, false],
  });
});

test("non-adjacent calendars render once per run", () => {
  expect(place([{ id: "wk", cals: ["work", "kids"], s: 9, e: 10 }])).toEqual({
    "wk@0.000": [0.333, false],
    "wk@0.667": [1, false],
  });
});
