import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from picalendar.layout import layout_day, layout_overlaps, lanes_for
from picalendar.model import Calendar, Event, parse_feed

TZ = ZoneInfo("America/Chicago")


def ev(id, cal, sh, eh, day=1):
    return Event(id=id, calendar_id=cal, title=id, all_day=False, color="#000",
                 start=datetime(2026, 12, day, int(sh), int(sh % 1 * 60), tzinfo=TZ),
                 end=datetime(2026, 12, day, int(eh), int(eh % 1 * 60), tzinfo=TZ))


class LayoutOverlaps(unittest.TestCase):
    def run_layout(self, items):
        r = layout_overlaps(items, lambda x: (x[1], x[2]))
        return {p.item[0]: (p.col, p.cols) for p in r}

    def test_full_width(self):
        self.assertEqual(self.run_layout([("a", 9, 10), ("b", 10, 11)]), {"a": (0, 1), "b": (0, 1)})

    def test_split(self):
        self.assertEqual(self.run_layout([("a", 9, 11), ("b", 10, 12)]), {"a": (0, 2), "b": (1, 2)})

    def test_reuse_columns(self):
        self.assertEqual(self.run_layout([("a", 9, 12), ("b", 9, 10), ("c", 10, 11)]),
                         {"a": (0, 2), "b": (1, 2), "c": (1, 2)})

    def test_transitive(self):
        self.assertEqual(self.run_layout([("a", 9, 10.5), ("b", 10, 11.5), ("c", 11, 12), ("d", 13, 14)]),
                         {"a": (0, 2), "b": (1, 2), "c": (0, 2), "d": (0, 1)})


class DayLayoutTest(unittest.TestCase):
    def setUp(self):
        self.cals = [Calendar("w", "Work", "#f00", 0), Calendar("h", "Home", "#0f0", 1)]
        self.day = datetime(2026, 12, 1, tzinfo=TZ)

    def test_lanes_group_by_calendar(self):
        events = [ev("w1", "w", 9, 10), ev("h1", "h", 9, 10), ev("h2", "h", 9.5, 11)]
        lanes = lanes_for(self.cals, events, "lanes")
        self.assertEqual(lanes, ["w", "h"])
        dl = layout_day(self.day, events, lanes, {"w": 0, "h": 1}, 7, 22)
        pos = {b.event.id: (round(b.x0, 3), round(b.x1, 3)) for b in dl.blocks}
        self.assertEqual(pos["w1"], (0.0, 0.5))      # work lane, alone
        self.assertEqual(pos["h1"], (0.5, 0.75))     # home lane, split with h2
        self.assertEqual(pos["h2"], (0.75, 1.0))

    def test_merged_mode_overlaps_across_calendars(self):
        events = [ev("w1", "w", 9, 10), ev("h1", "h", 9, 10)]
        lanes = lanes_for(self.cals, events, "merged")
        dl = layout_day(self.day, events, lanes, {"w": 0, "h": 1}, 7, 22)
        pos = {b.event.id: (b.x0, b.x1) for b in dl.blocks}
        self.assertEqual(pos, {"w1": (0.0, 0.5), "h1": (0.5, 1.0)})

    def test_spanning_calendar_covers_all_lanes(self):
        cals = self.cals + [Calendar("e", "Everyone", "#80f", 2, spans_all=True)]
        events = [ev("w1", "w", 9, 10), ev("h1", "h", 9, 10), ev("all", "e", 9, 11)]
        lanes = lanes_for(cals, events, "lanes")
        self.assertEqual(lanes, ["w", "h"])  # Everyone gets no lane of its own
        dl = layout_day(self.day, events, lanes, {"w": 0, "h": 1, "e": 2}, 7, 22, {"e"})
        self.assertEqual(dl.blocks[0].event.id, "all")  # drawn first (underneath)
        self.assertEqual((dl.blocks[0].x0, dl.blocks[0].x1), (0.0, 1.0))
        pos = {b.event.id: (b.x0, b.x1) for b in dl.blocks}
        self.assertEqual(pos["w1"], (0.0, 0.5))
        self.assertEqual(pos["h1"], (0.5, 1.0))

    def test_multi_calendar_event_spans_its_lanes(self):
        cals = self.cals + [Calendar("k", "Kids", "#00f", 2)]
        both = ev("both", "w", 9, 10)
        both.also_calendar_ids = ("h",)
        split = ev("split", "w", 12, 13)
        split.also_calendar_ids = ("k",)
        events = [both, split, ev("k1", "k", 9, 10), ev("h1", "h", 15, 16)]
        lanes = lanes_for(cals, events, "lanes")
        self.assertEqual(lanes, ["w", "h", "k"])
        dl = layout_day(self.day, events, lanes, {"w": 0, "h": 1, "k": 2}, 7, 22)
        pos = sorted((b.event.id, round(b.x0, 3), round(b.x1, 3)) for b in dl.blocks)
        self.assertEqual(pos, [
            ("both", 0.0, 0.667),           # Work + Home side by side -> one block across both
            ("h1", 0.333, 0.667),
            ("k1", 0.667, 1.0),
            ("split", 0.0, 0.333), ("split", 0.667, 1.0),  # Work + Kids not adjacent -> twice
        ])

    def test_hidden_and_clipped(self):
        events = [ev("early", "w", 5, 6), ev("late", "w", 22.5, 23), ev("span", "w", 6, 8)]
        dl = layout_day(self.day, events, ["w"], {}, 7, 22)
        self.assertEqual((dl.hidden_before, dl.hidden_after), (1, 1))
        self.assertTrue(dl.blocks[0].clipped_top)
        self.assertAlmostEqual(dl.blocks[0].y0, 0.0)


