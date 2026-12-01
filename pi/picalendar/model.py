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


@dataclass
class Settings:
    name: str = "Pi Calendar"
    tz: ZoneInfo = field(default_factory=lambda: ZoneInfo("UTC"))
    days: int = 3
    day_start_hour: int = 7
    day_end_hour: int = 22
    channel: str = ""


@dataclass
class Snapshot:
    settings: Settings
    calendars: list[Calendar]
    events: list[Event]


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
        days=int(d.get("days") or 3),
        day_start_hour=int(d.get("day_start_hour", 7)),
        day_end_hour=int(d.get("day_end_hour", 22)),
        channel=d.get("channel", ""),
    )
    cals = [
        Calendar(id=c["id"], name=c.get("display_name") or c["summary"], color=c.get("color") or "#4285f4", order=i)
        for i, c in enumerate(feed.get("calendars", []))
    ]
    cal_by_id = {c.id: c for c in cals}
    events = []
    for e in feed.get("events", []):
        cal = cal_by_id.get(e["calendar_id"])
        if not cal:
            continue
        if e.get("all_day") and e.get("start_date"):
            start = datetime.combine(date.fromisoformat(e["start_date"]), time(), tz)
            end = datetime.combine(date.fromisoformat(e["end_date"]), time(), tz)
        else:
            start = _utc(e["start_at"]).astimezone(tz)
            end = _utc(e["end_at"]).astimezone(tz)
        events.append(Event(
            id=e["id"],
            calendar_id=cal.id,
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
    return Snapshot(settings, cals, events)


def day_starts(now: datetime, days: int) -> list[datetime]:
    """Local midnights for today and the following days (DST-safe)."""
    today = now.date()
    return [datetime.combine(today + timedelta(days=i), time(), now.tzinfo) for i in range(days)]
