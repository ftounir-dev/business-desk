#!/usr/bin/env python3
"""Business Desk — vertical 9:16 news video in a map-desk style: every story sits on a dark map with its
country lit in red, a pin with the flag and the place, a short headline with one red-highlighted phrase,
a photo card with a mono caption, the key figure in large type, and a source card that shows the sentence
being spoken. Dark music bed generated here.
Usage: python3 render_fort.py plan.json out_video.mp4 out_music.wav
"""
import json, math, os, re, subprocess, sys, wave
import numpy as np, cv2
import cairocffi as cairo
from PIL import Image, ImageDraw, ImageFont, ImageOps

plan = json.load(open(sys.argv[1])); OUT, MUSIC = sys.argv[2], sys.argv[3]
W, H, FPS = 720, 1280, 30
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
A = lambda *p: os.path.join(ROOT, "assets", *p)
BG, LAND, BORDER, RED, RED_D, WHITE, GREY, MONO_G = (17, 17, 18), (38, 38, 40), (64, 64, 68), (226, 35, 42), (122, 14, 18), (255, 255, 255), (150, 150, 155), (170, 170, 176)
X0 = 84                                    # left text edge (as in the reference)

# ---- type ------------------------------------------------------------------------------------------
_fc = {}
def F(size, w="Bold", mono=False):
    k = (int(size), w, mono)
    if k not in _fc:
        try:
            f = ImageFont.truetype(A("fonts", "JetBrainsMono.ttf" if mono else "Inter.ttf"), k[0])
            f.set_variation_by_axes([{"Thin": 100, "Light": 300, "Regular": 400, "Medium": 500, "SemiBold": 600, "Bold": 700, "ExtraBold": 800}.get(w, 700)] if mono
                                    else [min(32, max(14, k[0])), {"Regular": 400, "Medium": 500, "SemiBold": 600, "Bold": 700, "ExtraBold": 800, "Black": 900}.get(w, 700)])
        except Exception:
            f = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf" % ("Mono-Bold" if mono else "-Bold"), k[0])
        _fc[k] = f
    return _fc[k]
def wrap(text, font, width, track=0):
    lines, line = [], ""
    for w in str(text).split():
        t = (line + " " + w).strip()
        if tw(t, font, track) <= width: line = t
        else:
            if line: lines.append(line)
            line = w
    if line: lines.append(line)
    return lines
def tw(s, font, track=0): return font.getlength(s) + track * max(0, len(s) - 1)
def mono(d, xy, s, size, fill, w="Bold", track=None, anchor="l"):
    """letter-spaced capitals in the mono face"""
    f = F(size, w, True); track = size * 0.14 if track is None else track; s = str(s).upper()
    x, y = xy
    if anchor == "r": x -= tw(s, f, track)
    for ch in s:
        d.text((x, y), ch, font=f, fill=fill); x += f.getlength(ch) + track
    return x
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ease(x): x = clamp(x); return 1 - (1 - x) ** 3

# ---- map ---------------------------------------------------------------------------------------------
WORLD = json.load(open(A("world.json")))
ALIAS = {"congo": "CG", "republic of congo": "CG", "congo-brazzaville": "CG", "brazzaville": "CG", "pointe-noire": "CG", "drc": "CD", "dr congo": "CD", "kinshasa": "CD",
         "democratic republic of congo": "CD", "usa": "US", "us": "US", "united states": "US", "america": "US", "washington": "US", "new york": "US", "uk": "GB", "britain": "GB",
         "london": "GB", "england": "GB", "beirut": "LB", "paris": "FR", "beijing": "CN", "shanghai": "CN", "hong kong": "HK", "tokyo": "JP", "moscow": "RU", "kyiv": "UA",
         "yaounde": "CM", "yaoundé": "CM", "douala": "CM", "libreville": "GA", "malabo": "GQ", "bangui": "CF", "n'djamena": "TD", "ndjamena": "TD", "lagos": "NG", "abuja": "NG",
         "frankfurt": "DE", "berlin": "DE", "brussels": "BE", "dubai": "AE", "riyadh": "SA", "uae": "AE", "south korea": "KR", "korea": "KR", "kuala lumpur": "MY", "jakarta": "ID",
         "ivory coast": "CI", "côte d'ivoire": "CI", "cote d'ivoire": "CI", "abidjan": "CI", "johannesburg": "ZA", "nairobi": "KE", "cairo": "EG", "mumbai": "IN", "new delhi": "IN"}
GROUPS = {"cemac": ["CM", "CF", "TD", "CG", "GQ", "GA"], "eu": ["DE", "FR", "IT", "ES", "PT", "BE", "NL", "LU", "AT", "IE", "FI", "SE", "DK", "PL", "CZ", "SK", "HU", "SI", "HR", "RO", "BG", "GR", "CY", "MT", "EE", "LV", "LT"],
          "europe": None, "eurozone": None, "gulf": ["SA", "AE", "QA", "KW", "BH", "OM"], "middle east": ["SA", "AE", "QA", "KW", "BH", "OM", "IR", "IQ", "JO", "LB", "SY", "IL"]}
GROUPS["europe"] = GROUPS["eurozone"] = GROUPS["eu"]
BY_ISO = {c["iso"]: c for c in WORLD if c.get("iso") and c["iso"] != "-99"}
NAMES = {}
for c in WORLD:
    for k in (c.get("n"), c.get("l"), c.get("a")):
        if k: NAMES[k.lower()] = c["iso"]
CAT_ISO = {"congo": ["CG"], "lebanon": ["LB"], "cemac": GROUPS["cemac"], "markets": ["CG"]}

def place(s):
    """(list of ISO codes to light, label country, city) from the story's place tag"""
    loc = str(s.get("location") or "").strip()
    parts = [p.strip() for p in re.split(r"[,/·|]", loc) if p.strip()]
    for p in reversed(parts):
        k = p.lower().replace(" region", "").strip()
        if k in GROUPS: return GROUPS[k], p.upper(), (parts[0] if len(parts) > 1 else "")
        iso = ALIAS.get(k) or NAMES.get(k)
        if iso and iso in BY_ISO:
            name = "CONGO" if iso == "CG" else BY_ISO[iso]["n"].upper()
            city = parts[0] if len(parts) > 1 else ""
            return [iso], name, city
    for p in parts:
        iso = ALIAS.get(p.lower())
        if iso in BY_ISO: return [iso], ("CONGO" if iso == "CG" else BY_ISO[iso]["n"].upper()), p
    cat = str(s.get("cat") or "")
    if cat in CAT_ISO: return CAT_ISO[cat], {"congo": "CONGO", "lebanon": "LEBANON", "cemac": "CEMAC", "markets": "CONGO"}[cat], parts[0] if parts else ""
    return [], (parts[0].upper() if parts else "WORLD"), ""

