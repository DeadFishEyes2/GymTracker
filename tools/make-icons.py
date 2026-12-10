"""Draws the app icons (an amber dumbbell on near-black) as PNGs, standard library only.

    python tools/make-icons.py
"""
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(__file__), '..', 'frontend', 'public', 'icons')
BG = (16, 17, 20)    # --bg #101114
FG = (242, 166, 90)  # --accent amber #f2a65a


def png(path, size, pixels):
    raw = b''.join(b'\x00' + bytes(c for px in pixels[y * size:(y + 1) * size] for c in px) for y in range(size))

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)

    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 9)))
        f.write(chunk(b'IEND', b''))


def dumbbell(size, scale):
    """Rounded rectangles in a 100-unit design space, scaled into the icon (scale < 1 leaves a safe margin)."""
    # (x0, y0, x1, y1, radius) in design units
    shapes = [
        (14, 47, 86, 53, 2),    # bar
        (18, 30, 26, 70, 3),    # outer plate L
        (27, 24, 37, 76, 3),    # inner plate L
        (63, 24, 73, 76, 3),    # inner plate R
        (74, 30, 82, 70, 3),    # outer plate R
    ]
    k = size / 100 * scale
    off = size * (1 - scale) / 2
    ss = 4  # supersampling for smooth edges
    pixels = []
    for y in range(size):
        for x in range(size):
            hits = 0
            for sy in range(ss):
                for sx in range(ss):
                    u = (x + (sx + 0.5) / ss - off) / k
                    v = (y + (sy + 0.5) / ss - off) / k
                    for x0, y0, x1, y1, r in shapes:
                        if x0 <= u <= x1 and y0 <= v <= y1:
                            cx = min(max(u, x0 + r), x1 - r)
                            cy = min(max(v, y0 + r), y1 - r)
                            if (u - cx) ** 2 + (v - cy) ** 2 <= r * r:
                                hits += 1
                                break
            a = hits / (ss * ss)
            pixels.append(tuple(round(BG[i] * (1 - a) + FG[i] * a) for i in range(3)))
    return pixels


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, size, scale in [
        ('icon-192.png', 192, 0.92),
        ('icon-512.png', 512, 0.92),
        ('apple-touch-icon.png', 180, 0.85),
        ('maskable-512.png', 512, 0.70),  # content inside the 80% safe zone
    ]:
        png(os.path.join(OUT, name), size, dumbbell(size, scale))
        print('wrote', name)


if __name__ == '__main__':
    main()
