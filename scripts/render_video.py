#!/usr/bin/env python3
"""Business Desk — renders the video brief as a TV reportage: slow camera moves on full-screen photos, crossfades,
lower-thirds and location tags, subtitles, a data-desk chart, the week ahead, a scrolling ticker, and a soft
documentary music bed (generated here, royalty-free).
Usage: python3 render_video.py plan.json out_video.mp4 out_music.wav
"""
import json, math, subprocess, sys, wave
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

plan = json.load(open(sys.argv[1])); OUT, MUSIC = sys.argv[2], sys.argv[3]
W, H, FPS = 720, 1280, 25
XF = 0.8                                     # crossfade between segments (s)
INK, GOLD, WHITE, GREEN, RED, MUTED, RED_TV = (10, 16, 26), (232, 182, 62), (255, 255, 255), (60, 205, 130), (240, 90, 90), (175, 186, 200), (196, 30, 45)
FB, FR = plan["fonts"]["bold"], plan["fonts"]["regular"]
_fc = {}
def F(size, bold=True):
    k = (max(1, int(size)), bold)
    if k not in _fc: _fc[k] = ImageFont.truetype(FB if bold else FR, k[0])
    return _fc[k]
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ease(x): x = clamp(x); return 1 - (1 - x) ** 3
def inout(x): x = clamp(x); return x * x * (3 - 2 * x)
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
def T(d, xy, s, font, fill, a=1.0, anchor="la", stroke=0):
    if a <= 0: return
    al = int(255 * clamp(a))
    d.text(xy, s, font=font, fill=fill + (al,), anchor=anchor, stroke_width=stroke, stroke_fill=(0, 0, 0, al))

def cover(im, w, h):
    s = max(w / im.width, h / im.height)
    im = im.resize((max(w, int(im.width * s + 1)), max(h, int(im.height * s + 1))), Image.LANCZOS)
    l, t = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((l, t, l + w, t + h))
def grad(c1, c2):
    g = Image.new("RGB", (W, H)); d = ImageDraw.Draw(g)
    for y in range(H):
        k = y / H; d.line([(0, y), (W, y)], fill=tuple(int(a * (1 - k) + b * k) for a, b in zip(c1, c2)))
    return g
STUDIO = grad((22, 36, 58), (8, 12, 22))
# subtle grid for the data desk
DESK = STUDIO.copy(); dd = ImageDraw.Draw(DESK)
for x in range(0, W, 48): dd.line([(x, 0), (x, H)], fill=(30, 46, 70))
for y in range(0, H, 48): dd.line([(0, y), (W, y)], fill=(30, 46, 70))
SHADE = Image.new("L", (W, H)); sd = ImageDraw.Draw(SHADE)
for y in range(H):
    k = y / H
    v = 0.5 * (1 - k / 0.18) if k < 0.18 else (0.92 * ((k - 0.5) / 0.5) ** 1.2 if k > 0.5 else 0)
    sd.line([(0, y), (W, y)], fill=int(255 * clamp(v)))
BLACK = Image.new("RGB", (W, H), (0, 0, 0))

segs = plan["segments"]
for s in segs:
    s["photo"] = None
    if s.get("img"):
        try: s["photo"] = ImageEnhance.Color(ImageEnhance.Brightness(cover(Image.open(s["img"]).convert("RGB"), int(W * 1.25), int(H * 1.25))).enhance(0.85)).enhance(0.9)
        except Exception: pass
starts, t = [], 0.0
for s in segs: starts.append(t); t += s["dur"]
TOTAL = t

# ---- pieces --------------------------------------------------------------------------------------
def ken_burns(img, ph, s, t):
    # one slow, steady move per story: alternate push-in / pull-out and direction
    k = s.get("i", 0); p = inout(t / s["dur"])
    z = 1.0 + (0.16 * p if k % 2 == 0 else 0.16 * (1 - p))
    cw, ch = int(ph.width / z), int(ph.height / z)
    dx = (0.3 + 0.4 * p) if k % 3 != 1 else (0.7 - 0.4 * p)
    ox = int((ph.width - cw) * dx); oy = int((ph.height - ch) * 0.45)
    img.paste(ph.crop((ox, oy, ox + cw, oy + ch)).resize((W, H), Image.BILINEAR))
    img.paste(BLACK, (0, 0), SHADE)

