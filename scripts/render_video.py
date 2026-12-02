#!/usr/bin/env python3
"""Business Desk — renders the animated 1-minute video brief frame by frame (Pillow) and pipes it to ffmpeg.
Input: plan.json written by video.mjs (segments, timings, word captions, data). Output: silent H.264 video.
Usage: python3 render_video.py plan.json out.mp4
"""
import json, math, subprocess, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

plan = json.load(open(sys.argv[1]))
OUT = sys.argv[2]
W, H, FPS = 720, 1280, 25
BG, PANEL, GOLD, WHITE, MUTED, GREEN, RED = (11, 22, 34), (19, 38, 58), (242, 193, 78), (255, 255, 255), (159, 176, 195), (61, 220, 151), (255, 107, 107)
FB, FR = plan["fonts"]["bold"], plan["fonts"]["regular"]
_fc = {}
def F(size, bold=True):
    k = (size, bold)
    if k not in _fc: _fc[k] = ImageFont.truetype(FB if bold else FR, size)
    return _fc[k]

def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ease(x): x = clamp(x); return 1 - (1 - x) ** 3            # ease-out cubic
def pop(x): x = clamp(x); return 1 + 0.12 * math.sin(math.pi * x) if x < 1 else 1.0
def wrap(text, font, width):
    lines, line = [], ""
    for w in str(text).split():
        t = (line + " " + w).strip()
        if font.getlength(t) <= width: line = t
        else:
            if line: lines.append(line)
            line = w
    if line: lines.append(line)
    return lines
def mix(c, a): return tuple(int(v * a + b * (1 - a)) for v, b in zip(c, BG))

def text(d, xy, s, font, fill, alpha=1.0, anchor="la"):
    if alpha <= 0: return
    d.text(xy, s, font=font, fill=fill + (int(255 * clamp(alpha)),), anchor=anchor)

def rrect(d, box, r, fill): d.rounded_rectangle(box, radius=r, fill=fill)

# Background: vertical gradient
BGIMG = Image.new("RGB", (W, H), BG)
gd = ImageDraw.Draw(BGIMG)
for y in range(H):
    k = y / H
    gd.line([(0, y), (W, y)], fill=(int(BG[0] + 12 * (1 - k)), int(BG[1] + 22 * (1 - k)), int(BG[2] + 34 * (1 - k))))

# Pre-load story photos (cover-fit, a little larger for the slow zoom)
IMG_H = 760
def load_photo(p):
    try:
        im = Image.open(p).convert("RGB")
        tw, th = int(W * 1.18), int(IMG_H * 1.18)
        s = max(tw / im.width, th / im.height)
        im = im.resize((max(tw, int(im.width * s)), max(th, int(im.height * s))), Image.LANCZOS)
        l, t = (im.width - tw) // 2, (im.height - th) // 2
        return im.crop((l, t, l + tw, t + th))
    except Exception:
        return None
FADE = Image.new("L", (1, IMG_H))
for y in range(IMG_H): FADE.putpixel((0, y), int(255 * clamp((y - IMG_H * 0.45) / (IMG_H * 0.55)) ** 1.3))
FADE = FADE.resize((W, IMG_H))

segs = plan["segments"]
for s in segs:
    s["photo"] = load_photo(s["img"]) if s.get("img") else None
starts, t = [], 0.0
for s in segs: starts.append(t); t += s["dur"]
TOTAL = t

