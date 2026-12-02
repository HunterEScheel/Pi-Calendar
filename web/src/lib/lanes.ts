// Per-calendar column ("lane") layout for the 1/3-day views. Mirrors the Pi's
// pi/picalendar/layout.py (layout_day): keep the two in sync.
import { layoutOverlaps, type Interval } from "./layout";

export interface LanePlaced<T> {
  item: T;
  x0: number; // fraction of the day column
  x1: number;
  under: boolean; // multi-column events are drawn underneath single-column ones
}

/**
 * Contiguous runs of lane indices an event occupies: [start, length] pairs.
 * An event on any "spans all columns" calendar covers every lane.
 */
export function laneRuns(calendarIds: string[], laneIds: string[], spanning: Set<string>): [number, number][] {
  if (calendarIds.some((id) => spanning.has(id))) return [[0, laneIds.length]];
  const idx = [...new Set(calendarIds.map((id) => laneIds.indexOf(id)).filter((i) => i >= 0))].sort((a, b) => a - b);
  if (!idx.length) return [[0, laneIds.length]]; // none of its calendars has a lane: use the whole day
  const runs: [number, number][] = [];
  for (const i of idx) {
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === i) last[1]++;
    else runs.push([i, 1]);
  }
  return runs;
}

/**
 * Places items into lanes. Single-lane items are laid out per lane (overlaps
 * side by side); items covering several lanes are laid out among themselves
 * across their run and marked `under`. An item on non-adjacent calendars
 * appears once per run.
 */
export function placeInLanes<T>(
  items: T[],
  laneIds: string[],
  calendarsOf: (t: T) => string[],
  spanning: Set<string>,
  interval: (t: T) => Interval,
  tiebreak: (a: T, b: T) => number = () => 0,
): LanePlaced<T>[] {
  const L = Math.max(1, laneIds.length);
  const multi: { item: T; run: [number, number] }[] = [];
  const perLane: T[][] = laneIds.map(() => []);
  for (const it of items) {
    for (const run of laneRuns(calendarsOf(it), laneIds, spanning)) {
      if (run[1] > 1 || laneIds.length <= 1) multi.push({ item: it, run });
      else perLane[run[0]].push(it);
    }
  }
  const out: LanePlaced<T>[] = [];
  for (const p of layoutOverlaps(multi, (m) => interval(m.item), (a, b) => tiebreak(a.item, b.item))) {
    const [start, len] = p.item.run;
    const w = len / L / p.cols;
    const x0 = start / L + w * p.col;
    out.push({ item: p.item.item, x0, x1: x0 + w, under: laneIds.length > 1 });
  }
  perLane.forEach((laneItems, li) => {
    for (const p of layoutOverlaps(laneItems, interval, tiebreak)) {
      const w = 1 / L / p.cols;
      const x0 = li / L + w * p.col;
      out.push({ item: p.item, x0, x1: x0 + w, under: false });
    }
  });
  return out;
}
