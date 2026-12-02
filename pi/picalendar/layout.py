"""Layout for the 2-day view. layout_overlaps mirrors web/lib/layout.ts."""
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Callable, Generic, Sequence, TypeVar

from .model import Calendar, Event

T = TypeVar("T")


@dataclass
class Placed(Generic[T]):
    item: T
    col: int
    cols: int


def layout_overlaps(items: Sequence[T], interval: Callable[[T], tuple[float, float]],
                    tiebreak: Callable[[T], float] = lambda _: 0) -> list[Placed[T]]:
    """Cluster transitively-overlapping intervals; greedy first-free column per item."""
    def key(t):
        s, e = interval(t)
        return (s, tiebreak(t), -e)

    out: list[Placed[T]] = []
    cluster: list[Placed[T]] = []
    col_ends: list[float] = []
    cluster_end = float("-inf")

    def flush():
        nonlocal cluster, col_ends
        for p in cluster:
            p.cols = len(col_ends)
        out.extend(cluster)
        cluster, col_ends = [], []

    for item in sorted(items, key=key):
        s, e = interval(item)
        e = max(e, s + 1e-6)
        if cluster and s >= cluster_end:
            flush()
        col = next((i for i, ce in enumerate(col_ends) if ce <= s), -1)
        if col == -1:
            col = len(col_ends)
            col_ends.append(e)
        else:
            col_ends[col] = e
        cluster.append(Placed(item, col, 0))
        cluster_end = e if len(cluster) == 1 else max(cluster_end, e)
    if cluster:
        flush()
    return out


@dataclass
class Block:
    """A timed event positioned within one day column, as fractions of the column."""
    event: Event
    start: datetime  # clipped to the visible hours
    end: datetime
    x0: float  # 0..1 of day width
    x1: float
    y0: float  # 0..1 of visible hours
    y1: float
    clipped_top: bool
    clipped_bottom: bool


@dataclass
class DayLayout:
    day: datetime
    all_day: list[Event]
    blocks: list[Block]
    hidden_before: int  # timed events entirely before the visible hours
    hidden_after: int


def lane_runs(calendar_ids: list[str], lanes: list[str | None], spanning) -> list[tuple[int, int]]:
    """Contiguous (start, length) lane runs an event covers; spanning calendars cover all lanes."""
    if any(c in spanning for c in calendar_ids):
        return [(0, len(lanes))]
    idx = sorted({lanes.index(c) for c in calendar_ids if c in lanes})
    if not idx:
        return [(0, len(lanes))]
    runs: list[list[int]] = []
    for i in idx:
        if runs and runs[-1][0] + runs[-1][1] == i:
            runs[-1][1] += 1
        else:
            runs.append([i, 1])
    return [(a, b) for a, b in runs]


def lanes_for(calendars: list[Calendar], events: list[Event], group_mode: str) -> list[str | None]:
    """Lane ids: one per calendar that has timed events in the window ("lanes"), or one shared lane.
    Calendars that span all columns never get a lane of their own."""
    if group_mode != "lanes":
        return [None]
    used = {cid for e in events if not e.all_day for cid in e.calendar_ids}
    lanes = [c.id for c in calendars if c.id in used and not c.spans_all]
    return lanes or [None]


def layout_day(day: datetime, events: list[Event], lanes: list[str | None], order: dict[str, int],
               start_hour: int, end_hour: int, spanning: set[str] | frozenset[str] = frozenset()) -> DayLayout:
    day_end = day + timedelta(days=1)
    vis_start = day.replace(hour=start_hour) if start_hour < 24 else day_end
    vis_end = day_end if end_hour >= 24 else day.replace(hour=end_hour)
    span = (vis_end - vis_start).total_seconds()

    all_day, timed = [], []
    hidden_before = hidden_after = 0
    for e in events:
        if e.end <= day or e.start >= day_end:
            continue
        if e.all_day:
            all_day.append(e)
        elif e.end <= vis_start:
            hidden_before += 1
        elif e.start >= vis_end:
            hidden_after += 1
        else:
            timed.append(e)

    lane_w = 1 / len(lanes)
    lane_index = {lid: i for i, lid in enumerate(lanes)}
    blocks: list[Block] = []
    laned = lanes != [None]
    interval = lambda e: (max(e.start, vis_start).timestamp(), min(e.end, vis_end).timestamp())
    tiebreak = lambda e: order.get(e.calendar_id, 0)

    # (event, left, width): events covering several lanes (multi-calendar events and
    # "All columns" calendars like Everyone) are laid out first and drawn underneath;
    # single-lane events are laid out per lane on top. Mirrors web/src/lib/lanes.ts.
    multi: list[tuple[Event, int, int]] = []
    per_lane: list[list[Event]] = [[] for _ in lanes]
    for e in timed:
        for start, length in lane_runs(e.calendar_ids, lanes, spanning) if laned else [(0, 1)]:
            if length > 1 or len(lanes) == 1:
                multi.append((e, start, length))
            else:
                per_lane[start].append(e)

    def add(e: Event, x0: float, x1: float):
        s, en = max(e.start, vis_start), min(e.end, vis_end)
        blocks.append(Block(
            event=e, start=s, end=en, x0=x0, x1=x1,
            y0=(s - vis_start).total_seconds() / span,
            y1=(en - vis_start).total_seconds() / span,
            clipped_top=e.start < vis_start,
            clipped_bottom=e.end > vis_end,
        ))

    for p in layout_overlaps(multi, lambda m: interval(m[0]), lambda m: tiebreak(m[0])):
        e, start, length = p.item
        w = length * lane_w / p.cols
        add(e, start * lane_w + w * p.col, start * lane_w + w * (p.col + 1))
    for li, lane_events in enumerate(per_lane):
        for p in layout_overlaps(lane_events, interval, tiebreak):
            w = lane_w / p.cols
            add(p.item, li * lane_w + w * p.col, li * lane_w + w * (p.col + 1))
    return DayLayout(day, all_day, blocks, hidden_before, hidden_after)
