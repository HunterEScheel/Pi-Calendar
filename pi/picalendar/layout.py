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


def lanes_for(calendars: list[Calendar], events: list[Event], group_mode: str) -> list[str | None]:
    """Lane ids: one per calendar that has timed events in the window ("lanes"), or one shared lane.
    Calendars that span all columns never get a lane of their own."""
    if group_mode != "lanes":
        return [None]
    used = {e.calendar_id for e in events if not e.all_day}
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
    is_span = (lambda e: e.calendar_id in spanning) if laned else (lambda e: False)
    # Spanning calendars first (drawn underneath, full width), then each lane on top.
    groups: list[tuple[float, float, list[Event]]] = [(0.0, 1.0, [e for e in timed if is_span(e)])]
    for lid in lanes:
        li = lane_index[lid]
        groups.append((li * lane_w, lane_w,
                       [e for e in timed if not is_span(e) and (lid is None or e.calendar_id == lid)]))
    for left, width, group in groups:
        placed = layout_overlaps(
            group,
            lambda e: (max(e.start, vis_start).timestamp(), min(e.end, vis_end).timestamp()),
            lambda e: order.get(e.calendar_id, 0),
        )
        for p in placed:
            e = p.item
            s, en = max(e.start, vis_start), min(e.end, vis_end)
            x0 = left + width * p.col / p.cols
            blocks.append(Block(
                event=e, start=s, end=en,
                x0=x0, x1=x0 + width / p.cols,
                y0=(s - vis_start).total_seconds() / span,
                y1=(en - vis_start).total_seconds() / span,
                clipped_top=e.start < vis_start,
                clipped_bottom=e.end > vis_end,
            ))
    return DayLayout(day, all_day, blocks, hidden_before, hidden_after)