class FeedParsing(unittest.TestCase):
    def test_utc_to_local_and_all_day(self):
        snap = parse_feed({
            "device": {"name": "Kitchen", "timezone": "America/Chicago", "days": 2,
                       "day_start_hour": 7, "day_end_hour": 22, "channel": "abc"},
            "calendars": [{"id": "c1", "name": "Family", "color": "#123456"}],
            "events": [
                {"id": "e1", "calendar_id": "c1", "title": "Dinner", "all_day": False,
                 "start_at": "2026-12-02T00:30:00+00:00", "end_at": "2026-12-02T01:30:00+00:00"},
                {"id": "e2", "calendar_id": "c1", "title": "Holiday", "all_day": True,
                 "start_at": "2026-12-01T00:00:00+00:00", "end_at": "2026-12-02T00:00:00+00:00",
                 "start_date": "2026-12-01", "end_date": "2026-12-02", "completed_at": "2026-12-01T10:00:00Z"},
            ],
        })
        dinner = next(e for e in snap.events if e.id == "e1")
        self.assertEqual((dinner.start.day, dinner.start.hour, dinner.start.minute), (1, 18, 30))
        self.assertEqual(snap.where(datetime(2026, 12, 1).date()), (None, False))
        hol = next(e for e in snap.events if e.id == "e2")
        self.assertEqual((hol.start.day, hol.start.hour), (1, 0))
        self.assertTrue(hol.completed)


class Locations(unittest.TestCase):
    def test_default_and_away(self):
        snap = parse_feed({
            "device": {"timezone": "America/Chicago"}, "calendars": [], "events": [],
            "default_location": {"name": "Home", "color": "#111111"},
            "locations": [{"day": "2026-12-12", "name": "Lake cabin", "color": "#22c55e"},
                          {"day": "2026-12-14", "name": "Home", "color": "#111111"}],
        })
        d = lambda n: datetime(2026, 12, n).date()
        self.assertEqual(snap.where(d(11))[0].name, "Home")
        self.assertFalse(snap.where(d(11))[1])
        self.assertEqual(snap.where(d(12))[0].name, "Lake cabin")
        self.assertTrue(snap.where(d(12))[1])
        self.assertFalse(snap.where(d(14))[1])

    def test_per_person_and_split(self):
        snap = parse_feed({
            "device": {"timezone": "America/Chicago"},
            "calendars": [{"id": "k", "name": "Kathryn"}, {"id": "h", "name": "Hunter"},
                          {"id": "all", "name": "All Calendars", "spans_all": True}],
            "events": [],
            "default_location": {"name": "Home", "color": "#111111"},
            "locations": [{"day": "2026-12-12", "calendar_id": "k", "name": "Aberdeen", "color": "#f59e0b"},
                          {"day": "2026-12-12", "calendar_id": "h", "name": "Aberdeen", "color": "#f59e0b"},
                          {"day": "2026-12-13", "calendar_id": "h", "name": "Sioux Falls", "color": "#8e24aa"}],
        })
        d = lambda n: datetime(2026, 12, n).date()
        self.assertEqual((snap.common(d(12))[0].name, snap.common(d(12))[2]), ("Aberdeen", False))
        self.assertEqual(snap.common(d(13)), (None, False, True))  # split up
        self.assertEqual(snap.where(d(13), "k")[0].name, "Home")
        self.assertEqual(snap.where(d(13), "h")[0].name, "Sioux Falls")
        self.assertEqual(snap.common(d(14))[0].name, "Home")

if __name__ == "__main__":
    unittest.main()