def merc(lon, lat):
    lat = max(-80, min(84, lat)); return lon, math.degrees(math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)))
def bbox(isos):
    xs, ys = [], []
    for iso in isos:
        c = BY_ISO.get(iso)
        if not c: continue
        # the largest ring only, so far-off islands (or overseas land) do not widen the view
        rings = sorted(c["p"], key=len, reverse=True)
        for r in rings[:max(1, min(3, len(rings)))]:
            for x, y in r: mx, my = merc(x, y); xs.append(mx); ys.append(my)
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None

MAPS = {}
# Mercator coordinates of every ring, computed once (fast redraws while the camera flies between countries)
RINGS = []
for _c in WORLD:
    for _r in _c["p"]:
        _a = np.array([merc(x, y) for x, y in _r], np.float64)
        RINGS.append((_c.get("iso"), _a, _a[:, 0].min(), _a[:, 0].max(), _a[:, 1].min(), _a[:, 1].max()))
FLY = 1.1                                   # seconds the camera takes to travel to the next story's country

def shade_rows(n, off=0):
    """darkening by screen height: the top (text) and the very bottom"""
    yy = (np.arange(n)[:, None] - off) / H
    return np.clip(0.42 + 0.58 * np.clip((yy - 0.16) / 0.34, 0, 1), 0, 1) * np.clip(1 - np.clip((yy - 0.93) / 0.07, 0, 1) * 0.5, 0, 1)