# ---- slides -------------------------------------------------------------------------------------
def slide_intro(img, d, s, t):
    a = ease(t / 0.6)
    text(d, (W / 2, 330), "BUSINESS DESK", F(30), GOLD, a, "mm")
    sc = 0.85 + 0.15 * ease(t / 0.7)
    for k, word in enumerate(["Morning", "Brief"]):
        f = F(int(108 * sc))
        text(d, (W / 2, 430 + k * 118), word, f, WHITE, a, "mm")
    text(d, (W / 2, 690), plan["day"], F(32, False), (221, 227, 234), ease((t - 0.4) / 0.5), "mm")
    chips = ["5 stories", "Markets", "Coming up"]
    x = W / 2 - sum(F(26).getlength(c) + 44 for c in chips) / 2 - 10
    for k, c in enumerate(chips):
        p = ease((t - 0.8 - 0.25 * k) / 0.35)
        if p <= 0: x += F(26).getlength(c) + 54; continue
        wdt = F(26).getlength(c) + 44
        y = 770 + 30 * (1 - p)
        rrect(d, (x, y, x + wdt, y + 54), 27, (242, 193, 78, int(60 * p)))
        d.rounded_rectangle((x, y, x + wdt, y + 54), radius=27, outline=GOLD + (int(255 * p),), width=2)
        text(d, (x + wdt / 2, y + 27), c, F(26), WHITE, p, "mm")
        x += wdt + 10

def slide_story(img, d, s, t):
    ph = s["photo"]
    if ph is not None:
        z = 1 + 0.12 * (t / s["dur"])
        cw, ch = int(ph.width / z * (W / ph.width) * (ph.width / W)), 0
        cw, ch = int(ph.width / z), int(ph.height / z)
        ox = int((ph.width - cw) * (0.5 + 0.25 * math.sin(s["i"] + t / s["dur"])))
        oy = int((ph.height - ch) * 0.5)
        frame = ph.crop((ox, oy, ox + cw, oy + ch)).resize((W, IMG_H), Image.BILINEAR)
        img.paste(frame, (0, 0))
        dark = Image.new("RGB", (W, IMG_H), BG)
        img.paste(dark, (0, 0), FADE)
    else:
        text(d, (W / 2, 330), str(s["i"] + 1), F(420), GOLD, 0.16, "mm")
    # number badge
    p = ease((t - 0.1) / 0.35); sc = pop((t - 0.1) / 0.45)
    if p > 0:
        r = 34 * sc
        d.ellipse((60 - r + 34, 560 - r, 60 + r + 34, 560 + r), fill=GOLD + (int(255 * p),))
        text(d, (94, 560), str(s["i"] + 1), F(36), BG, p, "mm")
        text(d, (148, 545), f"of {plan['n']}", F(22, False), MUTED, p)
    # category chip
    p = ease((t - 0.25) / 0.4)
    cat = s.get("cat", "")
    if cat and p > 0:
        x = 60 - 40 * (1 - p); wdt = F(22).getlength(cat) + 32
        rrect(d, (x, 615, x + wdt, 653), 19, (242, 193, 78, int(235 * p)))
        text(d, (x + wdt / 2, 634), cat, F(22), BG, p, "mm")
        if s.get("source"): text(d, (x + wdt + 14, 622), s["source"], F(22, False), MUTED, p)
    # headline, line by line
    lines = wrap(s["title"], F(50), W - 120)[:4]
    for k, ln in enumerate(lines):
        p = ease((t - 0.45 - 0.12 * k) / 0.45)
        text(d, (60, 680 + k * 62 + 30 * (1 - p)), ln, F(50), WHITE, p)
    # "why it matters" appears halfway
    if s.get("impact"):
        p = ease((t - s["dur"] * 0.45) / 0.5)
        if p > 0:
            y0 = 690 + len(lines) * 62 + 16
            il = wrap(s["impact"], F(27, False), W - 150)[:3]
            d.rectangle((60, y0, 66, y0 + 34 + len(il) * 36), fill=GOLD + (int(255 * p),))
            text(d, (84, y0), "WHY IT MATTERS", F(20), GOLD, p)
            for k, ln in enumerate(il): text(d, (84, y0 + 30 + k * 36), ln, F(27, False), (221, 227, 234), p)

