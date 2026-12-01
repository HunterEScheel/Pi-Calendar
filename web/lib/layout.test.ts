import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutOverlaps } from "./layout.ts";

const H = 3600_000;
type E = { id: string; s: number; e: number };
const iv = (x: E) => ({ start: x.s * H, end: x.e * H });
const byId = (r: ReturnType<typeof layoutOverlaps<E>>) =>
  Object.fromEntries(r.map((p) => [p.item.id, [p.col, p.cols]]));

test("non-overlapping events are full width", () => {
  const r = byId(layoutOverlaps<E>([{ id: "a", s: 9, e: 10 }, { id: "b", s: 10, e: 11 }], iv));
  assert.deepEqual(r, { a: [0, 1], b: [0, 1] });
});

test("two overlapping events split in half", () => {
  const r = byId(layoutOverlaps<E>([{ id: "a", s: 9, e: 11 }, { id: "b", s: 10, e: 12 }], iv));
  assert.deepEqual(r, { a: [0, 2], b: [1, 2] });
});

test("columns are reused inside a cluster", () => {
  const r = byId(layoutOverlaps<E>([
    { id: "a", s: 9, e: 12 },
    { id: "b", s: 9, e: 10 },
    { id: "c", s: 10, e: 11 },
  ], iv));
  assert.deepEqual(r, { a: [0, 2], b: [1, 2], c: [1, 2] });
});

test("transitive overlap forms one cluster", () => {
  const r = byId(layoutOverlaps<E>([
    { id: "a", s: 9, e: 10.5 },
    { id: "b", s: 10, e: 11.5 },
    { id: "c", s: 11, e: 12 },
    { id: "d", s: 13, e: 14 },
  ], iv));
  assert.deepEqual(r, { a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
});
