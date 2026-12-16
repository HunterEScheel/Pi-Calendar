import os
import tempfile
import unittest

os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
import pygame  # noqa: E402

from picalendar.fbdev import Framebuffer  # noqa: E402


class FramebufferTest(unittest.TestCase):
    def setUp(self):
        pygame.display.init()

    def _fb(self, w, h, bpp, stride):
        f = tempfile.NamedTemporaryFile(delete=False)
        f.write(bytes(stride * h))
        f.close()
        self.addCleanup(os.unlink, f.name)
        fb = Framebuffer(f.name, geometry=(w, h, bpp, stride), tty=None)
        self.addCleanup(fb.close)
        return fb, f.name

    def test_32bpp_with_padded_stride(self):
        fb, path = self._fb(3, 2, 32, 16)  # 3 px * 4 bytes = 12, padded to 16
        s = fb.surface()
        s.fill((255, 0, 0))
        s.set_at((2, 1), (0, 0, 255))
        fb.show(s)
        fb.mm.flush()
        data = open(path, "rb").read()
        self.assertEqual(data[0:4], bytes([0, 0, 255, 255]))       # red as B,G,R,A
        self.assertEqual(data[16 + 8:16 + 12], bytes([255, 0, 0, 255]))  # blue at (2,1)
        self.assertEqual(data[12:16], bytes(4))  # padding untouched

    def test_16bpp_rgb565(self):
        fb, path = self._fb(2, 1, 16, 4)
        s = fb.surface()
        s.fill((255, 0, 0))
        fb.show(s)
        fb.mm.flush()
        data = open(path, "rb").read()
        self.assertEqual(int.from_bytes(data[0:2], "little"), 0xF800)  # pure red in RGB565


if __name__ == "__main__":
    unittest.main()
