"""pygame renderer. Targets pygame 2.1 (Raspberry Pi OS Bookworm's python3-pygame)."""
from datetime import datetime, timedelta

import pygame

from .layout import DayLayout, Block
from .model import Snapshot

FONT_REGULAR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

BG = (16, 18, 23)
PANEL = (24, 27, 34)
LINE = (44, 49, 58)
LINE_SOFT = (32, 36, 44)
DAY_LINE = (92, 100, 114)  # between days: clearly stronger than hour/calendar lines
FG = (230, 232, 235)
MUTED = (150, 158, 170)
ACCENT = (96, 165, 250)
NOW = (248, 113, 113)
OK = (74, 222, 128)


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    try:
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except (ValueError, IndexError):
        return 66, 133, 244


def text_on(rgb) -> tuple[int, int, int]:
    r, g, b = rgb
    return (20, 20, 20) if (0.299 * r + 0.587 * g + 0.114 * b) > 165 else (255, 255, 255)


def mix(a, b, t: float):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def fmt_time(d: datetime, short: bool = False) -> str:
    h = d.hour % 12 or 12
    ampm = "a" if d.hour < 12 else "p"
    if short and d.minute == 0:
        return f"{h}{ampm}"
    return f"{h}:{d.minute:02d}{ampm}"


def fmt_hour_label(h: int) -> str:
    return "12p" if h == 12 else ("12a" if h % 24 == 0 else (f"{h}a" if h < 12 else f"{h - 12}p"))


class Fonts:
    def __init__(self, scale: float):
        def f(path, size):
            try:
                return pygame.font.Font(path, max(8, int(size * scale)))
            except (FileNotFoundError, OSError):
                return pygame.font.Font(None, max(10, int(size * scale * 1.3)))
        self.clock = f(FONT_BOLD, 26)
        self.date = f(FONT_REGULAR, 14)
        self.head = f(FONT_BOLD, 13)
        self.head_sub = f(FONT_REGULAR, 11)
        self.title = f(FONT_BOLD, 11)
        self.body = f(FONT_REGULAR, 10)
        self.small = f(FONT_REGULAR, 9)
        self.huge = f(FONT_BOLD, 72)
        self.big = f(FONT_REGULAR, 20)


def ellipsize(font: pygame.font.Font, text: str, width: int) -> str:
    if width <= 0:
        return ""
    if font.size(text)[0] <= width:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if font.size(text[:mid] + "…")[0] <= width:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo].rstrip() + "…" if lo else ""


def wrap(font: pygame.font.Font, text: str, width: int, max_lines: int) -> list[str]:
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if font.size(trial)[0] <= width:
            cur = trial
            continue
        if cur:
            lines.append(cur)
        cur = w
        if len(lines) == max_lines:
            break
    if cur and len(lines) < max_lines:
        lines.append(cur)
    if len(lines) == max_lines and " ".join(lines) != " ".join(words):
        lines[-1] = ellipsize(font, lines[-1] + " …", width)
    return [ellipsize(font, ln, width) for ln in lines]