def slide_markets(img, d, s, t):
    text(d, (60, 120), "MARKETS", F(26), GOLD, ease(t / 0.4))
    text(d, (60, 160), "Today's numbers", F(56), WHITE, ease(t / 0.5))
    tiles = s["tiles"]
    for k, m in enumerate(tiles[:4]):
        p = ease((t - 0.25 - 0.18 * k) / 0.45)
        if p <= 0: continue
        col, row = k % 2, k // 2
        x, y = 60 + col * 310, 270 + row * 200 + 40 * (1 - p)
        rrect(d, (x, y, x + 290, y + 180), 22, PANEL + (int(255 * p),))
        text(d, (x + 22, y + 20), m["label"], F(24, False), MUTED, p)
        c = ease((t - 0.35 - 0.18 * k) / 1.1)
        v = m["prev"] + (m["value"] - m["prev"]) * c if m.get("prev") is not None else m["value"] * (0.97 + 0.03 * c)
        text(d, (x + 22, y + 58), m["fmt"].format(v), F(46), WHITE, p)
        ch = m.get("chg")
        if ch is not None:
            up = ch >= 0; colr = GREEN if up else RED
            text(d, (x + 22, y + 124), ("▲ +" if up else "▼ ") + f"{ch:.1f}%", F(28), colr, p * ease((t - 1.0 - 0.18 * k) / 0.4))
    # chart that draws itself
    ser = s.get("chart") or []
    if len(ser) > 2:
        p0 = ease((t - 1.3) / 0.4)
        x0, y0, cw, chh = 60, 720, W - 120, 300
        rrect(d, (x0, y0 - 70, x0 + cw, y0 + chh + 40), 22, PANEL + (int(255 * p0),))
        text(d, (x0 + 22, y0 - 52), s.get("chart_label", ""), F(24, False), MUTED, p0)
        lo, hi = min(ser), max(ser); rng = (hi - lo) or 1
        pts = [(x0 + 30 + (cw - 60) * k / (len(ser) - 1), y0 + 20 + (chh - 40) * (1 - (v - lo) / rng)) for k, v in enumerate(ser)]
        q = ease((t - 1.5) / 1.8); n = max(2, int(len(pts) * q))
        if q > 0:
            seg = pts[:n]
            d.polygon(seg + [(seg[-1][0], y0 + chh), (seg[0][0], y0 + chh)], fill=GOLD + (40,))
            d.line(seg, fill=GOLD + (255,), width=5, joint="curve")
            ex, ey = seg[-1]; r = 9 + 3 * math.sin(t * 6)
            d.ellipse((ex - r, ey - r, ex + r, ey + r), fill=GOLD + (255,))
            if q >= 1: text(d, (ex - 10, ey - 46), s.get("chart_last", ""), F(28), WHITE, ease((t - 3.3) / 0.4), "ra")

def slide_events(img, d, s, t):
    text(d, (60, 120), "COMING UP", F(26), GOLD, ease(t / 0.4))
    text(d, (60, 160), "On the calendar", F(56), WHITE, ease(t / 0.5))
    for k, e in enumerate(s["events"][:3]):
        p = ease((t - 0.3 - 0.35 * k) / 0.5)
        if p <= 0: continue
        x, y = 60 + 300 * (1 - p), 280 + k * 230
        rrect(d, (x, y, x + W - 120, y + 200), 24, PANEL + (int(255 * p),))
        rrect(d, (x + 20, y + 20, x + 150, y + 180), 18, GOLD + (int(255 * p),))
        text(d, (x + 85, y + 75), e["d"], F(60), BG, p, "mm")
        text(d, (x + 85, y + 135), e["m"], F(26), BG, p, "mm")
        el = wrap(e["text"], F(30), W - 120 - 200)[:3]
        for j, ln in enumerate(el): text(d, (x + 175, y + 30 + j * 40), ln, F(30), WHITE, p)
        if e.get("when"): text(d, (x + 175, y + 160), e["when"], F(22, False), MUTED, p)

def slide_outro(img, d, s, t):
    a = ease(t / 0.5)
    text(d, (W / 2, 470), "That's your brief.", F(58), WHITE, a, "mm")
    text(d, (W / 2, 545), "Have a great day, Rayan", F(34, False), (221, 227, 234), ease((t - 0.3) / 0.5), "mm")
    p = ease((t - 0.6) / 0.4); sc = 1 + 0.04 * math.sin(t * 5)
    if p > 0:
        bw, bh = 420 * sc, 84 * sc
        rrect(d, (W / 2 - bw / 2, 660 - bh / 2, W / 2 + bw / 2, 660 + bh / 2), int(42 * sc), GOLD + (int(255 * p),))
        text(d, (W / 2, 660), "Open Business Desk", F(32), BG, p, "mm")
    text(d, (W / 2, 760), "Every story · charts · the full audio", F(24, False), MUTED, ease((t - 0.8) / 0.5), "mm")