def lower_third(d, kicker, title, t, y=830):
    a = ease((t - 0.6) / 0.5)
    if a <= 0: return
    lines = wrap(title, F(40), W - 120)[:3]
    h = 62 + len(lines) * 50
    x = -W * (1 - a)
    d.rectangle((x, y, x + W - 40, y + h), fill=(10, 16, 26, int(225 * a)))
    d.rectangle((x, y, x + 10, y + h), fill=GOLD + (255,))
    kw = F(22).getlength(kicker) + 24
    d.rectangle((x + 30, y + 16, x + 30 + kw, y + 48), fill=GOLD + (int(255 * a),))
    T(d, (x + 30 + kw / 2, y + 32), kicker, F(22), INK, a, "mm")
    for k, ln in enumerate(lines): T(d, (x + 30, y + 62 + k * 50), ln, F(40), WHITE, a)

def location(d, txt, t):
    a = ease((t - 0.3) / 0.5) * (1 - ease((t - 5.0) / 0.6))
    if not txt or a <= 0: return
    f = F(24); w = f.getlength(txt) + 56
    d.rectangle((24, 110, 24 + w, 152), fill=(0, 0, 0, int(150 * a)))
    d.ellipse((38, 124, 52, 138), fill=RED_TV + (int(255 * a),))
    T(d, (62, 131), txt.upper(), f, WHITE, a, "lm")

def stat_card(d, s, t):
    if not s.get("stat"): return
    t0 = s["dur"] * 0.45; a = ease((t - t0) / 0.5) * (1 - ease((t - s["dur"] + 0.9) / 0.4))
    if a <= 0: return
    x = W - 40 - 330 * a
    d.rounded_rectangle((x, 300, x + 330, 470), radius=18, fill=(10, 16, 26, int(215 * a)))
    d.rectangle((x, 300, x + 330, 306), fill=GOLD + (int(255 * a),))
    T(d, (x + 24, 326), "KEY FIGURE", F(20), GOLD, a)
    f = F(min(64, 560 / max(3, len(s["stat"]))))
    T(d, (x + 24, 362), s["stat"], f, WHITE, a)

def subtitles(d, s, t, a=1.0):
    words = s.get("words") or []
    if not words: return
    cur = -1
    for k, w in enumerate(words):
        if w["t"] <= t + 0.05: cur = k
    if cur < 0 or t > words[-1]["t"] + words[-1]["d"] + 0.5: return
    g = next((x for x in s["groups"] if x[0] <= cur <= x[1]), s["groups"][-1])
    txt = " ".join(words[k]["w"] for k in range(g[0], g[1] + 1))
    f = F(31, False); lines = wrap(txt, f, W - 90)[:2]
    y = 1118 - (len(lines) - 1) * 40
    for k, ln in enumerate(lines):
        tw = f.getlength(ln)
        d.rectangle(((W - tw) / 2 - 12, y + k * 42 - 6, (W + tw) / 2 + 12, y + k * 42 + 38), fill=(0, 0, 0, int(165 * a)))
        T(d, (W / 2, y + k * 42), ln, f, WHITE, a, "ma")

TICK = "   ◆   ".join(plan.get("ticker") or []) + "   ◆   "
TW = F(24).getlength(TICK) or 1
def chrome(d, tt, show_ticker=True):
    # channel bug + date
    d.rectangle((24, 40, 214, 84), fill=RED_TV + (230,))
    T(d, (119, 62), "BUSINESS DESK", F(22), WHITE, 1, "mm")
    T(d, (W - 24, 62), plan["day_short"].upper(), F(22), WHITE, 0.9, "rm", stroke=2)
    if show_ticker and plan.get("ticker"):
        d.rectangle((0, H - 58, W, H), fill=(10, 16, 26, 235))
        d.rectangle((0, H - 58, 120, H), fill=GOLD + (255,))
        T(d, (60, H - 29), "MARKETS", F(20), INK, 1, "mm")
        off = (tt * 70) % TW
        x = 130 - off
        while x < W:
            T(d, (x, H - 29), TICK, F(24, False), WHITE, 1, "lm"); x += TW
        d.rectangle((0, H - 58, 120, H), fill=GOLD + (255,)); T(d, (60, H - 29), "MARKETS", F(20), INK, 1, "mm")

# ---- segments ------------------------------------------------------------------------------------
def seg_intro(img, d, s, t):
    img.paste(STUDIO)
    a = ease(t / 0.8)
    d.rectangle((60, 470, 60 + 600 * ease(t / 1.0), 474), fill=GOLD + (255,))
    T(d, (60, 380), "MORNING", F(70), WHITE, a)
    T(d, (60, 490), "REPORT", F(110), GOLD, ease((t - 0.3) / 0.8))
    T(d, (62, 640), plan["day"], F(32, False), MUTED, ease((t - 0.7) / 0.6))
    T(d, (62, 690), "Brazzaville · CEMAC · World", F(26, False), MUTED, ease((t - 1.0) / 0.6))

