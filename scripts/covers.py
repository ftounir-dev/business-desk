#!/usr/bin/env python3
"""Business Desk: map covers for news cards that have no photo.
One image per country (assets/covers/<ISO>.webp) and per region (world, cemac, eu, gulf, mideast):
a dark map centred on the place, the country lit, its neighbours visible, the flag in the corner.
Usage: python3 scripts/covers.py [ISO ...]   (no argument: every country and region)
"""
import json, math, os, sys
import numpy as np, cv2
import cairocffi as cairo
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = lambda *p: os.path.join(ROOT, "assets", *p)
OUT = A("covers"); os.makedirs(OUT, exist_ok=True)
W, H = 960, 540                                            # 16:9, sharp on the Fold and laptop
WORLD = json.load(open(A("world.json")))
BY = {c["iso"]: c for c in WORLD if c.get("iso") and c["iso"] != "-99"}
REG = {"cemac": ["CM", "CF", "TD", "CG", "GQ", "GA"],
       "eu": ["DE", "FR", "IT", "ES", "PT", "BE", "NL", "LU", "AT", "IE", "FI", "SE", "DK", "PL", "CZ", "SK", "HU", "SI", "HR", "RO", "BG", "GR", "CY", "MT", "EE", "LV", "LT"],
       "gulf": ["SA", "AE", "QA", "KW", "BH", "OM"],
       "mideast": ["SA", "AE", "QA", "KW", "BH", "OM", "IR", "IQ", "JO", "LB", "SY", "IL", "YE"],
       "world": []}

def merc(lon, lat):
    lat = max(-80, min(84, lat)); return lon, math.degrees(math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)))
RINGS = []
for c in WORLD:
    for r in c["p"]:
        a = np.array([merc(x, y) for x, y in r], np.float64)
        RINGS.append((c.get("iso"), a, a[:, 0].min(), a[:, 0].max(), a[:, 1].min(), a[:, 1].max()))

def bbox(isos):
    xs, ys = [], []
    for iso in isos:
        c = BY.get(iso)
        if not c: continue
        def area(r):
            a = 0.0
            for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]): a += x1 * y2 - x2 * y1
            return abs(a) / 2 * math.cos(math.radians(sum(p[1] for p in r) / len(r)))
        rings = sorted(c["p"], key=area, reverse=True)
        big = area(rings[0])
        main = [r for r in rings[:4] if area(r) >= big * 0.3]   # far-off islands / Alaska don't widen the view
        for r in main:
            for x, y in r: mx, my = merc(x, y); xs.append(mx); ys.append(my)
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None