def draw_map(DW, DH, ox, oy, cx, cy, k, lit, off=0):
    """dark map; Mercator point (mx, my) lands at (ox + (mx-cx)*k, oy - (my-cy)*k); lit countries in red"""
    surf = cairo.ImageSurface(cairo.FORMAT_RGB24, DW, DH); g = cairo.Context(surf)
    g.set_source_rgb(*(v / 255 for v in BG)); g.paint()
    lit = set(lit); halfw = DW / (2 * k) + 2
    groups = {}
    for iso, a, x0, x1, y0, y1 in RINGS:
        for sh in (0.0, -360.0, 360.0):                       # copies either side of the date line
            if x1 + sh < cx - halfw or x0 + sh > cx + halfw: continue
            if oy - (y1 - cy) * k > DH + 2 or oy - (y0 - cy) * k < -2: continue
            groups.setdefault(iso in lit, []).append((iso, a, sh))
    for on in (False, True):
        for iso, a, sh in groups.get(on, []):
            xs = ox + (a[:, 0] + sh - cx) * k; ys = oy - (a[:, 1] - cy) * k
            g.move_to(xs[0], ys[0])
            for x, y in zip(xs[1:], ys[1:]): g.line_to(x, y)
            g.close_path()
            if on:
                gr = cairo.LinearGradient(0, ys.min(), 0, ys.max()); gr.add_color_stop_rgb(0, 0.84, 0.13, 0.16); gr.add_color_stop_rgb(1, 0.52, 0.06, 0.08)
                g.set_source(gr); g.fill_preserve(); g.set_source_rgba(1, 0.36, 0.38, 0.9); g.set_line_width(1.6)
            else:
                g.set_source_rgb(*(v / 255 for v in LAND)); g.fill_preserve(); g.set_source_rgb(*(v / 255 for v in BORDER)); g.set_line_width(0.9)
            g.stroke()
    surf.flush()
    arr = np.frombuffer(surf.get_data(), np.uint8).reshape(DH, surf.get_stride() // 4, 4)[:, :DW, :3][:, :, ::-1]
    sh_ = shade_rows(DH, off)
    return (arr * sh_[:, :, None] + np.array(BG) * (1 - sh_[:, :, None])).astype(np.uint8)

def camera(isos, view="country", center_y=0.70):
    """(cx, cy, k, oy on screen, pin in Mercator or None) for a country or the world"""
    S = 1.1; BW, BH = int(W * S), int(H * S)
    b = bbox(isos) if isos else None
    if view == "world" or not b:
        cx, cy, span, px = 15.0, merc(0, 8)[1], 260.0, None
    else:
        x0, y0, x1, y1 = b; cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        span = min(max((x1 - x0) / 0.42, (y1 - y0) / 0.30 * (W / H), 22.0), 150.0)
        px = merc(*BY_ISO[isos[0]]["c"]) if len(isos) == 1 and BY_ISO[isos[0]].get("c") else (cx, cy)
    k = BW / span
    return {"cx": cx, "cy": cy, "k": k, "oy": BH * center_y - (BH - H) / 2, "pin": px, "lit": list(isos)}

def base_map(isos, view="country", center_y=0.70):
    """map at 1.1x (for the slow push-in); returns (rgb array, pin xy in base pixels, camera)"""
    key = (tuple(isos), view, center_y)
    if key in MAPS: return MAPS[key]
    S = 1.1; BW, BH = int(W * S), int(H * S)
    cam = camera(isos, view, center_y)
    off = (BH - H) / 2
    arr = draw_map(BW, BH, BW / 2, cam["oy"] + off, cam["cx"], cam["cy"], cam["k"], isos, off)
    pin = None
    if cam["pin"]:
        px = cam["pin"]; pin = (BW / 2 + ((px[0] - cam["cx"] + 540) % 360 - 180) * cam["k"], cam["oy"] + off - (px[1] - cam["cy"]) * cam["k"])
    MAPS[key] = (arr, pin, cam)
    return MAPS[key]

def fly_frame(c0, c1, e):
    """the camera between two countries: pans, pulling back in the middle of a long trip"""
    dx = (c1["cx"] - c0["cx"] + 540) % 360 - 180
    cx = c0["cx"] + dx * e; cy = c0["cy"] + (c1["cy"] - c0["cy"]) * e
    dist = math.hypot(dx, c1["cy"] - c0["cy"])
    k = math.exp(math.log(c0["k"]) + (math.log(c1["k"]) - math.log(c0["k"])) * e)
    k /= 1 + min(2.5, dist / 40) * math.sin(math.pi * e)
    oy = c0["oy"] + (c1["oy"] - c0["oy"]) * e
    return draw_map(W, H, W / 2, oy, cx, cy, k, c1["lit"] if e > 0.5 else c0["lit"])

def globe(isos, lon0=15.0, lat0=5.0, R=230):
    """small dark globe (orthographic), for the opening and the sign-off; RGBA image"""
    S = 2 * R + 8; surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S); g = cairo.Context(surf)
    l0, p0 = math.radians(lon0), math.radians(lat0)
    def P(lon, lat):
        l, p = math.radians(lon), math.radians(lat)
        c = math.sin(p0) * math.sin(p) + math.cos(p0) * math.cos(p) * math.cos(l - l0)
        return S / 2 + R * math.cos(p) * math.sin(l - l0), S / 2 - R * (math.cos(p0) * math.sin(p) - math.sin(p0) * math.cos(p) * math.cos(l - l0)), c
    g.arc(S / 2, S / 2, R, 0, 2 * math.pi); g.set_source_rgb(0.07, 0.07, 0.075); g.fill_preserve(); g.set_source_rgba(1, 1, 1, 0.22); g.set_line_width(1.2); g.stroke()
    for lat in range(-60, 61, 30):
        first = True
        for lon in range(-180, 181, 4):
            x, y, c = P(lon, lat)
            if c < 0: first = True; continue
            (g.move_to if first else g.line_to)(x, y); first = False
    for lon in range(-180, 180, 30):
        first = True
        for lat in range(-88, 89, 4):
            x, y, c = P(lon, lat)
            if c < 0: first = True; continue
            (g.move_to if first else g.line_to)(x, y); first = False
    g.set_source_rgba(1, 1, 1, 0.07); g.set_line_width(0.8); g.stroke()
    lit = set(isos)
    for c0 in WORLD:
        on = c0.get("iso") in lit
        for r in c0["p"]:
            pts = [P(x, y) for x, y in r]
            if sum(1 for p in pts if p[2] > 0) < len(pts) * 0.6: continue
            g.move_to(pts[0][0], pts[0][1])
            for p in pts[1:]: g.line_to(p[0], p[1])
            g.close_path()
        if on: g.set_source_rgb(0.84, 0.13, 0.16); g.fill_preserve(); g.set_source_rgba(1, 0.4, 0.4, 1); g.set_line_width(1.2)
        else: g.set_source_rgb(0.2, 0.2, 0.21); g.fill_preserve(); g.set_source_rgba(1, 1, 1, 0.14); g.set_line_width(0.6)
        g.stroke()
    surf.flush()
    a = np.frombuffer(surf.get_data(), np.uint8).reshape(S, surf.get_stride() // 4, 4)[:, :S].copy()
    a = a[:, :, [2, 1, 0, 3]]
    return Image.fromarray(a, "RGBA"), P

# ---- pieces (RGBA images placed with an entrance) ------------------------------------------------------
def rgba(w, h): im = Image.new("RGBA", (int(w), int(h)), (0, 0, 0, 0)); return im, ImageDraw.Draw(im)
def logo(d, x, y, size=26):
    """red peak mark + Business Desk"""
    s = size
    d.line([(x, y + s * 0.78), (x + s * 0.42, y + s * 0.18), (x + s * 0.84, y + s * 0.78)], fill=RED, width=max(3, int(s * 0.2)), joint="curve")
    d.text((x + s * 1.08, y + s * 0.47), "Business Desk", font=F(s, "Bold"), fill=WHITE, anchor="lm")
def header(kicker, idx, n):
    im, d = rgba(W, 60)
    logo(d, X0, 14, 25)
    x1, x2 = X0 + 238, W - 84 - tw(str(kicker).upper(), F(15, "Bold", True), 15 * 0.14) - 22
    k = max(1, n); step = (x2 - x1) / k
    for j in range(k):
        a, b = x1 + j * step + 2, x1 + (j + 1) * step - 6
        if b - a < 4: continue
        d.line([(a, 27), (b, 27)], fill=RED if j <= idx else (70, 70, 74), width=4)
    mono(d, (W - 84, 18), kicker, 15, WHITE, anchor="r")
    return im
def headline(lead, hi, size=44, mid=""):
    """'Lead: highlighted phrase.' — white bold, the phrase on red; wraps word by word, each line its own red box"""
    f = F(size, "Bold"); maxw = W - X0 - 70; pad = 9; lh = int(size * 1.22)
    words = [(w, False) for w in (str(lead) + " " + str(mid)).split()] + [(w, True) for w in str(hi).split()]
    lines, cur, curw = [], [], 0
    for w, h in words:
        ww = f.getlength(w + " ")
        if cur and curw + ww > maxw: lines.append(cur); cur, curw = [], 0
        cur.append((w, h)); curw += ww
    if cur: lines.append(cur)
    lines = lines[:3]
    im, d = rgba(W, lh * len(lines) + 14)
    for j, ln in enumerate(lines):
        x, y = X0, 4 + j * lh
        k = 0
        while k < len(ln):
            w, h = ln[k]
            if h:   # run of highlighted words on this line
                run = []
                while k < len(ln) and ln[k][1]: run.append(ln[k][0]); k += 1
                t = " ".join(run); tl = f.getlength(t)
                d.rounded_rectangle([x - pad + 2, y + size * 0.06, x + tl + pad - 2, y + size * 1.2], radius=6, fill=RED)
                d.text((x, y), t, font=f, fill=WHITE); x += tl + f.getlength(" ")
            else:
                d.text((x, y), w, font=f, fill=WHITE); x += f.getlength(w + " "); k += 1
    return im
def cover(im, w, h):
    s = max(w / im.width, h / im.height)
    im = im.resize((max(w, int(im.width * s + 1)), max(h, int(im.height * s + 1))), Image.LANCZOS)
    l, t = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((l, t, l + w, t + h))
def photo_card(path, caption, w=400, h=226):
    try: ph = cover(Image.open(path).convert("RGB"), w - 8, h - 8)
    except Exception: return None
    im, d = rgba(w, h + 34)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=6, fill=(12, 12, 13), outline=(80, 80, 84), width=1)
    im.paste(ph, (4, 4))
    d.rectangle([4, h - 3, w - 5, h + 26], fill=(10, 10, 11))
    cap = str(caption).upper()
    while tw(cap, F(12, "Bold", True), 1.6) > w - 20 and len(cap) > 8: cap = cap[:-2]
    mono(d, (10, h + 3), cap, 12, MONO_G, track=1.6)
    return im