def seg_story(img, d, s, t):
    if s["photo"] is not None: ken_burns(img, s["photo"], s, t)
    else:
        img.paste(STUDIO); T(d, (W / 2, 420), s.get("kicker", ""), F(64), GOLD, 0.25, "mm")
    location(d, s.get("location"), t)
    stat_card(d, s, t)
    lower_third(d, s.get("kicker", ""), s["title"], t)

def seg_markets(img, d, s, t):
    img.paste(DESK)
    T(d, (60, 130), "DATA DESK", F(26), GOLD, ease(t / 0.5))
    T(d, (60, 170), "The markets this morning", F(44), WHITE, ease(t / 0.6))
    ser = s.get("chart") or []
    if len(ser) > 2:
        x0, y0, cw, ch = 60, 300, W - 120, 380
        d.rounded_rectangle((x0, y0, x0 + cw, y0 + ch), radius=20, fill=(10, 16, 26, 200))
        T(d, (x0 + 24, y0 + 20), s.get("chart_label", ""), F(24, False), MUTED, ease((t - 0.4) / 0.5))
        lo, hi = min(ser), max(ser); r = (hi - lo) or 1
        pts = [(x0 + 30 + (cw - 60) * k / (len(ser) - 1), y0 + 80 + (ch - 120) * (1 - (v - lo) / r)) for k, v in enumerate(ser)]
        q = inout((t - 0.6) / 3.5); n = max(2, int(len(pts) * q))
        if q > 0:
            d.polygon(pts[:n] + [(pts[n - 1][0], y0 + ch - 20), (pts[0][0], y0 + ch - 20)], fill=GOLD + (35,))
            d.line(pts[:n], fill=GOLD + (255,), width=5, joint="curve")
            ex, ey = pts[n - 1]; d.ellipse((ex - 8, ey - 8, ex + 8, ey + 8), fill=GOLD + (255,))
            if q >= 1: T(d, (ex - 6, ey - 44), s.get("chart_last", ""), F(30), WHITE, ease((t - 4.1) / 0.4), "ra")
    for k, m in enumerate(s["tiles"][:4]):
        a = ease((t - 1.0 - 0.5 * k) / 0.6)
        if a <= 0: continue
        y = 720 + k * 82
        d.rectangle((60, y, W - 60, y + 70), fill=(10, 16, 26, int(200 * a)))
        T(d, (84, y + 35), m["label"], F(28, False), MUTED, a, "lm")
        T(d, (W - 250, y + 35), m["fmt"].format(m["value"]), F(32), WHITE, a, "rm")
        if m.get("chg") is not None:
            up = m["chg"] >= 0
            T(d, (W - 84, y + 35), ("▲ +" if up else "▼ ") + f"{m['chg']:.1f}%", F(28), GREEN if up else RED, a, "rm")

def seg_events(img, d, s, t):
    img.paste(STUDIO)
    T(d, (60, 130), "THE WEEK AHEAD", F(26), GOLD, ease(t / 0.5))
    T(d, (60, 170), "On the calendar", F(44), WHITE, ease(t / 0.6))
    for k, e in enumerate(s["events"][:3]):
        a = ease((t - 0.6 - 0.9 * k) / 0.6)
        if a <= 0: continue
        y = 300 + k * 230; x = 60 + 40 * (1 - a)
        d.rectangle((x, y, W - 60, y + 200), fill=(10, 16, 26, int(210 * a)))
        d.rectangle((x, y, x + 140, y + 200), fill=GOLD + (int(255 * a),))
        T(d, (x + 70, y + 85), e["d"], F(64), INK, a, "mm")
        T(d, (x + 70, y + 150), e["m"], F(26), INK, a, "mm")
        for j, ln in enumerate(wrap(e["text"], F(30), W - 60 - x - 170)[:3]): T(d, (x + 165, y + 28 + j * 40), ln, F(30), WHITE, a)
        if e.get("when"): T(d, (x + 165, y + 160), e["when"], F(22, False), MUTED, a)

def seg_outro(img, d, s, t):
    img.paste(STUDIO)
    T(d, (W / 2, 520), "BUSINESS DESK", F(64), WHITE, ease(t / 0.8), "mm")
    d.rectangle((W / 2 - 200 * ease(t / 1.0), 572, W / 2 + 200 * ease(t / 1.0), 576), fill=GOLD + (255,))
    T(d, (W / 2, 630), "Every story, chart and the full audio in the app", F(26, False), MUTED, ease((t - 0.5) / 0.6), "mm")

