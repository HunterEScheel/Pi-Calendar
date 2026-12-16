"""Direct Linux framebuffer output (/dev/fb0).

The calendar is drawn into an off-screen pygame Surface and copied straight to
the framebuffer. No GPU / OpenGL is involved, which is what works reliably on a
Pi Zero (SDL's KMS/DRM path needs EGL and can silently show nothing there) and
costs nothing extra since the screen only redraws about once a minute.
"""
import fcntl
import logging
import mmap
import os
import struct
from pathlib import Path

import pygame

log = logging.getLogger("fbdev")

FBIOGET_VSCREENINFO = 0x4600
KDSETMODE = 0x4B3A
KD_TEXT = 0x00
KD_GRAPHICS = 0x01


def _sysfs(fb: str, name: str) -> str | None:
    try:
        return Path(f"/sys/class/graphics/{fb}/{name}").read_text().strip()
    except OSError:
        return None


class Framebuffer:
    def __init__(self, path: str = "/dev/fb0", geometry: tuple[int, int, int, int] | None = None,
                 tty: str | None = "/dev/tty1"):
        """geometry=(width, height, bits_per_pixel, stride) overrides detection (used by tests)."""
        self.path = path
        self.fd = os.open(path, os.O_RDWR)
        if geometry:
            self.width, self.height, self.bpp, self.stride = geometry
            vheight = self.height
        else:
            var = fcntl.ioctl(self.fd, FBIOGET_VSCREENINFO, bytes(160))
            # struct fb_var_screeninfo starts with: xres, yres, xres_virtual, yres_virtual, xoffset, yoffset, bits_per_pixel
            self.width, self.height, vwidth, vheight, _, _, self.bpp = struct.unpack_from("7I", var)
            name = os.path.basename(path)
            stride = _sysfs(name, "stride")
            self.stride = int(stride) if stride else vwidth * self.bpp // 8
        if self.bpp not in (16, 32):
            raise RuntimeError(f"unsupported framebuffer depth: {self.bpp} bpp")
        self.size = self.stride * max(vheight, self.height)
        self.mm = mmap.mmap(self.fd, self.size, mmap.MAP_SHARED, mmap.PROT_READ | mmap.PROT_WRITE)
        self.tty_fd: int | None = None
        if tty:
            self._graphics_mode(tty)
        log.info("framebuffer %s: %dx%d, %d bpp, stride %d", path, self.width, self.height, self.bpp, self.stride)

    def _graphics_mode(self, tty: str):
        """Stop the text console drawing over us (and hide its cursor)."""
        # The systemd service hands us tty1 as stdin (StandardInput=tty-force), which is
        # what lets an unprivileged process change its mode; fall back to opening it.
        candidates = [0] if os.isatty(0) else []
        for fd in candidates + [None]:
            try:
                fd = fd if fd is not None else os.open(tty, os.O_RDWR | os.O_NOCTTY)
                fcntl.ioctl(fd, KDSETMODE, KD_GRAPHICS)
                self.tty_fd = fd
                return
            except OSError as e:
                err = e
        log.warning("could not switch %s to graphics mode (%s); console text may show through", tty, err)

    def surface(self) -> pygame.Surface:
        return pygame.Surface((self.width, self.height))

    def _pixels(self, surf: pygame.Surface) -> tuple[bytes, int]:
        """(bytes, bytes-per-row) in the framebuffer's pixel format."""
        if self.bpp == 32:
            to_bytes = getattr(pygame.image, "tobytes", None) or pygame.image.tostring
            return to_bytes(surf, "BGRA"), self.width * 4  # XRGB8888, little-endian
        tmp = pygame.Surface((self.width, self.height), 0, 16)  # RGB565
        tmp.blit(surf, (0, 0))
        return bytes(tmp.get_buffer().raw), tmp.get_pitch()

    def show(self, surf: pygame.Surface):
        data, pitch = self._pixels(surf)
        row = self.width * self.bpp // 8
        if pitch == row == self.stride:
            self.mm.seek(0)
            self.mm.write(data[: row * self.height])
            return
        for y in range(self.height):
            self.mm.seek(y * self.stride)
            self.mm.write(data[y * pitch: y * pitch + row])

    def close(self):
        if self.tty_fd is not None:
            try:
                fcntl.ioctl(self.tty_fd, KDSETMODE, KD_TEXT)
            except OSError:
                pass
            if self.tty_fd != 0:
                os.close(self.tty_fd)
            self.tty_fd = None
        self.mm.close()
        os.close(self.fd)
