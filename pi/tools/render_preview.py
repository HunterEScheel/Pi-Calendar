"""Render the 2-day view with sample data to a PNG (no display needed).

    SDL_VIDEODRIVER=dummy python3 tools/render_preview.py out.png [WIDTHxHEIGHT]
"""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pygame  # noqa: E402

from picalendar.layout import lanes_for, layout_day  # noqa: E402
from picalendar.model import day_starts, parse_feed  # noqa: E402
from picalendar.render import Renderer  # noqa: E402


def sample_feed(now_utc: datetime) -> dict:
    tz_off = timedelta(hours=-6)  # America/Chicago in December
    local_midnight = (now_utc + tz_off).replace(hour=0, minute=0, second=0, microsecond=0) - tz_off

    def at(day, h, m=0):
        return (local_midnight + timedelta(days=day, hours=h, minutes=m)).isoformat()

    evs = [
        ("work", "Standup", 0, (9, 0), (9, 30), {}),
        ("work", "Design review", 0, (10, 0), (11, 30), {"location": "Room 4B"}),
        ("work", "1:1 with Alex", 0, (10, 30), (11, 0), {"conference_url": "x"}),
        ("family", "School pickup", 0, (15, 0), (15, 45), {"completed_at": "x"}),
        ("family", "Dinner w/ grandparents", 0, (18, 0), (19, 30), {"notes": "bring pie"}),
        ("fitness", "Gym", 0, (6, 30), (7, 30), {}),
        ("work", "Sprint planning", 1, (13, 0), (14, 30), {}),
        ("family", "Dentist", 1, (13, 30), (14, 30), {"location": "Main St Dental"}),
        ("fitness", "Run", 1, (17, 0), (18, 0), {"transparency": "transparent"}),
        ("work", "Offsite", 2, (8, 0), (16, 0), {}),
        ("family", "Soccer practice", 2, (16, 30), (18, 0), {}),
        ("family", "Movie night", 2, (20, 0), (22, 30), {}),
        ("everyone", "Family dinner", 0, (17, 30), (19, 0), {}),
        ("everyone", "Zoo trip", 1, (9, 0), (12, 0), {}),
        ("family", "Parent-teacher", 0, (13, 0), (14, 0), {"also_calendar_ids": ["fitness"]}),
        ("work", "Team lunch", 1, (12, 0), (13, 0), {"also_calendar_ids": ["family"]}),
    ]
    events = [{
        "id": f"e{i}", "calendar_id": c, "title": t, "all_day": False,
        "start_at": at(d, *s), "end_at": at(d, *e), **x,
    } for i, (c, t, d, s, e, x) in enumerate(evs)]
    day1 = (now_utc + tz_off).date()
    events.append({"id": "ad1", "calendar_id": "family", "title": "Mom's birthday", "all_day": True,
                   "start_at": "", "end_at": "", "start_date": str(day1 + timedelta(days=1)),
                   "end_date": str(day1 + timedelta(days=2))})
    return {
        "default_location": {"name": "Home", "color": "#4285f4"},
        "locations": [{"day": str(day1 + timedelta(days=1)), "calendar_id": None, "name": "Lake cabin", "color": "#22c55e"},
                      {"day": str(day1 + timedelta(days=1)), "calendar_id": "work", "name": "Home", "color": "#4285f4"},
                      {"day": str(day1), "calendar_id": "fitness", "name": "Grandma's", "color": "#f59e0b"}],
        "device": {"name": "Kitchen", "timezone": "America/Chicago", "days": 2,
                   "day_start_hour": 6, "day_end_hour": 22, "channel": "x"},
        "calendars": [
            {"id": "work", "name": "Work", "color": "#4285f4"},
            {"id": "family", "name": "Family", "color": "#f4511e"},
            {"id": "fitness", "name": "Fitness", "color": "#33b679"},
            {"id": "everyone", "name": "Everyone", "color": "#8e24aa", "spans_all": True},
        ],
        "events": events,
    }


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "preview.png"
    w, h = map(int, (sys.argv[2] if len(sys.argv) > 2 else "800x480").split("x"))
    mode = sys.argv[3] if len(sys.argv) > 3 else "lanes"
    pygame.display.init()
    pygame.font.init()
    screen = pygame.display.set_mode((w, h))
    now_utc = datetime.now(timezone.utc).replace(hour=17, minute=10)  # 11:10 local
    snap = parse_feed(sample_feed(now_utc))
    now = now_utc.astimezone(snap.settings.tz)
    st = snap.settings
    starts = day_starts(now, st.days)
    lanes = lanes_for(snap.calendars, snap.events, mode)
    order = {c.id: c.order for c in snap.calendars}
    days = [layout_day(d, snap.events, lanes, order, st.day_start_hour, st.day_end_hour,
                       {c.id for c in snap.calendars if c.spans_all}) for d in starts]
    Renderer(screen).calendar(snap, days, lanes, now, True, now)
    pygame.image.save(screen, out)
    print("wrote", out)


if __name__ == "__main__":
    main()