def seg_otd(img, d, s, t):
    if s["photo"] is not None:
        if "sepia" not in s:
            g = s["photo"].convert("L"); s["sepia"] = Image.merge("RGB", [g.point(lambda v: min(255, int(v * 1.07))), g.point(lambda v: int(v * 0.92)), g.point(lambda v: int(v * 0.72))])
            s["sepia"] = ImageEnhance.Brightness(s["sepia"]).enhance(0.55)
        ken_burns(img, s["sepia"], {"i": 1, "dur": s["dur"]}, t)
    else: img.paste(STUDIO)
    T(d, (60, 300), "ON THIS DAY", F(28), GOLD, ease(t / 0.5))
    T(d, (60, 340), s["year"], F(160), WHITE, ease((t - 0.2) / 0.7), stroke=3)
    for k, ln in enumerate(wrap(s["text"], F(36), W - 120)[:6]):
        T(d, (60, 560 + k * 50), ln, F(36), WHITE, ease((t - 0.6 - 0.15 * k) / 0.6), stroke=2)

SEG = {"otd": seg_otd, "intro": seg_intro, "story": seg_story, "markets": seg_markets, "events": seg_events, "outro": seg_outro}

def render(si, t, tt):
    s = segs[si]
    img = Image.new("RGB", (W, H), INK)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    SEG[s["kind"]](img, d, s, t)
    subtitles(d, s, t)
    chrome(d, tt, s["kind"] not in ("intro", "outro"))
    return Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")

ff = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                       "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", OUT], stdin=subprocess.PIPE)
frames = int(math.ceil(TOTAL * FPS)); si = 0
for fi in range(frames):
    tt = fi / FPS
    while si < len(segs) - 1 and tt >= starts[si + 1]: si += 1
    t = tt - starts[si]
    frame = render(si, t, tt)
    if si > 0 and t < XF:                    # crossfade from the previous segment
        prev = render(si - 1, segs[si - 1]["dur"] + t, tt)
        frame = Image.blend(prev, frame, inout(t / XF))
    ff.stdin.write(frame.tobytes())
ff.stdin.close(); ff.wait()

# ---- music: soft documentary bed (pads + slow plucks), royalty-free, made here ---------------------
SR = 22050; N = int((TOTAL + 1) * SR)
try:
    import numpy as np
    out = np.zeros(N)
    def add(sig, at):
        a = int(at * SR); b = min(N, a + len(sig))
        if 0 <= a < N: out[a:b] += sig[:b - a]
    BPM = 76; BEAT = 60 / BPM
    prog = [(57, 60, 64), (53, 57, 60), (48, 52, 55), (55, 59, 62)]          # Am  F  C  G (midi)
    hz = lambda m: 440 * 2 ** ((m - 69) / 12)
    bar = BEAT * 4
    pdur = np.arange(int(bar * 2 * SR)) / SR
    env = np.minimum(1, pdur / 1.2) * np.minimum(1, (pdur[-1] - pdur) / 1.2)
    pk = np.arange(int(1.6 * SR)) / SR
    k = 0; at = 0.0
    while at < TOTAL + 1:
        ch = prog[k % 4]
        pad = sum(np.sin(2 * np.pi * hz(m) * pdur) + 0.3 * np.sin(2 * np.pi * hz(m) * 2.003 * pdur) for m in ch) * 0.045 * env
        add(pad, at)
        add(np.sin(2 * np.pi * hz(ch[0] - 24) * pdur) * 0.08 * env, at)          # low drone
        for b, m in enumerate([ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 12, ch[0] + 24, ch[2] + 12, ch[1] + 12, ch[2] + 12]):
            add((np.sin(2 * np.pi * hz(m) * pk) + 0.25 * np.sin(4 * np.pi * hz(m) * pk)) * np.exp(-pk * 3.2) * 0.07, at + b * BEAT)
        at += bar * 2; k += 1
    fade = np.ones(N); fl = int(2 * SR); fade[:fl] = np.linspace(0, 1, fl); fade[-fl:] = np.linspace(1, 0, fl)
    out = np.tanh(out * 1.1) * 0.85 * fade
    pcm = (np.clip(out, -1, 1) * 32767).astype("<i2").tobytes()
except ImportError:
    pcm = b"\x00\x00" * N
with wave.open(MUSIC, "wb") as wf:
    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(SR); wf.writeframes(pcm)
print(f"render: {frames} frames, {TOTAL:.1f} s")