def render(isos, name):
    b = bbox(isos) if isos else None
    if b:
        x0, y0, x1, y1 = b; cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        span = min(max((x1 - x0) / 0.40, (y1 - y0) / 0.58 * (W / H), 7.0), 170.0)
        cx -= span * 0.14                                    # the country sits right of centre and high: the title goes bottom-left
        cy -= span * (H / W) * 0.03
    else:
        cx, cy, span = 12.0, merc(0, 14)[1], 330.0
    k = W / span
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, W, H); g = cairo.Context(surf)
    bg = cairo.RadialGradient(W * 0.62, H * 0.42, 40, W * 0.62, H * 0.42, W * 0.85)
    bg.add_color_stop_rgb(0, 0.075, 0.105, 0.16); bg.add_color_stop_rgb(1, 0.03, 0.04, 0.065)
    g.set_source(bg); g.paint()
    # graticule
    g.set_source_rgba(1, 1, 1, 0.035); g.set_line_width(1)
    step = 10 if span < 120 else 30
    for lon in range(-180, 181, step):
        x = W / 2 + (lon - cx) * k
        if -2 < x < W + 2: g.move_to(x, 0); g.line_to(x, H)
    for lat in range(-80, 85, step):
        y = H / 2 - (merc(0, lat)[1] - cy) * k
        if -2 < y < H + 2: g.move_to(0, y); g.line_to(W, y)
    g.stroke()
    lit = set(isos); halfw = W / (2 * k) + 2
    def path(a, sh):
        xs = W / 2 + (a[:, 0] + sh - cx) * k; ys = H / 2 - (a[:, 1] - cy) * k
        g.move_to(xs[0], ys[0])
        for x, y in zip(xs[1:], ys[1:]): g.line_to(x, y)
        g.close_path(); return ys
    todo = []
    for iso, a, x0, x1, y0, y1 in RINGS:
        for sh in (0.0, -360.0, 360.0):
            if x1 + sh < cx - halfw or x0 + sh > cx + halfw: continue
            if H / 2 - (y1 - cy) * k > H + 2 or H / 2 - (y0 - cy) * k < -2: continue
            todo.append((iso in lit, a, sh))
    for on, a, sh in todo:
        if on: continue
        path(a, sh); g.set_source_rgb(0.135, 0.165, 0.215); g.fill_preserve(); g.set_source_rgba(0.42, 0.48, 0.58, 0.55); g.set_line_width(0.8); g.stroke()
    surf.flush()
    base = np.frombuffer(surf.get_data(), np.uint8).reshape(H, W, 4)[:, :, :3].copy()
    if lit:
        # glow under the lit country
        gl = cairo.ImageSurface(cairo.FORMAT_ARGB32, W, H); g2 = cairo.Context(gl)
        g = g2
        for on, a, sh in todo:
            if on: path(a, sh); g.set_source_rgba(1, 0.42, 0.25, 1); g.fill()
        gl.flush()
        glow = np.frombuffer(gl.get_data(), np.uint8).reshape(H, W, 4)[:, :, :3]
        glow = cv2.GaussianBlur(cv2.resize(glow, (W // 4, H // 4)), (0, 0), 6); glow = cv2.resize(glow, (W, H))
        base = cv2.add(base, (glow * 0.55).astype(np.uint8))
        surf2 = cairo.ImageSurface.create_for_data(bytearray(np.dstack([base, np.full((H, W), 255, np.uint8)]).tobytes()), cairo.FORMAT_ARGB32, W, H)
        g = cairo.Context(surf2)
        for on, a, sh in todo:
            if not on: continue
            ys = path(a, sh)
            gr = cairo.LinearGradient(0, ys.min(), 0, ys.max()); gr.add_color_stop_rgb(0, 0.98, 0.45, 0.28); gr.add_color_stop_rgb(1, 0.80, 0.16, 0.14)
            g.set_source(gr); g.fill_preserve(); g.set_source_rgba(1, 0.78, 0.62, 0.95); g.set_line_width(1.4); g.stroke()
        surf2.flush()
        base = np.frombuffer(surf2.get_data(), np.uint8).reshape(H, W, 4)[:, :, :3].copy()
    im = Image.fromarray(base[:, :, ::-1])                   # cairo is BGRA
    # flag, top right
    if len(isos) == 1:
        p = A("flags", isos[0].lower() + ".png")
        if os.path.exists(p):
            fw = 78; fl = Image.open(p).convert("RGBA").resize((fw, int(fw * 0.75)), Image.LANCZOS)
            m = Image.new("L", fl.size, 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, fl.width - 1, fl.height - 1], radius=7, fill=255); fl.putalpha(m)
            sh_ = Image.new("RGBA", (fl.width + 24, fl.height + 24), (0, 0, 0, 0)); ImageDraw.Draw(sh_).rounded_rectangle([12, 14, fl.width + 12, fl.height + 14], radius=8, fill=(0, 0, 0, 120))
            sh_ = sh_.filter(ImageFilter.GaussianBlur(6))
            x, y = W - fw - 34, 30
            im.paste(sh_, (x - 12, y - 12), sh_); im.paste(fl, (x, y), fl)
    im.save(os.path.join(OUT, name + ".webp"), "WEBP", quality=72, method=6)

if __name__ == "__main__":
    want = [a.upper() for a in sys.argv[1:]]
    jobs = [(r, REG[r]) for r in REG if not want or r.upper() in want] + [(iso, [iso]) for iso in sorted(BY) if (not want or iso in want) and len(iso) == 2]
    for name, isos in jobs: render(isos, name)
    print("covers:", len(jobs))