class Renderer:
    def __init__(self, screen: pygame.Surface, present=None):
        # present() pushes the finished frame to the display: pygame.display.flip
        # for an SDL window, or the framebuffer writer on the Pi.
        self.present = present or pygame.display.flip
        self.screen = screen
        self.w, self.h = screen.get_size()
        self.s = min(self.w / 800, self.h / 480)
        self.f = Fonts(self.s)

    def px(self, v: float) -> int:
        return max(1, int(v * self.s))

    def blit(self, font, text, color, pos, anchor="topleft"):
        surf = font.render(text, True, color)
        rect = surf.get_rect(**{anchor: pos})
        self.screen.blit(surf, rect)
        return rect

    # ------------------------------------------------------------------ screens
    def message(self, title: str, lines: list[str], now: datetime | None = None):
        self.screen.fill(BG)
        if now:
            self.blit(self.f.clock, fmt_time(now), FG, (self.px(16), self.px(10)))
        cy = self.h // 2 - self.px(30)
        self.blit(self.f.big, title, FG, (self.w // 2, cy), "center")
        for i, ln in enumerate(lines):
            self.blit(self.f.date, ln, MUTED, (self.w // 2, cy + self.px(36) + i * self.px(22)), "center")
        self.present()

    def pairing(self, code: str, web_url: str | None):
        self.screen.fill(BG)
        self.blit(self.f.big, "Pair this display", FG, (self.w // 2, self.px(70)), "center")
        spaced = " ".join(code)
        r = self.blit(self.f.huge, spaced, ACCENT, (self.w // 2, self.h // 2), "center")
        pygame.draw.rect(self.screen, LINE, r.inflate(self.px(40), self.px(20)), width=2, border_radius=self.px(14))
        where = f"{web_url.rstrip('/')}/settings" if web_url else "the Pi Calendar website → Settings"
        self.blit(self.f.date, f"Open {where}", MUTED, (self.w // 2, self.h - self.px(110)), "center")
        self.blit(self.f.date, "and enter this code under “Pi displays”.", MUTED, (self.w // 2, self.h - self.px(86)), "center")
        self.blit(self.f.small, "Code refreshes automatically when it expires.", MUTED, (self.w // 2, self.h - self.px(50)), "center")
        self.present()

    # ------------------------------------------------------------------ calendar
    def calendar(self, snap: Snapshot, days: list[DayLayout], lanes: list[str | None], now: datetime,
                 connected: bool, updated_at: datetime | None):
        sc = self.screen
        sc.fill(BG)
        st = snap.settings
        cal_by_id = {c.id: c for c in snap.calendars}
        self._cal_colors = {c.id: c.color for c in snap.calendars}

        top_h = self.px(44)
        foot_h = self.px(22)
        gutter = self.px(30)
        head_h = self.px(34)

        # Top bar: clock, date, status, up next.
        self.blit(self.f.clock, fmt_time(now).replace("a", " AM").replace("p", " PM"), FG, (self.px(12), self.px(6)))
        clock_w = self.f.clock.size("12:00 PM")[0]
        self.blit(self.f.date, now.strftime("%A, %B ") + str(now.day), MUTED, (self.px(24) + clock_w, self.px(16)))
        self._up_next(snap, now, top_h)
        pygame.draw.line(sc, LINE, (0, top_h), (self.w, top_h))

        # All-day strip height: max chips any day has (cap 3).
        chip_h = self.px(16)
        max_chips = min(3, max((len(d.all_day) for d in days), default=0))
        allday_h = (max_chips * (chip_h + self.px(2)) + self.px(4)) if max_chips else 0

        grid_top = top_h + head_h + allday_h
        grid_bottom = self.h - foot_h
        grid_h = grid_bottom - grid_top
        col_w = (self.w - gutter) / len(days)
        hours = st.day_end_hour - st.day_start_hour

        # Hour lines + labels.
        for i in range(hours + 1):
            y = grid_top + int(grid_h * i / hours)
            pygame.draw.line(sc, LINE_SOFT, (gutter, y), (self.w, y))
            if 0 < i < hours:
                self.blit(self.f.small, fmt_hour_label(st.day_start_hour + i), MUTED, (gutter - self.px(4), y), "midright")

        for di, dl in enumerate(days):
            x0 = gutter + int(col_w * di)
            x1 = gutter + int(col_w * (di + 1))
            w = x1 - x0
            is_today = dl.day.date() == now.date()
            if di:
                pygame.draw.line(sc, DAY_LINE, (x0, top_h), (x0, grid_bottom), self.px(2))
            else:
                pygame.draw.line(sc, LINE, (x0, top_h), (x0, grid_bottom))

            # Day header.
            label = "Today" if is_today else ("Tomorrow" if dl.day.date() == (now + timedelta(days=1)).date() else dl.day.strftime("%A"))
            sub = dl.day.strftime("%b ") + str(dl.day.day)
            if is_today:
                pygame.draw.rect(sc, mix(BG, ACCENT, 0.18), (x0 + 1, top_h + 1, w - 1, head_h - 1))
            self.blit(self.f.head, label, ACCENT if is_today else FG, (x0 + self.px(8), top_h + self.px(3)))
            self.blit(self.f.head_sub, sub, MUTED, (x0 + self.px(8), top_h + self.px(18)))
            # Where we are that day: "⌂ Home" muted, "✈ Lake cabin" in its color, or "↔ Split".
            place, away, split = snap.common(dl.day.date())
            if split:
                sub_w = self.f.head_sub.size(sub)[0]
                text = ellipsize(self.f.head_sub, "↔ Split", w - sub_w - self.px(24))
                if text:
                    self.blit(self.f.head_sub, text, FG, (x1 - self.px(6), top_h + self.px(18)), "topright")
            elif place:
                sub_w = self.f.head_sub.size(sub)[0]
                room = w - sub_w - self.px(24)
                text = ellipsize(self.f.head_sub, ("✈ " if away else "⌂ ") + place.name, room)
                if text:
                    color = hex_rgb(place.color) if away else MUTED
                    r = self.blit(self.f.head_sub, text, color, (x1 - self.px(6), top_h + self.px(18)), "topright")
                    if away:
                        pygame.draw.rect(sc, hex_rgb(place.color), (x0 + 1, top_h + head_h - self.px(3), w - 1, self.px(3)))
            extra = []
            if dl.hidden_before:
                extra.append(f"↑{dl.hidden_before}")
            if dl.hidden_after:
                extra.append(f"↓{dl.hidden_after}")
            if extra:
                self.blit(self.f.small, " ".join(extra), MUTED, (x1 - self.px(6), top_h + self.px(5)), "topright")

            # All-day chips.
            y = top_h + head_h + self.px(2)
            for i, ev in enumerate(dl.all_day[:max_chips]):
                if i == max_chips - 1 and len(dl.all_day) > max_chips:
                    self.blit(self.f.small, f"+{len(dl.all_day) - i} more", MUTED, (x0 + self.px(6), y + self.px(2)))
                    break
                rgb = hex_rgb(ev.color)
                if ev.completed:
                    rgb = mix(BG, rgb, 0.45)
                r = pygame.Rect(x0 + self.px(3), y, w - self.px(6), chip_h)
                pygame.draw.rect(sc, rgb, r, border_radius=self.px(3))
                t = ("✓ " if ev.completed else "") + ev.title
                self.blit(self.f.body, ellipsize(self.f.body, t, r.w - self.px(8)), text_on(rgb), (r.x + self.px(4), r.centery), "midleft")
                y += chip_h + self.px(2)

            lane_labels: list = []
            # Lane separators + colour tabs (grouping by calendar).
            if len(lanes) > 1:
                for li, lid in enumerate(lanes):
                    lx = x0 + int(w * li / len(lanes))
                    if li:
                        pygame.draw.line(sc, LINE_SOFT, (lx, grid_top), (lx, grid_bottom))
                    cal = cal_by_id.get(lid) if lid else None
                    if cal:
                        lw = int(w / len(lanes))
                        pygame.draw.rect(sc, hex_rgb(cal.color), (lx + 1, grid_top, lw - 1, self.px(3)))
                        lane_labels.append((lx, lw, cal, lid))

            # Timed events.
            for b in dl.blocks:
                self._block(b, x0, w, grid_top, grid_h, now)

            # When people are split up, label each column with that person's location.
            _, _, split_day = snap.common(dl.day.date())
            for lx, lw, cal, lid in lane_labels:
                place, away = snap.where(dl.day.date(), lid)
                if not place or not split_day:
                    continue
                text = ellipsize(self.f.small, ("✈ " if away else "⌂ ") + place.name, lw - self.px(6))
                if not text:
                    continue
                surf = self.f.small.render(text, True, hex_rgb(place.color) if away else FG)
                box = surf.get_rect(midtop=(lx + lw // 2, grid_top + self.px(5))).inflate(self.px(6), self.px(2))
                pygame.draw.rect(sc, PANEL, box, border_radius=self.px(3))
                pygame.draw.rect(sc, hex_rgb(place.color), box, width=1, border_radius=self.px(3))
                sc.blit(surf, surf.get_rect(center=box.center))

            # Now line.
            if is_today:
                vis_start = dl.day.replace(hour=st.day_start_hour)
                frac = (now - vis_start).total_seconds() / (hours * 3600)
                if 0 <= frac <= 1:
                    ny = grid_top + int(grid_h * frac)
                    pygame.draw.line(sc, NOW, (x0, ny), (x1, ny), self.px(2))
                    pygame.draw.circle(sc, NOW, (x0 + 1, ny), self.px(4))

        # Footer: legend + status.
        pygame.draw.line(sc, LINE, (0, grid_bottom), (self.w, grid_bottom))
        x = self.px(10)
        fy = grid_bottom + foot_h // 2
        for c in snap.calendars:
            name = ellipsize(self.f.small, c.name, self.px(120))
            need = self.px(14) + self.f.small.size(name)[0] + self.px(12)
            if x + need > self.w - self.px(150):
                break
            pygame.draw.circle(sc, hex_rgb(c.color), (x + self.px(4), fy), self.px(4))
            self.blit(self.f.small, name, MUTED, (x + self.px(12), fy), "midleft")
            x += need
        status = st.name
        if updated_at:
            status += f" · {fmt_time(updated_at)}"
        r = self.blit(self.f.small, status, MUTED, (self.w - self.px(20), fy), "midright")
        pygame.draw.circle(sc, OK if connected else NOW, (self.w - self.px(10), fy), self.px(4))
        self.present()

    def _up_next(self, snap: Snapshot, now: datetime, top_h: int):
        timed = [e for e in snap.events if not e.all_day and not e.free]
        current = [e for e in timed if e.start <= now < e.end]
        upcoming = [e for e in timed if e.start > now]
        right = self.w - self.px(12)
        if current:
            e = current[0]
            line1 = f"Now: {e.title}"
            line2 = f"until {fmt_time(e.end)}" + (f" · {e.location}" if e.location else "")
            color = NOW
        elif upcoming:
            e = upcoming[0]
            mins = int((e.start - now).total_seconds() // 60)
            when = f"in {mins} min" if mins < 60 else (f"at {fmt_time(e.start)}" if e.start.date() == now.date()
                                                      else e.start.strftime("%a ") + fmt_time(e.start))
            line1 = f"Next: {e.title}"
            line2 = when + (f" · {e.location}" if e.location else "")
            color = OK if mins >= 15 else (250, 204, 21)
        else:
            line1, line2, color = "Nothing else scheduled", "", MUTED
        maxw = int(self.w * 0.45)
        self.blit(self.f.title, ellipsize(self.f.title, line1, maxw), color, (right, self.px(9)), "topright")
        if line2:
            self.blit(self.f.small, ellipsize(self.f.small, line2, maxw), MUTED, (right, self.px(25)), "topright")

    def _block(self, b: Block, col_x: int, col_w: int, grid_top: int, grid_h: int, now: datetime):
        sc = self.screen
        e = b.event
        x = col_x + int(col_w * b.x0) + 1
        w = int(col_w * (b.x1 - b.x0)) - 2
        y = grid_top + int(grid_h * b.y0) + 1
        h = max(int(grid_h * (b.y1 - b.y0)) - 2, self.px(12))
        r = pygame.Rect(x, y, w, h)
        rgb = hex_rgb(e.color)
        past = e.end <= now
        if e.completed or past:
            rgb = mix(BG, rgb, 0.4 if e.completed else 0.6)
        fg = text_on(rgb)

        if e.free:
            pygame.draw.rect(sc, mix(BG, rgb, 0.25), r, border_radius=self.px(3))
            pygame.draw.rect(sc, rgb, r, width=1, border_radius=self.px(3))
            fg = FG
        else:
            pygame.draw.rect(sc, rgb, r, border_radius=self.px(3))
            pygame.draw.rect(sc, mix(rgb, (0, 0, 0), 0.35), (r.x, r.y, self.px(3), r.h))
        # Dots in the top-right corner for the event's other calendars.
        dot_r = self.px(3)
        for k, cid in enumerate(e.also_calendar_ids):
            color = getattr(self, "_cal_colors", {}).get(cid)
            if color and w > self.px(30):
                cx = r.right - self.px(5) - k * (dot_r * 2 + self.px(2))
                pygame.draw.circle(sc, (255, 255, 255), (cx, r.y + self.px(5)), dot_r + 1)
                pygame.draw.circle(sc, hex_rgb(color), (cx, r.y + self.px(5)), dot_r)
        if b.clipped_top:
            pygame.draw.polygon(sc, fg, [(r.centerx - 3, r.y + 4), (r.centerx + 3, r.y + 4), (r.centerx, r.y + 1)])

        pad = self.px(4)
        inner = w - pad * 2
        if inner < self.px(10):
            return
        ty = y + self.px(1)
        title = ("✓ " if e.completed else "") + e.title
        lh_title = self.f.title.get_linesize()
        lh_body = self.f.body.get_linesize()
        time_str = f"{fmt_time(e.start)}–{fmt_time(e.end)}" if not b.clipped_top else f"→{fmt_time(e.end)}"

        if h < lh_title + lh_body:
            # One line: "Title 9:00a"
            t = ellipsize(self.f.title, title, inner)
            self.blit(self.f.title, t, fg, (x + pad, ty))
            return
        lines_avail = (h - self.px(2) - lh_body) // lh_title
        for ln in wrap(self.f.title, title, inner, max(1, min(2, lines_avail))):
            self.blit(self.f.title, ln, fg, (x + pad, ty))
            ty += lh_title
        details = [time_str + (" ⏵" if e.has_video else "")]
        if e.location:
            details.append(e.location)
        if e.notes:
            details.append("✎ " + e.notes)
        for d in details:
            if ty + lh_body > y + h:
                break
            self.blit(self.f.body, ellipsize(self.f.body, d, inner), fg, (x + pad, ty))
            ty += lh_body
