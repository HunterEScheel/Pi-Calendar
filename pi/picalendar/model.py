"""Feed parsing. Server data is UTC; everything here converts to the device's zone."""
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo


@dataclass
class Calendar:
    id: str
    name: str
    color: str
    order: int
    spans_all: bool = False  # e.g. "Everyone": stretches across every calendar column


@dataclass
class Event:
    id: str
    calendar_id: str
    title: str
    start: datetime  # aware, device tz (all-day: local midnight)
    end: datetime
    all_day: bool
    color: str
    location: str | None = None
    notes: str | None = None
    completed: bool = False
    has_video: bool = False
    free: bool = False
    also_calendar_ids: tuple[str, ...] = ()  # other calendars it belongs to

    @property
    def calendar_ids(self) -> list[str]:
        """Every calendar the event belongs to, main calendar first."""
        return [self.calendar_id, *self.also_calendar_ids]


@dataclass
class Settings:
    name: str = "Pi Calendar"
    tz: ZoneInfo = field(default_factory=lambda: ZoneInfo("UTC"))
    days: int = 2
    day_start_hour: int = 7
    day_end_hour: int = 22
    channel: str = ""


@dataclass
class Place:
    name: str
    color: str


@dataclass
class Snapshot:
    settings: Settings
    calendars: list[Calendar]
    events: list[Event]
    default_place: Place | None = None
    # (day, calendar_id or None for the whole household) -> place
    day_places: dict[tuple[date, str | None], Place] = field(default_factory=dict)

    def where(self, day: date, calendar_id: str | None = None) -> tuple[Place | None, bool]:
        """(place, away) for a person on a day: their pick, else a legacy household pick, else the default."""
        p = (self.day_places.get((day, calendar_id)) if calendar_id else None) or self.day_places.get((day, None))
        if p is None:
            return self.default_place, False
        away = self.default_place is None or p.name != self.default_place.name
        return p, away

    def common(self, day: date) -> tuple[Place | None, bool, bool]:
        """(place, away, split) across people: their shared place, or split=True when they differ."""
        people = [c.id for c in self.calendars if not c.spans_all]
        if not people:
            p, away = self.where(day)
            return p, away, False
        each = [self.where(day, cid) for cid in people]
        names = {p.name if p else None for p, _ in each}
        if len(names) == 1:
            return each[0][0], each[0][1], False
        return None, False, True


def _utc(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def parse_feed(feed: dict) -> Snapshot:
    d = feed["device"]
    try:
        tz = ZoneInfo(d.get("timezone") or "UTC")
    except Exception:
        tz = ZoneInfo("UTC")
    settings = Settings(
        name=d.get("name") or "Pi Calendar",
        tz=tz,
        days=int(d.get("days") or 2),
        day_start_hour=int(d.get("day_start_hour", 7)),
        day_end_hour=int(d.get("day_end_hour", 22)),
        channel=d.get("channel", ""),
    )
    cals = [
        Calendar(id=c["id"], name=c.get("name") or "Calendar", color=c.get("color") or "#4285f4", order=i,
                 spans_all=bool(c.get("spans_all")))
        for i, c in enumerate(feed.get("calendars", []))
    ]
    cal_by_id = {c.id: c for c in cals}
    events = []
    for e in feed.get("events", []):
        # Only calendars shown on the Pi count; the first shown one acts as the main calendar.
        shown = [c for c in [e["calendar_id"], *(e.get("also_calendar_ids") or [])] if c in cal_by_id]
        shown = list(dict.fromkeys(shown))
        if not shown:
            continue
        cal = cal_by_id[shown[0]]
        if e.get("all_day") and e.get("start_date"):
            start = datetime.combine(date.fromisoformat(e["start_date"]), time(), tz)
            end = datetime.combine(date.fromisoformat(e["end_date"]), time(), tz)
        else:
            start = _utc(e["start_at"]).astimezone(tz)
            end = _utc(e["end_at"]).astimezone(tz)
        events.append(Event(
            id=e["id"],
            calendar_id=cal.id,
            also_calendar_ids=tuple(shown[1:]),
            title=e.get("title") or "(No title)",
            start=start,
            end=max(end, start),
            all_day=bool(e.get("all_day")),
            color=e.get("color") or cal.color,
            location=e.get("location"),
            notes=e.get("notes"),
            completed=bool(e.get("completed_at")),
            has_video=bool(e.get("conference_url")),
            free=e.get("transparency") == "transparent",
        ))
    events.sort(key=lambda ev: (ev.start, cal_by_id[ev.calendar_id].order))

    d = feed.get("default_location")
    default_place = Place(d["name"], d.get("color") or "#f59e0b") if d and d.get("name") else None
    day_places = {
        (date.fromisoformat(x["day"]), x.get("calendar_id")): Place(x["name"], x.get("color") or "#f59e0b")
        for x in feed.get("locations", []) if x.get("name")
    }
    return Snapshot(settings, cals, events, default_place, day_places)


def day_starts(now: datetime, days: int) -> list[datetime]:
    """Local midnights for today and the following days (DST-safe)."""
    today = now.date()
    return [datetime.combine(today + timedelta(days=i), time(), now.tzinfo) for i in range(days)]
