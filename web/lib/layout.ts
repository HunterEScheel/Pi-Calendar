// Side-by-side layout for overlapping timed events.
// Same algorithm as pi/picalendar/layout.py: keep the two in sync.

export interface Interval {
  start: number; // ms
  end: number;   // ms (exclusive)
}

export interface Placed<T> {
  item: T;
  col: number;  // 0-based column inside its overlap cluster
  cols: number; // total columns in that cluster
}

/**
 * Groups items into clusters of transitively-overlapping intervals and assigns
 * each the first free column (greedy). Every item in a cluster shares `cols`,
 * so widths are consistent. `tiebreak` orders same-start items (e.g. by
 * calendar order so one calendar's events sit next to each other).
 */
export function layoutOverlaps<T>(
  items: T[],
  interval: (t: T) => Interval,
  tiebreak: (a: T, b: T) => number = () => 0,
): Placed<T>[] {
  const sorted = [...items].sort((a, b) => {
    const ia = interval(a), ib = interval(b);
    return ia.start - ib.start || tiebreak(a, b) || ib.end - ia.end;
  });

  const out: Placed<T>[] = [];
  let cluster: Placed<T>[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    for (const p of cluster) p.cols = colEnds.length;
    out.push(...cluster);
    cluster = [];
    colEnds = [];
  };

  for (const item of sorted) {
    const { start, end: rawEnd } = interval(item);
    const end = Math.max(rawEnd, start + 1);
    if (start >= clusterEnd && cluster.length) flush();
    let col = colEnds.findIndex((e) => e <= start);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(end);
    } else {
      colEnds[col] = end;
    }
    cluster.push({ item, col, cols: 0 });
    clusterEnd = cluster.length === 1 ? end : Math.max(clusterEnd, end);
  }
  if (cluster.length) flush();
  return out;
}
