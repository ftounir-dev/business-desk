#!/usr/bin/env python3
"""Business Desk — renders the reel-style video brief (fast cuts on the beat, full-screen photos with punch zooms,
kinetic captions, big numbers) and its music bed (generated here: royalty-free beat + whooshes on every cut).
Usage: python3 render_video.py plan.json out_video.mp4 out_music.wav
"""
import json, math, random, subprocess, sys, wave
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

plan = json.load(open(sys.argv[1])); OUT, MUSIC = sys.argv[2], sys.argv[3]
W, H, FPS = 720, 1280, 25
BPM = 120; BEAT = 60 / BPM; CUT = BEAT * 4          # a new shot every 2 s (on the bar)
INK, GOLD, WHITE, GREEN, RED, MUTED = (8, 14, 24), (255, 200, 61), (255, 255, 255), (46, 230, 140), (255, 84, 84), (170, 182, 196)
ACCENTS = [(255, 200, 61), (61, 214, 255), (255, 107, 157), (140, 255, 120), (190, 150, 255)]
FB, FR = plan["fonts"]["bold"], plan["fonts"]["regular"]
_fc = {}
def F(size, bold=True):
    k = (max(1, int(size)), bold)
    if k not in _fc: _fc[k] = ImageFont.truetype(FB if bold else FR, k[0])
    return _fc[k]
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ease(x): x = clamp(x); return 1 - (1 - x) ** 3
def back(x):                       # overshoot "pop"
    x = clamp(x); c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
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

# ---- photos ------------------------------------------------------------------------------------
def cover(im, w, h):
    s = max(w / im.width, h / im.height)
    im = im.resize((max(w, int(im.width * s + 1)), max(h, int(im.height * s + 1))), Image.LANCZOS)
    l, t = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((l, t, l + w, t + h))
segs = plan["segments"]
for s in segs:
    s["photo"] = s["blur"] = None
    if s.get("img"):
        try:
            im = Image.open(s["img"]).convert("RGB")
            s["photo"] = ImageEnhance.Brightness(cover(im, int(W * 1.3), int(H * 1.3))).enhance(0.78)
            s["blur"] = ImageEnhance.Brightness(cover(im, W, H).filter(ImageFilter.GaussianBlur(28))).enhance(0.45)
        except Exception: pass
VIGN = Image.new("L", (W, H))
vd = ImageDraw.Draw(VIGN)
for y in range(H):
    k = y / H
    v = 0.55 * (1 - k / 0.25) if k < 0.25 else (0.85 * ((k - 0.45) / 0.55) ** 1.4 if k > 0.45 else 0)
    vd.line([(0, y), (W, y)], fill=int(255 * clamp(v)))
BLACK = Image.new("RGB", (W, H), (0, 0, 0))
def grad(c1, c2):
    g = Image.new("RGB", (W, H)); d = ImageDraw.Draw(g)
    for y in range(H):
        k = y / H; d.line([(0, y), (W, y)], fill=tuple(int(a * (1 - k) + b * k) for a, b in zip(c1, c2)))
    return g
BGS = [grad((20, 30, 60), (6, 10, 20)), grad((60, 20, 40), (10, 6, 16)), grad((10, 50, 60), (4, 12, 18)), grad((40, 30, 80), (8, 6, 20))]

starts, t = [], 0.0
for s in segs: starts.append(t); t += s["dur"]
TOTAL = t
# Cut points: every segment start, plus every bar inside a segment (not too close to its end)
cuts = []
for k, s in enumerate(segs):
    cuts.append(starts[k])
    n = 1
    while n * CUT < s["dur"] - 0.9: cuts.append(starts[k] + n * CUT); n += 1
cuts = sorted(set(round(c, 3) for c in cuts))

def photo_frame(s, t, shot, img):
    ph = s["photo"]
    if ph is None: img.paste(BGS[(s.get("i", 0) + shot) % 4]); return
    z = min(1.29, 1.0 + 0.10 * ease(t / 0.35) + 0.04 * t + 0.08 * (shot % 2))   # punch-in, then slow push
    cw, ch = int(W * 1.3 / z), int(H * 1.3 / z)
    ax = [0.5, 0.2, 0.8, 0.35][shot % 4]; ay = [0.5, 0.35, 0.6, 0.45][shot % 4]
    sx = random.Random(int(t * 25)).uniform(-5, 5) * max(0, 1 - t / 0.3)            # small shake on the punch
    ox = max(0, min(ph.width - cw, int((ph.width - cw) * ax + sx))); oy = max(0, min(ph.height - ch, int((ph.height - ch) * ay + sx)))
    img.paste(ph.crop((ox, oy, ox + cw, oy + ch)).resize((W, H), Image.BILINEAR))
    img.paste(BLACK, (0, 0), VIGN)

