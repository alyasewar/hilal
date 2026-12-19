#!/usr/bin/env python3
"""Turn NASA's lunar maps into src/moon.js, the near side seen from Earth.

Source: CGI Moon Kit, NASA Scientific Visualization Studio (public domain)
https://svs.gsfc.nasa.gov/4720
  colour  lroc_color_16bit_srgb_4k.tif
  height  ldem_4_uint.tif (served as an 8-bit image)

usage: build-moon.py COLOUR HEIGHT src/moon.js      needs numpy and pillow

The output is one grey JPEG of three squares side by side: brightness, then how
far the ground leans right, then how far it leans down. dial.js lights it.
"""
import base64, io, sys
import numpy as np
from PIL import Image, ImageFilter

N = 560
LEAN = 5.0     # relief is drawn steeper than it is, or it would not show at this size

Image.MAX_IMAGE_PIXELS = None
colour = Image.open(sys.argv[1]).convert("L").filter(ImageFilter.GaussianBlur(1.1))
colour = np.asarray(colour, np.float32) / 255
height = Image.open(sys.argv[2]).convert("L").resize((2048, 1024), Image.BICUBIC)
height = np.asarray(height.filter(ImageFilter.GaussianBlur(1.6)), np.float32) / 255 * 20 / 1737.4

v, u = np.mgrid[0:N, 0:N] / (N - 1) * 2 - 1
rr = u * u + v * v
inside = rr < 0.9995
z = np.sqrt(np.clip(1 - rr, 0.0005, 1))
lat, lon = np.arcsin(np.clip(-v, -1, 1)), np.arctan2(u, z)

def look(img, lat, lon):
    h, w = img.shape
    x = (lon / (2 * np.pi) + 0.5) * w - 0.5
    y = np.clip((0.5 - lat / np.pi) * h - 0.5, 0, h - 1.001)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    g = lambda a, b: img[np.clip(a, 0, h - 1), b % w]
    return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + \
           (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy

d = np.pi / 1024
east = (look(height, lat, lon + d) - look(height, lat, lon - d)) / (2 * d * np.maximum(np.cos(lat), 0.15))
north = (look(height, lat + d, lon) - look(height, lat - d, lon)) / (2 * d)
# the directions "east" and "north" on the globe, as they lie on the picture
nx = -(east * np.cos(lon) - north * np.sin(lat) * np.sin(lon))
ny = north * np.cos(lat)          # picture y runs down

a = look(colour, lat, lon)
lo, hi = np.percentile(a[inside], [0.3, 99.7])
a = np.clip((a - lo) / (hi - lo), 0, 1)
pack = lambda s: np.clip(s * LEAN * 0.5 + 0.5, 0, 1)
panes = [np.where(rr < 1.02, p, 0.5) for p in (a, pack(nx), pack(ny))]
img = Image.fromarray((np.hstack(panes) * 255).round().astype(np.uint8))
out = io.BytesIO()
img.save(out, "JPEG", quality=84, optimize=True)
open(sys.argv[3], "w").write(
    "/* The Moon's near side: brightness and relief. Built by tools/build-moon.py from\n"
    "   NASA's CGI Moon Kit (public domain, svs.gsfc.nasa.gov/4720). */\n"
    'window.MOON_MAP = "data:image/jpeg;base64,%s";\n' % base64.b64encode(out.getvalue()).decode())
if len(sys.argv) > 4: img.save(sys.argv[4])
print(len(out.getvalue()) // 1024, "KB")
