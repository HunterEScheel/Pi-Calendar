import { expect, test } from "vitest";
import { describeRRule, fromRRule, toRRule } from "@shared/rrule-text.ts";

test("repeat picker round trip + descriptions", () => {
  const r = { freq: "WEEKLY" as const, interval: 2, byDay: ["MO", "WE"], end: { type: "count" as const, count: 5 } };
  expect(toRRule(r)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5");
  expect(fromRRule(toRRule(r))).toEqual(r);
  expect(describeRRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe("Every week on weekdays");
  expect(fromRRule("FREQ=MONTHLY;BYDAY=2TU")).toBeNull();
});