def big_lines(d, lines, font, y, t, col=WHITE, delay=0.0, per=0.09):
    """word-by-word pop-in, centered"""
    k = 0; sp = font.getlength(" ")
    for li, ln in enumerate(lines):
        words = ln.split()
        tw = sum(font.getlength(w) for w in words) + sp * (len(words) - 1)
        cx = (W - tw) / 2
        for w in words:
            p = (t - delay - k * per) / 0.22
            if p > 0:
                c = GOLD if any(ch.isdigit() for ch in w) else col
                T(d, (cx + font.getlength(w) / 2, y + li * font.size * 1.25 + font.size / 2), w, F(font.size * back(p)), c, ease(p * 2), "mm", stroke=4)
            cx += font.getlength(w) + sp; k += 1

def chip(d, x, y, label, bg, fg, a=1.0, size=24):
    f = F(size); w = f.getlength(label) + 30
    d.rounded_rectangle((x, y, x + w, y + size + 20), radius=(size + 20) // 2, fill=bg + (int(255 * clamp(a)),))
    T(d, (x + w / 2, y + (size + 20) / 2), label, f, fg, a, "mm")
    return w

# ---- shots -------------------------------------------------------------------------------------
def shot_intro(img, d, s, t, shot):
    img.paste(BGS[0])
    cx, cy = W / 2, 500
    for k in range(12):                       # rotating rays
        a = t * 0.6 + k * math.pi / 6
        d.polygon([(cx, cy), (cx + 1500 * math.cos(a), cy + 1500 * math.sin(a)), (cx + 1500 * math.cos(a + 0.13), cy + 1500 * math.sin(a + 0.13))], fill=GOLD + (16,))
    T(d, (W / 2, 300), plan["day_short"].upper(), F(30), GOLD, ease(t / 0.3), "mm")
    T(d, (W / 2, 470), "5", F(260 * back(t / 0.4)), GOLD, ease(t / 0.2), "mm", stroke=6)
    big_lines(d, ["THINGS TO", "KNOW TODAY"], F(70), 620, t, delay=0.25)
    if t > 1.0: chip(d, W / 2 - 122, 830, "BUSINESS DESK", GOLD, INK, ease((t - 1.0) / 0.3), 26)

def shot_story(img, d, s, t, shot):
    acc = ACCENTS[s["i"] % len(ACCENTS)]
    kind = s["shots"][shot % len(s["shots"])]
    if kind == "stat":
        img.paste(s["blur"] if s["blur"] is not None else BGS[1])
        T(d, (W / 2, 330), s["stat_label"].upper(), F(30), acc, ease(t / 0.3), "mm", stroke=3)
        f = F(min(170, 1150 / max(3, len(s["stat"]))) * back(t / 0.35))
        T(d, (W / 2, 520), s["stat"], f, WHITE, ease(t / 0.2), "mm", stroke=6)
        q = ease((t - 0.2) / 0.4)
        d.rectangle((W / 2 - 170 * q, 640, W / 2 + 170 * q, 650), fill=acc + (255,))
        return
    photo_frame(s, t, shot, img)
    if kind == "hook":
        p = back(t / 0.3)
        d.ellipse((50, 190, 50 + 96 * p, 190 + 96 * p), fill=acc + (255,))
        T(d, (50 + 48 * p, 190 + 48 * p), str(s["i"] + 1), F(56 * p), INK, 1, "mm")
        if t > 0.15: chip(d, 162, 214, s["cat"], (255, 255, 255), INK, ease((t - 0.15) / 0.25))
        big_lines(d, wrap(s["title"].upper(), F(62), W - 100)[:4], F(62), 330, t, delay=0.2, per=0.07)
    elif kind == "why":
        T(d, (W / 2, 260), "WHY IT MATTERS", F(32), acc, ease(t / 0.25), "mm", stroke=3)
        big_lines(d, wrap(s["impact"], F(46), W - 110)[:5], F(46), 320, t, delay=0.15, per=0.05)
    else:   # source shot
        T(d, (W / 2, 270), (s.get("source") or s["cat"]).upper(), F(36), acc, ease(t / 0.25), "mm", stroke=3)

def shot_markets(img, d, s, t, shot):
    m = s["tiles"][shot % len(s["tiles"])]
    up = (m.get("chg") or 0) >= 0; col = GREEN if up else RED
    img.paste(BGS[2 if up else 1])
    if t < 0.15: d.rectangle((0, 0, W, H), fill=col + (int(110 * (1 - t / 0.15)),))
    T(d, (W / 2, 250), "MARKETS", F(32), GOLD, 1, "mm", stroke=3)
    T(d, (W / 2, 345), m["label"], F(56), WHITE, ease(t / 0.2), "mm", stroke=3)
    c = ease(t / 0.9)
    v = (m["prev"] if m.get("prev") is not None else m["value"] * 0.97) * (1 - c) + m["value"] * c
    T(d, (W / 2, 505), m["fmt"].format(v), F(150 * back(t / 0.35)), WHITE, 1, "mm", stroke=6)
    if m.get("chg") is not None and t > 0.5:
        T(d, (W / 2, 665), ("▲ +" if up else "▼ ") + f"{m['chg']:.1f}%", F(80 * back((t - 0.5) / 0.3)), col, 1, "mm", stroke=4)
    ser = m.get("series") or []
    if len(ser) > 2:
        lo, hi = min(ser), max(ser); r = (hi - lo) or 1
        pts = [(80 + (W - 160) * k / (len(ser) - 1), 930 - 150 * (v - lo) / r) for k, v in enumerate(ser)]
        n = max(2, int(len(pts) * ease((t - 0.3) / 1.2)))
        d.line(pts[:n], fill=col + (255,), width=6, joint="curve")
        ex, ey = pts[n - 1]; d.ellipse((ex - 10, ey - 10, ex + 10, ey + 10), fill=col + (255,))

def shot_events(img, d, s, t, shot):
    e = s["events"][shot % len(s["events"])]
    img.paste(BGS[3])
    T(d, (W / 2, 250), "COMING UP", F(36), GOLD, 1, "mm", stroke=3)
    p = back(t / 0.35)
    d.rounded_rectangle((W / 2 - 150 * p, 330, W / 2 + 150 * p, 330 + 290 * p), radius=30, fill=GOLD + (255,))
    if p > 0.7:
        T(d, (W / 2, 440), e["d"], F(150), INK, 1, "mm")
        T(d, (W / 2, 565), e["m"], F(44), INK, 1, "mm")
    lines = wrap(e["text"].upper(), F(48), W - 110)[:3]
    big_lines(d, lines, F(48), 680, t, delay=0.3, per=0.06)
    if e.get("when"): T(d, (W / 2, 680 + len(lines) * 54 + 40), e["when"], F(30, False), MUTED, ease((t - 0.8) / 0.3), "mm")

def shot_outro(img, d, s, t, shot):
    img.paste(BGS[0])
    big_lines(d, ["THAT'S YOUR", "BRIEF."], F(84), 400, t, delay=0.05)
    p = back((t - 0.6) / 0.35)
    if t > 0.6:
        sc = 1 + 0.05 * math.sin(t * 6); bw, bh = 470 * sc * p, 96 * sc * p
        d.rounded_rectangle((W / 2 - bw / 2, 680 - bh / 2, W / 2 + bw / 2, 680 + bh / 2), radius=max(1, int(bh / 2)), fill=GOLD + (255,))
        T(d, (W / 2, 680), "OPEN BUSINESS DESK", F(34 * p), INK, 1, "mm")
    T(d, (W / 2, 790), "See you tomorrow, Rayan", F(30, False), MUTED, ease((t - 1.0) / 0.4), "mm")

SHOT = {"intro": shot_intro, "story": shot_story, "markets": shot_markets, "events": shot_events, "outro": shot_outro}

# ---- kinetic captions (2-3 words, current word on a gold block) ---------------------------------
def captions(d, s, t):
    words = s.get("words") or []
    if not words or s["kind"] in ("intro", "outro"): return
    cur = -1
    for k, w in enumerate(words):
        if w["t"] <= t + 0.03: cur = k
    if cur < 0 or t > words[-1]["t"] + words[-1]["d"] + 0.3: return
    g = s["groups"]; grp = next((x for x in g if x[0] <= cur <= x[1]), g[-1])
    ws = [words[k]["w"].upper() for k in range(grp[0], grp[1] + 1)]
    f = F(60); sp = f.getlength(" ")
    tw = sum(f.getlength(w) for w in ws) + sp * (len(ws) - 1)
    if tw > W - 70: f = F(60 * (W - 70) / tw); sp = f.getlength(" "); tw = sum(f.getlength(w) for w in ws) + sp * (len(ws) - 1)
    x = (W - tw) / 2; y = 1020
    pop = back((t - words[grp[0]]["t"]) / 0.18)
    for k, w in zip(range(grp[0], grp[1] + 1), ws):
        ww = f.getlength(w)
        if k == cur:
            d.rounded_rectangle((x - 10, y - f.size * 0.64, x + ww + 10, y + f.size * 0.64), radius=12, fill=GOLD + (255,))
            T(d, (x + ww / 2, y), w, F(f.size * (0.9 + 0.1 * pop)), INK, 1, "mm")
        else:
            T(d, (x + ww / 2, y), w, F(f.size * pop), WHITE, 1, "mm", stroke=5)
        x += ww + sp

def progress(d, si, t):
    n = len(segs); gap = 5; bw = (W - 36 - gap * (n - 1)) / n
    for k in range(n):
        x = 18 + k * (bw + gap)
        d.rounded_rectangle((x, 16, x + bw, 21), radius=3, fill=(255, 255, 255, 80))
        f = 1 if k < si else (clamp(t / segs[k]["dur"]) if k == si else 0)
        if f > 0: d.rounded_rectangle((x, 16, x + max(6, bw * f), 21), radius=3, fill=(255, 255, 255, 240))

# ---- render ------------------------------------------------------------------------------------
ff = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                       "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", OUT], stdin=subprocess.PIPE)
frames = int(math.ceil(TOTAL * FPS)); si = 0
for fi in range(frames):
    tt = fi / FPS
    while si < len(segs) - 1 and tt >= starts[si + 1]: si += 1
    s = segs[si]; t = tt - starts[si]
    ci = max(k for k, c in enumerate(cuts) if c <= tt + 1e-6)
    shot = sum(1 for c in cuts if starts[si] - 1e-6 <= c <= tt + 1e-6) - 1      # shot index within this segment
    st = tt - cuts[ci]                                                         # time since the last cut
    img = Image.new("RGB", (W, H), INK)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    SHOT[s["kind"]](img, d, s, st, shot)
    captions(d, s, t); progress(d, si, t)
    frame = Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")
    if st < 0.08:                                                              # white flash on every cut
        frame = Image.blend(frame, Image.new("RGB", (W, H), WHITE), 0.5 * (1 - st / 0.08))
    ff.stdin.write(frame.tobytes())