SLIDES = {"intro": slide_intro, "story": slide_story, "markets": slide_markets, "events": slide_events, "outro": slide_outro}

# ---- frame overlays -------------------------------------------------------------------------------
def overlays(d, si, t):
    # story-style progress bars
    n = len(segs); gap = 6; bw = (W - 40 - gap * (n - 1)) / n
    for k in range(n):
        x = 20 + k * (bw + gap)
        rrect(d, (x, 18, x + bw, 24), 3, (255, 255, 255, 70))
        f = 1 if k < si else (clamp(t / segs[k]["dur"]) if k == si else 0)
        if f > 0: rrect(d, (x, 18, x + bw * f, 24), 3, (255, 255, 255, 235))
    text(d, (20, 40), "BUSINESS DESK", F(20), GOLD)
    text(d, (W - 20, 40), plan["day_short"], F(20, False), MUTED, 1, "ra")
    # live captions, current word highlighted
    s = segs[si]; words = s.get("words") or []
    if not words: return
    cur = 0
    for k, w in enumerate(words):
        if w["t"] <= t: cur = k
    if t > words[-1]["t"] + words[-1]["d"] + 0.4: return
    chunk = next((c for c in s["chunks"] if c[0] <= cur <= c[1]), s["chunks"][-1])
    ws = [words[k]["w"] for k in range(chunk[0], chunk[1] + 1)]
    f = F(34); sp = f.getlength(" ")
    # lay out on up to two lines
    lines, line, wl = [], [], 0
    for k, w in zip(range(chunk[0], chunk[1] + 1), ws):
        lw = f.getlength(w)
        if line and wl + sp + lw > W - 110: lines.append(line); line, wl = [], 0
        line.append((k, w, lw)); wl += (sp if len(line) > 1 else 0) + lw
    if line: lines.append(line)
    y = 1110 - (len(lines) - 1) * 24
    boxh = len(lines) * 50 + 26
    rrect(d, (30, y - 18, W - 30, y - 18 + boxh), 22, (0, 0, 0, 150))
    for li, ln in enumerate(lines):
        tw = sum(x[2] for x in ln) + sp * (len(ln) - 1); x = (W - tw) / 2
        for k, w, lw in ln:
            col = GOLD if k == cur else (WHITE if k < cur else (200, 205, 212))
            text(d, (x, y + li * 50), w, f, col)
            x += lw + sp

# ---- render -------------------------------------------------------------------------------------
ff = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                       "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", OUT], stdin=subprocess.PIPE)
frames = int(math.ceil(TOTAL * FPS)); prev_last = None; si = 0
XF = 8   # cross-fade frames between slides
last_by_seg = {}
for fi in range(frames):
    tt = fi / FPS
    while si < len(segs) - 1 and tt >= starts[si + 1]: si += 1
    t = tt - starts[si]
    base = BGIMG.copy()
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    s = segs[si]
    if s["kind"] == "story": SLIDES["story"](base, d, s, t)
    else: SLIDES[s["kind"]](base, d, s, t)
    base = Image.alpha_composite(base.convert("RGBA"), layer)
    od = Image.new("RGBA", (W, H), (0, 0, 0, 0)); overlays(ImageDraw.Draw(od), si, t)
    frame = Image.alpha_composite(base, od).convert("RGB")
    k = int(t * FPS)
    if si > 0 and k < XF and (si - 1) in last_by_seg:
        frame = Image.blend(last_by_seg[si - 1], frame, (k + 1) / (XF + 1))
    if fi + 1 >= frames or (fi + 1) / FPS >= (starts[si + 1] if si + 1 < len(segs) else 1e9): last_by_seg[si] = frame
    ff.stdin.write(frame.tobytes())
ff.stdin.close(); ff.wait()
print(f"render: {frames} frames, {TOTAL:.1f} s")