NUMRE = re.compile(r"(\d[\d,.]*\s?(?:%|percent|billion|million|bn|m\b|tonnes?|barrels?)?|\$\s?\d[\d,.]*)", re.I)
def rich_lines(text, f, maxw):
    """wrapped lines; numbers (and their units) marked for a red highlight"""
    out = []
    for ln in wrap(text, f, maxw):
        parts, last = [], 0
        for m in NUMRE.finditer(ln):
            if m.start() > last: parts.append((ln[last:m.start()], False))
            parts.append((m.group(0), True)); last = m.end()
        if last < len(ln): parts.append((ln[last:], False))
        out.append(parts)
    return out
def source_card(outlet, date, text, tag, detail, w=520):
    f = F(24, "SemiBold"); lines = rich_lines(text, f, w - 36)[:6]
    h = 50 + len(lines) * 33 + 48
    im, d = rgba(w, h)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=6, fill=(13, 13, 14, 238), outline=(62, 62, 66), width=1)
    mono(d, (18, 16), outlet[:30], 13, WHITE)
    if date: mono(d, (w - 18, 16), date, 12, MONO_G, anchor="r")
    y = 50
    for parts in lines:
        x = 18
        for t, hl in parts:
            tl = f.getlength(t)
            if hl:
                d.rounded_rectangle([x - 3, y + 2, x + tl + 3, y + 31], radius=3, fill=RED)
            d.text((x, y), t, font=f, fill=WHITE); x += tl
        y += 33
    y += 12
    if tag:
        tf = F(11, "Bold", True); tl = tw(tag.upper(), tf, 1.5)
        d.rounded_rectangle([18, y, 18 + tl + 14, y + 20], radius=3, outline=(200, 200, 205), width=1)
        mono(d, (25, y + 3), tag, 11, WHITE, track=1.5)
        if detail:
            det = str(detail).upper()
            while tw(det, tf, 1.5) > w - tl - 70 and len(det) > 6: det = det[:-2]
            mono(d, (18 + tl + 26, y + 3), det, 11, MONO_G, track=1.5)
    return im
FLAGS = {}
def flag(iso, w=58):
    k = (iso, w)
    if k not in FLAGS:
        FLAGS[k] = None
        p = A("flags", str(iso).lower() + ".png")
        if iso and os.path.exists(p):
            fl = Image.open(p).convert("RGBA").resize((w, int(w * 0.75)), Image.LANCZOS)
            m = Image.new("L", fl.size, 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, fl.width - 1, fl.height - 1], radius=4, fill=255)
            fl.putalpha(m); FLAGS[k] = fl
    return FLAGS[k]
def big_figure(text, sub, iso):
    t = str(text).strip(); size = 104
    while F(size, "ExtraBold").getlength(t) > W - X0 - 60 and size > 44: size -= 4
    f = F(size, "ExtraBold"); h = int(size * 1.08) + 46
    im, d = rgba(W, h)
    d.text((X0 - 4, 0), t, font=f, fill=WHITE)
    x = X0
    fl = flag(iso, 22)
    if fl: im.alpha_composite(fl, (x, int(size * 1.08) + 8)); x += 30
    sub = str(sub).upper()
    while tw(sub, F(14, "Bold", True), 2) > W - x - 60 and len(sub) > 6: sub = sub[:-2]
    mono(d, (x, int(size * 1.08) + 8), sub, 14, MONO_G, track=2)
    return im
def pin_label(country, city_date, iso):
    f1 = F(17, "Bold", True); w = int(max(tw(country.upper(), f1, 2.4), tw(city_date.upper(), F(11, "Bold", True), 1.6)) + 28)
    im, d = rgba(w, 50)
    d.rounded_rectangle([0, 0, w - 1, 49], radius=4, fill=(10, 10, 11, 240), outline=(78, 78, 82), width=1)
    mono(d, (12, 8), country, 17, WHITE, track=2.4)
    mono(d, (12, 31), city_date, 11, MONO_G, track=1.6)
    return im
def rows_card(title, rows, w=W - 2 * X0 + 20):
    """markets / oils / events: a dark card of rows (label, value, change)"""
    rh = 52; h = 50 + rh * len(rows) + 10
    im, d = rgba(w, h)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=6, fill=(13, 13, 14, 238), outline=(62, 62, 66), width=1)
    mono(d, (18, 17), title, 13, WHITE)
    for j, (lab, val, chg, hl) in enumerate(rows):
        y = 50 + j * rh
        if j: d.line([(18, y - 6), (w - 18, y - 6)], fill=(40, 40, 44), width=1)
        mono(d, (18, y + 9), lab, 14, MONO_G, track=1.8)
        vf = F(25, "Bold")
        if chg:
            cf = F(20, "Bold"); cl = cf.getlength(chg)
            if hl: d.rounded_rectangle([w - 18 - cl - 8, y + 3, w - 18 + 2, y + 33], radius=4, fill=RED)
            d.text((w - 18 - cl - 3, y + 6), chg, font=cf, fill=WHITE)
            d.text((w - 18 - cl - 26, y + 3), val, font=vf, fill=WHITE, anchor="ra")
        else:
            d.text((w - 18, y + 3), val, font=vf, fill=WHITE, anchor="ra")
    return im
def spark_card(series, label, last, w=W - 2 * X0 + 20, h=150):
    im, d = rgba(w, h)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=6, fill=(13, 13, 14, 238), outline=(62, 62, 66), width=1)
    mono(d, (18, 16), label, 12, MONO_G)
    s = [float(v) for v in series if v is not None]
    if len(s) >= 2:
        lo, hi = min(s), max(s); rng = (hi - lo) or 1
        pts = [(18 + i * (w - 36 - 70) / (len(s) - 1), h - 22 - (v - lo) / rng * (h - 66)) for i, v in enumerate(s)]
        d.line(pts, fill=RED, width=3, joint="curve")
        d.ellipse([pts[-1][0] - 5, pts[-1][1] - 5, pts[-1][0] + 5, pts[-1][1] + 5], fill=WHITE)
        d.text((pts[-1][0] + 12, pts[-1][1]), str(last), font=F(18, "Bold"), fill=WHITE, anchor="lm")
    return im

