"""Pi Calendar display loop.

States: pairing (shows a code) -> paired (2-day view). The feed is fetched on
start, on every Realtime ping (debounced), and every PICAL_REFRESH_MINUTES as a
safety net. The screen redraws on data change and once a minute for the clock.
"""
import logging
import os
import signal
import threading
import time
from datetime import datetime

import pygame
import requests

from . import config as config_mod
from .api import Api, DeviceIdentity
from .layout import lanes_for, layout_day
from .model import Snapshot, day_starts, parse_feed
from .realtime import BroadcastListener
from .render import Renderer

log = logging.getLogger("picalendar")
DEBOUNCE_S = 2.0


class App:
    def __init__(self):
        self.cfg = config_mod.load()
        self.identity = DeviceIdentity(self.cfg.state_dir)
        self.api = Api(self.cfg.supabase_url, self.cfg.supabase_key, self.identity)
        self.web_url = os.environ.get("PICAL_WEB_URL")
        self.snapshot: Snapshot | None = None
        self.pair_code: str | None = None
        self.error: str | None = None
        self.connected = False
        self.updated_at: datetime | None = None
        self.fetch_requested = threading.Event()
        self.dirty = threading.Event()
        self.running = True
        self.rt = BroadcastListener(self.cfg.supabase_url, self.cfg.supabase_key,
                                    on_ping=self.request_fetch, on_status=self._on_rt_status)

    # -------------------------------------------------------------- data
    def _on_rt_status(self, ok: bool):
        self.connected = ok
        self.dirty.set()

    def request_fetch(self):
        self.fetch_requested.set()

    def _fetch_loop(self):
        last = 0.0
        while self.running:
            timeout = self.cfg.refresh_minutes * 60 if self.snapshot else 30  # poll faster while pairing
            triggered = self.fetch_requested.wait(timeout=timeout)
            if triggered:
                time.sleep(max(0.0, DEBOUNCE_S - (time.monotonic() - last)))  # coalesce bursts
            self.fetch_requested.clear()
            last = time.monotonic()
            self._fetch_once()

    def _fetch_once(self):
        try:
            feed = self.api.feed()
            if feed is None:
                # Unknown secret (e.g. unpaired on the website): start over.
                log.info("device unknown to server; generating a new identity")
                self.identity.reset()
                self.snapshot = None
                feed = self._start_pairing()
            elif not feed.get("paired"):
                if not feed.get("pair_code") or _expired(feed.get("pair_expires_at")):
                    feed = self._start_pairing()
                else:
                    self.pair_code = feed["pair_code"]
                    self.rt.subscribe(feed["channel"])
            if feed and feed.get("paired"):
                self.snapshot = parse_feed(feed)
                self.pair_code = None
                self.rt.subscribe(self.snapshot.settings.channel)
                self.updated_at = datetime.now(self.snapshot.settings.tz)
            self.error = None
        except requests.RequestException as e:
            log.warning("fetch failed: %s", e)
            self.error = "Can't reach the server"
        except Exception:
            log.exception("fetch failed")
            self.error = "Unexpected error"
        self.dirty.set()

    def _start_pairing(self) -> dict | None:
        res = self.api.pair()
        self.rt.subscribe(res["channel"])
        if res.get("paired"):
            return self.api.feed()
        self.pair_code = res["pair_code"]
        return None

    # -------------------------------------------------------------- UI
    def draw(self, r: Renderer):
        snap = self.snapshot
        if snap:
            st = snap.settings
            now = datetime.now(st.tz)
            starts = day_starts(now, st.days)
            lanes = lanes_for(snap.calendars, [e for e in snap.events if e.end > starts[0]], self.cfg.group_mode)
            order = {c.id: c.order for c in snap.calendars}
            days = [layout_day(d, snap.events, lanes, order, st.day_start_hour, st.day_end_hour,
                       {c.id for c in snap.calendars if c.spans_all}) for d in starts]
            r.calendar(snap, days, lanes, now, self.connected and not self.error, self.updated_at)
        elif self.pair_code:
            r.pairing(self.pair_code, self.web_url)
        else:
            r.message("Pi Calendar", [self.error or "Connecting…"], datetime.now().astimezone())

    def _open_display(self):
        """(screen surface, present fn, cleanup fn).

        Fullscreen on the Pi defaults to drawing straight into the Linux framebuffer
        (/dev/fb0): no GPU/EGL needed, which is what reliably shows up on a Pi Zero.
        PICAL_DISPLAY=sdl uses an SDL window/KMS instead (desktop testing, other boards).
        """
        mode = os.environ.get("PICAL_DISPLAY", "auto")
        if self.cfg.fullscreen and mode in ("auto", "fb") and os.path.exists("/dev/fb0"):
            from .fbdev import Framebuffer
            os.environ["SDL_VIDEODRIVER"] = "dummy"  # no SDL window; we only use its drawing
            pygame.display.init()
            pygame.font.init()
            fb = Framebuffer("/dev/fb0")
            screen = fb.surface()
            return screen, lambda: fb.show(screen), fb.close
        if self.cfg.fullscreen:
            os.environ.setdefault("SDL_VIDEODRIVER", "kmsdrm")
        pygame.display.init()
        pygame.font.init()
        if self.cfg.fullscreen:
            info = pygame.display.Info()
            screen = pygame.display.set_mode((info.current_w, info.current_h), pygame.FULLSCREEN)
        else:
            screen = pygame.display.set_mode((self.cfg.width, self.cfg.height))
        pygame.display.set_caption("Pi Calendar")
        pygame.mouse.set_visible(False)
        return screen, pygame.display.flip, lambda: None

    def run(self):
        screen, present, cleanup = self._open_display()
        renderer = Renderer(screen, present)

        threading.Thread(target=self._fetch_loop, daemon=True, name="fetch").start()
        self.request_fetch()

        last_minute = -1
        clock = pygame.time.Clock()
        while self.running:
            for ev in pygame.event.get():
                if ev.type == pygame.QUIT or (ev.type == pygame.KEYDOWN and ev.key in (pygame.K_ESCAPE, pygame.K_q)):
                    self.running = False
                elif ev.type == pygame.KEYDOWN and ev.key == pygame.K_r:
                    self.request_fetch()
            minute = int(time.time() // 60)
            if self.dirty.is_set() or minute != last_minute:
                self.dirty.clear()
                last_minute = minute
                self.draw(renderer)
            clock.tick(2)  # 2 fps event polling keeps the Zero W's single core idle
        self.rt.stop()
        cleanup()
        pygame.quit()


def _expired(iso: str | None) -> bool:
    if not iso:
        return True
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() < time.time() + 30


def main():
    logging.basicConfig(level=os.environ.get("PICAL_LOG", "INFO"), format="%(asctime)s %(name)s %(levelname)s %(message)s")
    app = App()
    signal.signal(signal.SIGTERM, lambda *_: setattr(app, "running", False))
    app.run()


if __name__ == "__main__":
    main()