ff.stdin.close(); ff.wait()

# ---- music: a royalty-free beat made here, plus a whoosh on every cut ---------------------------
SR = 22050; N = int((TOTAL + 0.5) * SR)
try:
    import numpy as np
    out = np.zeros(N)
    def add(sig, at):
        a = int(at * SR); b = min(N, a + len(sig))
        if 0 <= a < N: out[a:b] += sig[:b - a]
    kd = np.arange(int(0.28 * SR)) / SR
    kick = np.sin(2 * np.pi * np.cumsum(45 + 90 * np.exp(-kd * 30)) / SR) * np.exp(-kd * 11) * 0.9
    rng = np.random.default_rng(7)
    hd = np.arange(int(0.06 * SR)) / SR; hat = np.diff(rng.standard_normal(len(hd) + 1)) * np.exp(-hd * 70) * 0.12
    sd = np.arange(int(0.18 * SR)) / SR; snare = (rng.standard_normal(len(sd)) * 0.35 + np.sin(2 * np.pi * 190 * sd) * 0.3) * np.exp(-sd * 22)
    roots = [55.0, 43.65, 65.41, 49.0]            # A1  F1  C2  G1
    bd = np.arange(int(BEAT * SR)) / SR
    pd = np.arange(int(BEAT * 8 * SR)) / SR; env = np.minimum(1, pd / 0.4) * np.minimum(1, (pd[-1] - pd) / 0.4)
    for b in range(int(TOTAL / BEAT) + 2):
        at = b * BEAT; f0 = roots[(b // 8) % 4]
        add(kick, at); add(hat, at + BEAT / 2)
        if b % 2 == 1: add(snare, at)
        add((np.sin(2 * np.pi * f0 * bd) + 0.4 * np.sin(2 * np.pi * 2 * f0 * bd)) * np.exp(-bd * 4) * 0.35, at)
        if b % 8 == 0: add(sum(np.sin(2 * np.pi * f0 * m * pd) for m in (4, 5, 6)) * 0.035 * env, at)
    wd = np.arange(int(0.4 * SR)) / SR
    noise = rng.standard_normal(len(wd)); sm = np.convolve(noise, np.ones(6) / 6, mode="same")
    whoosh = (noise - sm) * np.sin(np.pi * wd / wd[-1]) ** 2 * 0.25
    for c in cuts[1:]: add(whoosh, max(0, c - 0.2))
    out = np.tanh(out * 1.2) * 0.8
    pcm = (np.clip(out, -1, 1) * 32767).astype("<i2").tobytes()
except ImportError:
    pcm = b"\x00\x00" * N                           # no numpy: silent bed, the voice still plays
with wave.open(MUSIC, "wb") as wf:
    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(SR); wf.writeframes(pcm)
print(f"render: {frames} frames, {TOTAL:.1f} s, {len(cuts)} cuts")