# ---- timing ----------------------------------------------------------------------------------------------
segs = plan["segments"]
starts, t = [], 0.0
for s in segs: starts.append(t); t += float(s["dur"])
TOTAL = t
STORY_N = sum(1 for s in segs if s["kind"] == "story")
DAY = plan.get("day_short", "")
MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
m = re.search(r"(\d{1,2})\s+(\w{3})", DAY); DATE_TAG = (m.group(2).upper() + " " + m.group(1)) if m else ""
def spoken_groups(s):
    """[(start, end, text)]: the subtitle lines joined into whole sentences (up to ~170 characters) for the cards"""
    ws, gs = s.get("words") or [], s.get("groups") or []
    raw = []
    for a, b in gs:
        if a >= len(ws): continue
        b = min(b, len(ws) - 1)
        raw.append([float(ws[a]["t"]), float(ws[b]["t"]) + float(ws[b].get("d", 0.3)), " ".join(w["w"] for w in ws[a:b + 1])])
    out = []
    for g in raw:
        if out and not re.search(r"[.!?…]['\"]?$", out[-1][2]) and len(out[-1][2]) + len(g[2]) < 160:
            out[-1][1] = g[1]; out[-1][2] += " " + g[2]
        else: out.append(g)
    # a long sentence shown in two parts: the break is marked with '…' so no card starts or ends mid-air
    for j in range(len(out)):
        if j and not re.search(r"[.!?…]['\"]?$", out[j - 1][2].rstrip("…")): out[j][2] = "…" + out[j][2]
        if j + 1 < len(out) and not re.search(r"[.!?…]['\"]?$", out[j][2]): out[j][2] += "…"
    return [tuple(x) for x in out]
def fmt(f, v):
    try:
        if ",.0f" in f: return f"{v:,.0f}"
        dp = int((re.search(r"\.(\d)f", f) or [0, "1"])[1]); return f"{v:.{dp}f}"
    except Exception: return str(v)
def pct(c): return "" if c is None else ("▲ +" if c >= 0 else "▼ ") + f"{abs(c):.1f}%".replace("▼ ", "")
def chg_txt(c): return "" if c is None else (f"+{c:.1f}%" if c >= 0 else f"−{abs(c):.1f}%")

