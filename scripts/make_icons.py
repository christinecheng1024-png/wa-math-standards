"""Draw the app icons (+ − × ÷ on blue) as PNG files in icons/. Pure Python, no packages needed.

Usage: python3 scripts/make_icons.py
"""
import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BG = (29, 78, 216)      # blue
FG = (255, 255, 255)
BAR_W = 0.035           # half-thickness of strokes
BAR_L = 0.11            # half-length of strokes


def bar(x, y, cx, cy, angle):
    dx, dy = x - cx, y - cy
    c, s = math.cos(angle), math.sin(angle)
    u, v = dx * c + dy * s, -dx * s + dy * c
    return abs(u) <= BAR_L and abs(v) <= BAR_W


def inside(x, y, scale):
    # map into the unscaled design space (symbols shrink toward the center)
    x = 0.5 + (x - 0.5) / scale
    y = 0.5 + (y - 0.5) / scale
    a, b = 0.31, 0.69
    if bar(x, y, a, a, 0) or bar(x, y, a, a, math.pi / 2):          # plus
        return True
    if bar(x, y, b, a, 0):                                           # minus
        return True
    if bar(x, y, a, b, math.pi / 4) or bar(x, y, a, b, -math.pi / 4):  # times
        return True
    if bar(x, y, b, b, 0):                                           # divide
        return True
    for dy in (-0.085, 0.085):
        if (x - b) ** 2 + (y - b - dy) ** 2 <= 0.034 ** 2:
            return True
    return False


def png(size, scale, path):
    ss = 4
    rows = bytearray()
    for py in range(size):
        rows.append(0)
        for px in range(size):
            hits = 0
            for sy in range(ss):
                for sx in range(ss):
                    if inside((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size, scale):
                        hits += 1
            t = hits / (ss * ss)
            rows.extend(round(BG[i] + (FG[i] - BG[i]) * t) for i in range(3))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    data = (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(bytes(rows), 9))
            + chunk(b"IEND", b""))
    path.write_bytes(data)


if __name__ == "__main__":
    out = ROOT / "icons"
    out.mkdir(exist_ok=True)
    png(192, 1.0, out / "icon-192.png")
    png(512, 1.0, out / "icon-512.png")
    png(180, 1.0, out / "apple-touch-icon.png")
    png(512, 0.78, out / "icon-maskable-512.png")   # keeps symbols inside Android's safe zone
    png(32, 1.0, out / "favicon-32.png")
    print("Icons written to", out)