STOP = set("the a an of to in on for and or with by at from as is are was were be its it this that will has have after over into new says said".split())
def lead_hi(s, iso_name):
    """(lead, white middle, red phrase): the AI's tag and punch phrase if given, else 'Country:' + headline with
    its last few words (or the part with the number) in red"""
    if s.get("tag") and s.get("hi"): return s["tag"].rstrip(":") + ":", "", s["hi"].rstrip(".") + "."
    title = re.sub(r"\s+", " ", str(s.get("title") or "")).strip().rstrip(".")
    lead = iso_name.title() if iso_name and iso_name not in ("WORLD", "GLOBAL") else str(s.get("kicker") or "").title()
    if lead.lower() in ("cemac",): lead = "CEMAC"
    if lead.lower() == "world" or not lead: lead = "World"
    low = title.lower()
    for w in (lead.lower(), "congo's", "congo", "republic of congo"):
        if low.startswith(w + " ") and len(title.split()) > 4: title = title[len(w) + 1:]; break
    ws = title.split()
    if ws: ws[0] = ws[0][0].upper() + ws[0][1:]
    num = next((i for i, w in enumerate(ws) if re.search(r"\d", w)), None)
    if num is not None and len(ws) > 3:
        a = max(0, num - 1) if num > 0 and re.match(r"^(\$|€|£|up|down|by|to|at)$", ws[num - 1], re.I) else num
        b = min(len(ws), num + 3)
        while b > num + 1 and ws[b - 1].lower() in STOP: b -= 1
        return lead + ":", " ".join(ws[:a]), " ".join(ws[a:b]) + ("." if b == len(ws) else "")
    k = min(3, max(1, len(ws) // 2))
    return lead + ":", " ".join(ws[:-k]), " ".join(ws[-k:]) + "."

def desk_place(s):
    """(countries to light, label, city) for the markets / oils / agenda pages"""
    k = s["kind"]
    if k == "markets":
        tl = s.get("tiles") or []
        big = max(tl, key=lambda x: abs(x.get("chg") or 0)) if tl else None
        lab = (big or {}).get("label", "").lower()
        if "brent" in lab: return ["SA"], "SAUDI ARABIA", "OIL"
        if "wti" in lab or "crude" in lab: return ["US"], "UNITED STATES", "OIL"
        if "gold" in lab or "silver" in lab: return [], "WORLD", ""
        return ["US"], "UNITED STATES", "DOLLAR"
    if k == "oils":
        ol = s.get("oils") or []
        big = max(ol, key=lambda x: abs(x.get("chg") or 0)) if ol else {}
        i = big.get("id", "")
        if i == "palmoil": return ["MY", "ID"], "MALAYSIA · INDONESIA", "PALM OIL"
        if i == "sunoil": return ["UA"], "UKRAINE", "SUNFLOWER OIL"
        if i == "soyoil": return ["AR"], "ARGENTINA", "SOYBEAN OIL"
        return [], "WORLD", ""
    if k == "events":
        t0 = " ".join(x.get("text", "") for x in (s.get("events") or [])[:1]).lower()
        if re.search(r"beac|cemac|cobac", t0): return GROUPS["cemac"], "CEMAC", "YAOUNDÉ"
        if re.search(r"\bfed\b|federal reserve|united states|\bus\b", t0): return ["US"], "UNITED STATES", ""
        if re.search(r"\becb\b|euro", t0): return GROUPS["eu"], "EUROZONE", "FRANKFURT"
        if re.search(r"opec", t0): return ["SA"], "SAUDI ARABIA", "OPEC+"
        if re.search(r"lebanon|beirut", t0): return ["LB"], "LEBANON", "BEIRUT"
        return ["CG"], "CONGO", "BRAZZAVILLE"
    return ["CG"], "CONGO", "BRAZZAVILLE"
def otd_place(s):
    t0 = " " + str(s.get("text", "")).lower() + " "
    for nm, iso in sorted(NAMES.items(), key=lambda kv: -len(kv[0])):
        if len(nm) > 3 and iso in BY_ISO and re.search(r"\b" + re.escape(nm) + r"\b", t0): return [iso]
    for nm, iso in ALIAS.items():
        if len(nm) > 3 and re.search(r"\b" + re.escape(nm) + r"\b", t0) and iso in BY_ISO: return [iso]
    return []

# ---- scenes ---------------------------------------------------------------------------------------------------
class Scene:
    def __init__(self, s, idx):
        self.s, self.items, self.idx = s, [], idx       # items: (image, x, y, t_in, t_out)
        self.map, self.pin, self.globe, self.pinlab, self.flag, self.cam = None, None, None, None, None, None
    def add(self, im, x, y, t_in=0.0, t_out=1e9):
        if im is not None: self.items.append((im, int(x), int(y), t_in, t_out))

def build(si):
    s = segs[si]; k = s["kind"]; dur = float(s["dur"]); sc = Scene(s, si)
    story_i = sum(1 for x in segs[:si] if x["kind"] == "story")
    prog = (story_i - (1 if k == "story" else 0)) if k != "outro" else STORY_N
    isos, cname, city = place(s) if k == "story" else (["CG"], "CONGO", "Brazzaville")
    lab = {"intro": "TODAY", "markets": "MARKETS", "oils": "OILS", "drivers": "MARKETS", "events": "AGENDA", "otd": "ON THIS DAY", "outro": "BUSINESS DESK"}.get(k, str(s.get("kicker") or "NEWS"))
    if k not in ("intro", "outro"): sc.add(header(lab, prog, STORY_N), 0, 196 - 18, -1.0)
    G = spoken_groups(s)
    if k in ("intro", "outro"):
        gim, _ = globe(["CG"], 15, 2, 250); sc.globe = gim
        im, d = rgba(W, 70); logo(d, (W - 300) // 2, 8, 34); sc.add(im, 0, 210)
        n = plan.get("n", STORY_N)
        if k == "intro":
            sc.add(headline(plan.get("day", "").split(" ")[0] + ":", f"{n} stories.", 46), 0, 300, 0.25)
            im, d = rgba(W, 30); mono(d, (W // 2 - tw(plan.get("edition_label", ""), F(14, "Bold", True), 2.4) // 2, 4), plan.get("edition_label", ""), 14, MONO_G, track=2.4); sc.add(im, 0, 370, 0.45)
            for j, t0 in enumerate((plan.get("teasers") or [])[:3]):
                tim, d = rgba(W, 40); mono(d, (X0, 8), f"0{j + 1}", 14, RED); txt = t0 if F(19, "SemiBold").getlength(t0) < W - X0 - 140 else t0[:52].rsplit(" ", 1)[0] + "…"
                d.text((X0 + 44, 4), txt, font=F(19, "SemiBold"), fill=WHITE); sc.add(tim, 0, 1060 + j * 44, 0.8 + 0.25 * j)
        else:
            sc.add(headline("Back", plan.get("next", "").replace("Back ", "") + ".", 44), 0, 300, 0.2)
        return sc
    if k == "story":
        iso = isos[0] if len(isos) == 1 else (isos[3] if "CG" in isos else (isos[0] if isos else ""))
        sc.map, sc.pin, sc.cam = base_map(isos, "country" if isos else "world", 0.80)
        lead, mid, hi = lead_hi(s, cname)
        hl = headline(lead, hi, mid=mid); sc.add(hl, 0, 238)
        y = 238 + hl.height + 14
        src = re.sub(r"\.(com|org|net|fr|cg)$", "", str(s.get("source") or ""), flags=re.I)
        ph = photo_card(s["img"], f"{src} · {city or cname.title()}".strip(" ·")) if s.get("img") else None
        if ph: sc.add(ph, X0, y, 0.18); y += ph.height + 18
        n_g = len(G); t_fig = dur * 0.30 if s.get("stat") else None
        if s.get("stat"):
            fig = big_figure(s["stat"], (s.get("stat_label") or s.get("kicker") or "") + (" · " + DATE_TAG if DATE_TAG else ""), iso)
            sc.add(fig, 0, y, t_fig, dur * 0.56 if G else 1e9)
        tag = "OFFICIAL" if re.search(r"minist|gouv|beac|cobac|banque centrale|central bank|imf|fmi|world bank", src, re.I) else "SOURCE"
        for j, (a, b, text) in enumerate(G):
            t_in = max(a - 0.1, dur * 0.56 if s.get("stat") else 0.9) if j == 0 or True else a
            t_in = max(a - 0.1, (dur * 0.56) if s.get("stat") else 0.9)
            nxt = G[j + 1][0] - 0.1 if j + 1 < n_g else 1e9
            if nxt <= t_in: continue
            card = source_card(src.upper() or "BUSINESS DESK", DATE_TAG, text, tag, s.get("kicker", ""))
            sc.add(card, X0, y, t_in, nxt)
        sc.iso = iso
        sc.pinlab = pin_label(cname, (city + " · " if city and city.upper() != cname else "") + DATE_TAG, iso) if sc.pin else None
        sc.flag = flag(iso, 58) if sc.pin and len(isos) == 1 else None
        return sc
    # desk pages on the Congo map
    # desk pages go to the country behind the day's main move, not always to Congo
    dk, dn, dc = desk_place(s)
    sc.map, sc.pin, sc.cam = base_map(dk, "country" if dk else "world", 0.80); sc.iso = dk[0] if len(dk) == 1 else ""
    sc.pinlab = pin_label(dn, (dc + " · " if dc else "") + DATE_TAG, sc.iso) if sc.pin else None; sc.flag = flag(sc.iso, 58) if sc.iso else None
    if k == "markets":
        tl = s.get("tiles") or []
        big = max(tl, key=lambda x: abs(x.get("chg") or 0)) if tl else None
        short = lambda l: re.sub(r"\s*\(.*?\)", "", l).replace(" / ", "/").title().replace("Usd/Xaf", "USD/XAF").replace("Eur/Usd", "EUR/USD")
        hi = (f"{short(big['label'])} {chg_txt(big.get('chg'))}." if big else "today.")
        hl = headline("Markets:", hi); sc.add(hl, 0, 238); y = 238 + hl.height + 6
        usd = next((x for x in tl if "XAF" in x["label"]), tl[0] if tl else None)
        if usd: fg = big_figure(fmt(usd["fmt"], usd["value"]), f"{usd['label']} · {chg_txt(usd.get('chg'))} · {DATE_TAG}", "CG"); sc.add(fg, 0, y, 0.2); y += fg.height + 10
        rows = [(x["label"], fmt(x["fmt"], x["value"]), chg_txt(x.get("chg")), x is big) for x in tl[:5]]
        rc = rows_card("MARKETS · " + DATE_TAG, rows); sc.add(rc, X0 - 10, y, 0.5); y += rc.height + 14
        if s.get("chart"): sc.add(spark_card(s["chart"], s.get("chart_label", ""), s.get("chart_last", "")), X0 - 10, y, 0.9)
        sc.pinlab = None
    elif k == "oils":
        ol = s.get("oils") or []
        big = max(ol, key=lambda x: abs(x.get("chg") or 0)) if ol else None
        sc.add(headline("Edible oils:", f"{big['label'].split()[0].lower()} {chg_txt(big.get('chg'))}." if big and big.get("chg") is not None else "prices."), 0, 238)
        rows = [(x["label"], f"${x['value']:,.0f}", chg_txt(x.get("chg")), x is big) for x in ol]
        sc.add(rows_card("USD PER TONNE · " + DATE_TAG, rows), X0 - 10, 340, 0.3)
    elif k == "drivers":
        dr = s.get("drivers") or []
        sc.add(headline("Why:", "the moves."), 0, 238)
        part = dur / max(1, len(dr))
        for j, x in enumerate(dr):
            sc.add(source_card(x.get("label", ""), DATE_TAG, f"{x.get('name', '')} {x.get('dirw', '')}: {x.get('why', '')}", "SOURCE", "MARKET NEWS"), X0, 340, j * part + 0.2, (j + 1) * part)
    elif k == "events":
        ev = s.get("events") or []
        sc.add(headline("Coming up:", (ev[0]["text"].split(" ")[0] if False else (f"{len(ev)} dates." if len(ev) != 1 else "1 date."))), 0, 238)
        rows = [(f"{x.get('d', '')} {x.get('m', '')}".strip(), "", "", False) for x in ev]
        im, d = rgba(W - 2 * X0 + 20, 60 + 74 * len(ev))
        d.rounded_rectangle([0, 0, im.width - 1, im.height - 1], radius=6, fill=(13, 13, 14, 238), outline=(62, 62, 66), width=1)
        mono(d, (18, 17), "AGENDA", 13, WHITE)
        for j, x in enumerate(ev[:4]):
            y = 52 + j * 74
            d.rounded_rectangle([18, y, 86, y + 58], radius=5, fill=RED)
            d.text((52, y + 20), str(x.get("d", "")), font=F(24, "Bold"), fill=WHITE, anchor="mm"); mono(d, (52 - tw(str(x.get("m", "")), F(11, "Bold", True), 1.4) / 2, y + 38), x.get("m", ""), 11, WHITE, track=1.4)
            for q, ln in enumerate(wrap(x.get("text", ""), F(19, "SemiBold"), im.width - 130)[:2]): d.text((104, y + 4 + q * 25), ln, font=F(19, "SemiBold"), fill=WHITE)
        sc.add(im, X0 - 10, 340, 0.3)
    elif k == "otd":
        sc.map, sc.pin, sc.cam = base_map(*((otd_place(s), "country") if otd_place(s) else ([], "world")), 0.80); sc.pinlab = None; sc.flag = None
        sc.add(headline("On this day:", f"{s.get('year', '')}."), 0, 238)
        pc = photo_card(s["img"], "ARCHIVE · " + str(s.get("year", ""))) if s.get("img") else None
        if pc: sc.add(pc, X0, 320, 0.2)
        sc.add(source_card("ON THIS DAY", str(s.get("year", "")), s.get("text", ""), "HISTORY", ""), X0, 320 + (pc.height + 18 if pc else 0), 0.5)
    else:
        sc.add(headline(str(s.get("kicker") or "Next").title() + ":", str(s.get("title") or s.get("q") or "")), 0, 238)
        for j, (a, b, text) in enumerate(G):
            nxt = G[j + 1][0] - 0.1 if j + 1 < len(G) else 1e9
            sc.add(source_card("BUSINESS DESK", DATE_TAG, text, "", ""), X0, 360, max(0.3, a - 0.1), nxt)
    return sc

# ---- frame composition -----------------------------------------------------------------------------------------
def blend(frame, im_arr, x, y, a):
    """alpha-blend an RGBA array onto the RGB frame at (x, y) with extra opacity a"""
    h, w = im_arr.shape[:2]
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0 or a <= 0: return
    sub = im_arr[y0 - y:y1 - y, x0 - x:x1 - x]
    al = sub[:, :, 3:4].astype(np.float32) * (a / 255.0)
    dst = frame[y0:y1, x0:x1].astype(np.float32)
    frame[y0:y1, x0:x1] = (dst * (1 - al) + sub[:, :, :3].astype(np.float32) * al).astype(np.uint8)
ARR = {}
def arr(im):
    k = id(im)
    if k not in ARR: ARR[k] = (np.asarray(im), im)
    return ARR[k][0]

def map_frame(sc, t, dur):
    if sc.map is None:
        f = np.empty((H, W, 3), np.uint8); f[:] = BG; return f, None
    base, pin = sc.map, sc.pin
    BH, BW = base.shape[:2]
    z = 1.0 + 0.06 * ease(t / max(dur, 1))
    ax, ay = (pin if pin else (BW / 2, BH * 0.7))
    # the base is 1.1x the frame: at z=1 a base pixel p sits at p - margin on screen; the push-in grows around the pin
    sx, sy = ax - (BW - W) / 2, ay - (BH - H) / 2
    M = np.float32([[z, 0, sx - ax * z], [0, z, sy - ay * z]])
    px_screen = (sx, sy)
    f = cv2.warpAffine(base, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=BG)
    return f, ((px_screen[0], px_screen[1]) if pin else None)

def draw_pin(frame, sc, p, t):
    if p is None: return
    x, y = int(p[0]), int(p[1])
    a = ease((t - (FLY if getattr(sc, "flew", False) else 0.35)) / 0.4)
    if a <= 0: return
    ov = frame.copy()
    for k in range(2):
        ph = ((t * 0.7 + k * 0.5) % 1.0)
        r = int(14 + 46 * ph)
        cv2.circle(ov, (x, y), r, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.circle(ov, (x, y), 40, (235, 235, 235), 1, cv2.LINE_AA)
    cv2.addWeighted(ov, 0.55 * a, frame, 1 - 0.55 * a, 0, frame)
    cv2.circle(frame, (x, y), 9, (255, 255, 255), 2, cv2.LINE_AA); cv2.circle(frame, (x, y), 5, RED, -1, cv2.LINE_AA)
    if sc.flag is not None or sc.pinlab is not None:
        cv2.line(frame, (x, y - 10), (x, y - 70), (255, 255, 255), 2, cv2.LINE_AA)
        if sc.flag is not None: blend(frame, arr(sc.flag), x, y - 70, a)
        if sc.pinlab is not None: blend(frame, arr(sc.pinlab), x - 70, y - 70 - 62, a)

WORLD_CAM = None
def frame_at(sc, t, dur, prev=None):
    global WORLD_CAM
    c0 = prev.cam if prev is not None and getattr(prev, "cam", None) else None
    if sc.cam is not None and c0 is None and prev is not None and prev.globe is not None:
        if WORLD_CAM is None: WORLD_CAM = camera([], "world", 0.80)
        c0 = WORLD_CAM
    flying = sc.cam is not None and c0 is not None and t < FLY and (abs((c0["cx"] - sc.cam["cx"] + 540) % 360 - 180) > 0.5 or abs(c0["cy"] - sc.cam["cy"]) > 0.5 or abs(c0["k"] / sc.cam["k"] - 1) > 0.02 or c0["lit"] != sc.cam["lit"])
    sc.flew = sc.flew if hasattr(sc, "flew") else flying
    if flying:
        e = t / FLY; e = e * e * (3 - 2 * e)
        f, p = fly_frame(c0, sc.cam, e), None
    else:
        f, p = map_frame(sc, t, dur)
    if sc.globe is not None:
        g = arr(sc.globe); a = ease(t / 0.6)
        blend(f, g, (W - g.shape[1]) // 2, 520 + int(20 * (1 - a)), a)
        # pin on Brazzaville at the globe's centre-ish
        gx, gy = W // 2 + 0, 520 + g.shape[0] // 2 + 6
        draw_pin(f, Scene({}, 0), (gx, gy), t)
    draw_pin(f, sc, p, t)
    for im, x, y, t_in, t_out in sc.items:
        if t < t_in or t >= t_out + 0.18: continue
        if t_in < 0: a, dy = 1.0, 0          # the header stays put across cuts
        else:
            a = ease((t - t_in) / 0.28) * (1 - clamp((t - t_out) / 0.18))
            dy = int(22 * (1 - ease((t - t_in) / 0.32)))
        blend(f, arr(im), x, y + dy, a)
    return f

scenes = [build(i) for i in range(len(segs))]
ff = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                       "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", OUT], stdin=subprocess.PIPE)
frames = int(math.ceil(TOTAL * FPS - 1e-6)); si = 0; prev_last = None
ONLY = os.environ.get("BD_FRAMES")        # "t1,t2,..." : write those stills as JPEG instead of a video (for checks)
if ONLY:
    ff.stdin.close(); ff.wait()
    for tt in [float(x) for x in ONLY.split(",")]:
        j = max(i for i in range(len(segs)) if starts[i] <= tt + 1e-6)
        Image.fromarray(frame_at(scenes[j], tt - starts[j], float(segs[j]["dur"]), scenes[j - 1] if j else None)).save(f"{OUT}.{tt:.1f}.jpg", quality=90)
    sys.exit(0)
for fi in range(frames):
    tt = fi / FPS
    while si < len(segs) - 1 and tt >= starts[si + 1] - 1e-6: si += 1
    t = tt - starts[si]; dur = float(segs[si]["dur"])
    fr = frame_at(scenes[si], t, dur, scenes[si - 1] if si else None)
    if dur - t <= 1.0 / FPS + 1e-6 or (si < len(segs) - 1 and tt + 1.0 / FPS >= starts[si + 1] - 1e-6): prev_last = fr.copy()
    ff.stdin.write(fr.tobytes())
ff.stdin.close(); ff.wait()

# ---- music: dark, tense news pulse (made here, royalty-free) ------------------------------------------------------
SR = 22050; N = int((TOTAL + 1) * SR)
out = np.zeros(N)
def add(sig, at):
    a = int(at * SR); b = min(N, a + len(sig))
    if 0 <= a < N: out[a:b] += sig[:b - a]
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
BPM = 120; BEAT = 60 / BPM; bar = BEAT * 4
prog = [45, 41, 48, 43]                                  # A  F  C  G (minor feel)
rng = np.random.default_rng(5)
pd_ = np.arange(int(bar * SR)) / SR; env = np.minimum(1, pd_ / 0.4) * np.minimum(1, (pd_[-1] - pd_) / 0.4)
td = np.arange(int(0.05 * SR)) / SR; tick = rng.standard_normal(len(td)) * np.exp(-td * 120) * 0.05
kd = np.arange(int(0.3 * SR)) / SR; kick = np.sin(2 * np.pi * np.cumsum(42 + 70 * np.exp(-kd * 30)) / SR) * np.exp(-kd * 9) * 0.45
bd = np.arange(int(BEAT / 4 * SR)) / SR; benv = np.exp(-bd * 14)
k = 0; at = 0.0
while at < TOTAL + 1:
    r = prog[k % 4]
    add((np.sin(2 * np.pi * hz(r) * pd_) * 0.05 + np.sin(2 * np.pi * hz(r + 7) * pd_) * 0.02 + np.sin(2 * np.pi * hz(r + 12) * pd_) * 0.015) * env, at)   # low drone
    for e in range(16):
        add(np.tanh(np.sin(2 * np.pi * hz(r - 12) * bd) * 2.5) * 0.045 * benv, at + e * BEAT / 4)                         # 16th bass pulse
        add(tick * (1.5 if e % 4 == 2 else 0.8), at + e * BEAT / 4)                                                     # clock ticks
    for b2 in range(4): add(kick, at + b2 * BEAT)
    at += bar; k += 1
wd = np.arange(int(0.45 * SR)) / SR; nz = np.convolve(rng.standard_normal(len(wd)), np.ones(7) / 7, mode="same")
whoosh = nz * np.sin(np.pi * wd / wd[-1]) ** 2 * 0.07
hd = np.arange(int(0.7 * SR)) / SR; hit = (np.sin(2 * np.pi * 50 * hd) * 0.35 + rng.standard_normal(len(hd)) * 0.04) * np.exp(-hd * 6)
for st0, sc in zip(starts, scenes):
    add(whoosh, max(0, st0 - 0.25)); add(hit * 0.6, st0)
    for im, x, y, t_in, t_out in sc.items:
        if 0.1 < t_in < 1e8: add(whoosh * 0.5, max(0, st0 + t_in - 0.15))
fade = np.ones(N); fl = int(2 * SR); fade[-fl:] = np.linspace(1, 0, fl)
out = np.tanh(out * 1.2) * 0.85 * fade
with wave.open(MUSIC, "wb") as wf:
    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(SR); wf.writeframes((np.clip(out, -1, 1) * 32767).astype("<i2").tobytes())
print(f"render: {frames} frames, {TOTAL:.1f} s (vertical 9:16, map desk)")
