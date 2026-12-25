#!/usr/bin/env python3
"""Business Desk — renders the video report as a 16:9 TV news bulletin: opening titles, studio shots with the
story on the big screen, full-screen reports with broadcast lower-thirds, logo stinger wipes, a channel bug,
a full-width markets ticker, data-desk and week-ahead graphics, and a soft news music bed (generated here).
Usage: python3 render_tv.py plan.json out_video.mp4 out_music.wav
"""
import subprocess, json, math, re, sys, wave
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

plan = json.load(open(sys.argv[1])); OUT, MUSIC = sys.argv[2], sys.argv[3]
W, H, FPS = 1280, 720, 25
# House style (financial TV): near-black graphite, one amber accent, white condensed type, green/red only for moves
NAVY, BLUE, RED, WHITE, INK, GOLD, GREEN, DOWN, MUTED = (9, 16, 38), (22, 34, 70), (255, 122, 0), (255, 255, 255), (8, 9, 12), (255, 168, 38), (24, 205, 120), (255, 76, 76), (150, 158, 172)
AMBER = RED
FB, FR = plan["fonts"]["bold"], plan["fonts"]["regular"]
_fc = {}
import os
OSW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "fonts", "Oswald.ttf")
def F(size, bold=True, head=None):
    """body text in the regular sans; big bold type (titles, figures) in a condensed news face"""
    head = (bold and size >= 30) if head is None else head
    k = (max(1, int(size)), bold, head)
    if k not in _fc:
        f = None
        if head and os.path.exists(OSW):
            try:
                f = ImageFont.truetype(OSW, k[0])
                try: f.set_variation_by_name("SemiBold")
                except Exception:
                    try: f.set_variation_by_name(b"SemiBold")
                    except Exception: pass
            except Exception: f = None
        _fc[k] = f or ImageFont.truetype(FB if bold else FR, k[0])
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

# ---- backgrounds ---------------------------------------------------------------------------------
def studio_bg(WW=W):
    """deep midnight blue, an amber light low left and an electric-blue light high right, fine terminal grid"""
    g = Image.new("RGB", (WW, H)); d = ImageDraw.Draw(g)
    for y in range(H):
        k = y / H; d.line([(0, y), (WW, y)], fill=(int(15 - 8 * k), int(24 - 15 * k), int(56 - 36 * k)))
    for box, col, a in [((-WW * 0.25, H * 0.55, WW * 0.75, H * 1.6), (255, 120, 0), 85), ((WW * 0.45, -H * 0.7, WW * 1.3, H * 0.55), (0, 120, 255), 70)]:
        m = Image.new("L", (WW, H)); ImageDraw.Draw(m).ellipse(box, fill=a); m = m.filter(ImageFilter.GaussianBlur(110))
        g.paste(Image.new("RGB", (WW, H), col), (0, 0), m)
    d = ImageDraw.Draw(g)
    for x in range(0, WW, 64): d.line([(x, 0), (x, H)], fill=(30, 44, 80))
    for y in range(0, H, 64): d.line([(0, y), (WW, y)], fill=(30, 44, 80))
    return g
STUDIO = studio_bg()
WIDE = studio_bg(W + 380)
ORB = Image.new("L", (520, 520)); _od = ImageDraw.Draw(ORB)
for r in range(260, 0, -4): _od.ellipse((260 - r, 260 - r, 260 + r, 260 + r), fill=int(70 * (1 - r / 260) ** 1.6))
ORB_C = Image.new("RGB", (520, 520), (40, 120, 255)); ORB_G = Image.new("RGB", (520, 520), (200, 100, 10))
VIG = Image.new("L", (W, H)); _vd = ImageDraw.Draw(VIG)
for k in range(60): _vd.rectangle((k * 3, k * 2, W - k * 3, H - k * 2), outline=int(150 * (1 - k / 60) ** 2))
VIG = VIG.filter(ImageFilter.GaussianBlur(30))
NOW = {"tt": 0.0}
def studio(img):
    """moving studio: the backdrop drifts slowly and two soft lights float across it"""
    tt = NOW["tt"]; ox = int(190 + 185 * math.sin(tt * 0.11))
    img.paste(WIDE.crop((ox, 0, ox + W, H)))
    img.paste(ORB_C, (int(W * 0.65 + 260 * math.sin(tt * 0.23)) - 260, int(140 + 60 * math.cos(tt * 0.17)) - 260), ORB)
    img.paste(ORB_G, (int(W * 0.25 + 220 * math.cos(tt * 0.19)) - 260, int(520 + 50 * math.sin(tt * 0.29)) - 260), ORB)
SHADE = Image.new("L", (W, H)); sd = ImageDraw.Draw(SHADE)
for y in range(H):
    k = y / H; sd.line([(0, y), (W, y)], fill=int(255 * clamp(0.75 * ((k - 0.55) / 0.45) ** 1.3 if k > 0.55 else 0)))
BLACK = Image.new("RGB", (W, H), (0, 0, 0))

segs = plan["segments"]
for s in segs:
    s["photo"] = s["panel"] = None
    if s.get("img"):
        try:
            im = Image.open(s["img"]).convert("RGB")
            s["photo"] = ImageEnhance.Color(cover(im, int(W * 1.2), int(H * 1.2))).enhance(0.95)
            s["panel"] = cover(im, 620, 350)
            if s["kind"] == "otd":
                g = s["photo"].convert("L")
                s["photo"] = ImageEnhance.Brightness(Image.merge("RGB", [g.point(lambda v: min(255, int(v * 1.07))), g.point(lambda v: int(v * 0.92)), g.point(lambda v: int(v * 0.72))])).enhance(0.6)
        except Exception: pass
starts, t = [], 0.0
for s in segs: starts.append(t); t += s["dur"]
TOTAL = t

# ---- broadcast graphics ---------------------------------------------------------------------------
def bug(d, show=True):
    if not show: return
    d.rectangle((40, 32, 252, 66), fill=AMBER + (255,))
    T(d, (54, 49), "BUSINESS DESK", F(22, True, True), INK, 1, "lm")
    T(d, (40, 82), plan.get("edition_label", "MORNING EDITION"), F(13), GOLD, 1, "lm")
    T(d, (W - 40, 46), plan["day_short"].upper(), F(20, True, True), WHITE, 0.95, "ra")
    T(d, (W - 40, 72), plan.get("time_label", "08:30 BRAZZAVILLE"), F(13), MUTED, 0.95, "ra")

TICK = "     ▪     ".join(plan.get("ticker") or []) + "     ▪     "
TW = F(20, False).getlength(TICK) or 1
def ticker(d, tt):
    if not plan.get("ticker"): return
    y = H - 40
    d.rectangle((0, y, W, H), fill=(6, 7, 10, 250)); d.line([(0, y), (W, y)], fill=AMBER + (255,), width=2)
    off = (tt * 90) % TW; x = 170 - off
    while x < W: T(d, (x, y + 20), TICK, F(20, False), WHITE, 1, "lm"); x += TW
    d.rectangle((0, y, 160, H), fill=AMBER + (255,))
    T(d, (80, y + 20), "MARKETS", F(18), INK, 1, "mm")

CAP = {"y": H - 92}
CATC = {"CONGO": (24, 205, 120), "CEMAC": (0, 196, 214), "AFRICA": (24, 205, 120), "WORLD": (80, 150, 255), "LEBANON": (255, 84, 96), "TECH": (160, 120, 255), "TREASURY": (255, 168, 38), "FMCG": (255, 168, 38), "MARKETS": (255, 122, 0), "ARCHIVE": (190, 170, 130)}
def kc(k): return CATC.get(str(k or "").split()[0].upper(), AMBER)
def lower_third(d, kicker, title, sub, t, t0=0.4):
    f = F(38); lines = wrap(title, f, 1000)[:2]
    y0 = H - 40 - 22 - 30 - len(lines) * 46 - 10
    CAP["y"] = y0 - 34 - 58
    a = ease((t - t0) / 0.5)
    if a <= 0: return
    w = 1100 * a
    d.rectangle((60, y0 - 30, 60 + w, y0 + 10 + len(lines) * 46 + 30), fill=(6, 7, 10, 215))
    d.rectangle((60, y0 - 30, 66, y0 + 10 + len(lines) * 46 + 30), fill=kc(kicker) + (255,))
    T(d, (84, y0 - 15), kicker, F(16), kc(kicker), ease((t - t0 - 0.15) / 0.3), "lm")
    for k, ln in enumerate(lines): T(d, (84, y0 + 4 + k * 46), ln, f, WHITE, ease((t - t0 - 0.25 - 0.08 * k) / 0.35))
    if sub: T(d, (84, y0 + 10 + len(lines) * 46 + 14), sub, F(16, False), MUTED, ease((t - t0 - 0.4) / 0.3), "lm")

def captions(d, s, t):
    words = s.get("words") or []
    if not words: return
    cur = -1
    for k, w in enumerate(words):
        if w["t"] <= t + 0.05: cur = k
    if cur < 0 or t > words[-1]["t"] + words[-1]["d"] + 0.5: return
    g = next((x for x in s["groups"] if x[0] <= cur <= x[1]), s["groups"][-1])
    ws = [words[k]["w"] for k in range(g[0], g[1] + 1)]
    txt = " ".join(ws)
    f = F(25); tw = f.getlength(txt)
    if tw > W - 200: f = F(25 * (W - 200) / tw); tw = f.getlength(txt)
    y = CAP["y"]
    d.rectangle(((W - tw) / 2 - 18, y - 6, (W + tw) / 2 + 18, y + 36), fill=(0, 0, 0, 190))
    x = (W - tw) / 2
    for k, w in enumerate(ws):
        idx = g[0] + k
        col = GOLD if idx == cur else (WHITE if idx < cur else (215, 222, 235))
        T(d, (x, y + 15), w, f, col, 1, "lm"); x += f.getlength(w + " ")

def stinger(d, x):
    """cut: an amber panel wipes across with the wordmark; x in [0,1]"""
    if not (0 <= x <= 1): return
    p = inout(x); cx = -260 + (W + 520) * p
    d.rectangle((cx - 260, 0, cx + 260, H), fill=AMBER + (255,))
    d.rectangle((cx + 260, 0, cx + 268, H), fill=INK + (255,))
    T(d, (cx, H / 2), "BUSINESS DESK", F(44, True, True), INK, 1, "mm")

# ---- segments ------------------------------------------------------------------------------------
def seg_intro(img, d, s, t):
    hook = next((g for g in segs if g["kind"] == "story" and g.get("stat")), None)
    H0 = 2.6 if hook and s["dur"] > 5 else 0
    if t < H0:   # cold open: the day's biggest figure, before the logo
        stat_beat(img, d, hook, t); return
    seg_intro_card(img, d, s, t - H0)

def seg_intro_card(img, d, s, t):
    studio(img)
    w = 640 * ease((t - 0.2) / 0.6)
    d.rectangle((W / 2 - w / 2, 300, W / 2 + w / 2, 306), fill=AMBER + (255,))
    a = ease((t - 0.45) / 0.5)
    T(d, (W / 2, 250 + 16 * (1 - a)), "BUSINESS DESK", F(96, True, True), WHITE, a, "mm")
    T(d, (W / 2, 348), plan.get("edition_label", "MORNING EDITION"), F(24), AMBER, ease((t - 0.9) / 0.5), "mm")
    T(d, (W / 2, 420), plan["day"].upper(), F(26, True, True), WHITE, ease((t - 1.2) / 0.5), "mm")
    tz = plan.get("teasers") or []
    if tz:   # what's coming: three headlines to pull you in
        T(d, (W / 2, 478), "IN THIS EDITION", F(15), MUTED, ease((t - 1.4) / 0.4), "mm")
        for k, h in enumerate(tz[:3]):
            a2 = ease((t - 1.6 - 0.35 * k) / 0.4); y = 512 + k * 40
            if a2 <= 0: continue
            hw = min(900, F(24, True, True).getlength(h)); x = W / 2 - hw / 2
            d.rectangle((x - 22, y - 7, x - 14, y + 1), fill=AMBER + (int(255 * a2),))
            T(d, (x + 20 * (1 - a2), y - 3), h, F(24, True, True), WHITE, a2, "lm")
    else:
        T(d, (W / 2, 470), "CONGO  ·  CEMAC  ·  WORLD ECONOMY  ·  LEBANON  ·  MARKETS", F(17), MUTED, ease((t - 1.5) / 0.5), "mm")
        T(d, (W / 2, 560), "KNOW FIRST.", F(22, True, True), AMBER, ease((t - 1.9) / 0.5), "mm")

def studio_shot(img, d, s, t):
    """the anchor shot: story on the studio's big screen, headline beside it"""
    studio(img)
    a = ease(t / 0.6)
    x0, y0 = 600, 130
    if s["panel"] is not None:
        glow = Image.new("RGBA", (680, 410), (60, 140, 255, int(70 * a)))
        img.paste(glow.convert("RGB"), (x0 - 30, y0 - 30), glow.split()[3].point(lambda v: v))
        z = 1 + 0.05 * t
        p = s["panel"].resize((int(620 * z), int(350 * z)))
        img.paste(p.crop((0, 0, 620, 350)), (x0, y0))
        d.rectangle((x0, y0, x0 + 620, y0 + 350), outline=(120, 170, 255, 255), width=3)
    else:
        d.rectangle((x0, y0, x0 + 620, y0 + 350), fill=BLUE + (200,))
        T(d, (x0 + 310, y0 + 175), s.get("kicker", ""), F(60), WHITE, 0.6, "mm")
    d.rectangle((60, 170, 66, 170 + 230 * a), fill=RED + (255,))
    T(d, (84, 168), s.get("kicker", ""), F(22), GOLD, a)
    wi = 0
    for k, ln in enumerate(wrap(s["title"], F(40), 480)[:4]):
        x = 84
        for w in ln.split():
            a2 = ease((t - 0.25 - 0.07 * wi) / 0.35); wi += 1
            T(d, (x, 205 + k * 52 + 14 * (1 - a2)), w, F(40), WHITE, a2); x += F(40).getlength(w + " ")
    if s.get("location"): T(d, (84, 205 + min(4, len(wrap(s["title"], F(40), 480))) * 52 + 16), "● " + s["location"].upper(), F(18), MUTED, ease((t - 0.8) / 0.5))

class Clip:
    """real video footage, read frame by frame from ffmpeg (loops if the clip is shorter than the story)"""
    def __init__(self, path): self.path = path; self.p = None
    def _open(self):
        self.p = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-i", self.path, "-vf", f"scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    def frame(self):
        for _ in range(2):
            if self.p is None: self._open()
            b = self.p.stdout.read(W * H * 3)
            if len(b) == W * H * 3: return Image.frombytes("RGB", (W, H), b)
            self.p.kill(); self.p = None
        return None
CLIPS = {}

def report_shot(img, d, s, t, t0):
    ph = s["photo"]
    fr = None
    if s.get("clip"):
        c = CLIPS.get(id(s))
        if c is None: c = CLIPS[id(s)] = Clip(s["clip"])
        fr = c.frame()
    if fr is not None:
        img.paste(fr); img.paste(BLACK, (0, 0), SHADE); img.paste(BLACK, (0, 0), VIG)
    elif ph is not None:
        u = (t - t0) / max(1, s["dur"] - t0); k = s.get("i", 0)
        z = 1.0 + (0.12 * inout(u) if k % 2 == 0 else 0.12 * (1 - inout(u)))
        cw, ch = int(ph.width / z), int(ph.height / z)
        dx = 0.3 + 0.4 * inout(u) if k % 3 != 1 else 0.7 - 0.4 * inout(u)
        ox, oy = int((ph.width - cw) * dx), int((ph.height - ch) * 0.45)
        img.paste(ph.crop((ox, oy, ox + cw, oy + ch)).resize((W, H), Image.BILINEAR))
        img.paste(BLACK, (0, 0), SHADE); img.paste(BLACK, (0, 0), VIG)
    else:
        studio(img)
        word = (s.get("kicker") or "NEWS").split()[0]
        drift = 40 * math.sin((t - t0) * 0.25)
        T(d, (W / 2 + drift, 300), word, F(230, True, True), AMBER, 0.07, "mm")
    sub = " · ".join(x for x in [s.get("location", ""), s.get("source", "")] if x)
    lower_third(d, s.get("kicker", ""), s["title"], sub, t - t0)

def why_card(d, s, t, t0):
    if not s.get("why"): return
    st = t0 + (s["dur"] - t0) * (0.5 if s.get("stat") else 0.3)
    a = ease((t - st) / 0.5) * (1 - ease((t - s["dur"] + 0.7) / 0.4))
    if a <= 0: return
    lines = wrap(s["why"], F(22, False), 380)[:4]
    x = W - 60 - 440 * a; h = 58 + len(lines) * 30
    c = kc(s.get("kicker"))
    d.rectangle((x, 120, x + 440, 120 + h), fill=(8, 14, 34, int(232 * a)))
    d.rectangle((x, 120, x + 6, 120 + h), fill=c + (int(255 * a),))
    T(d, (x + 26, 140), "WHY IT MATTERS", F(16), c, a)
    for k, ln in enumerate(lines): T(d, (x + 26, 172 + k * 30), ln, F(22, False), WHITE, ease((t - st - 0.2 - 0.12 * k) / 0.4) * a)

# ---- a story is cut into beats, a new picture every few seconds -----------------------------------
def beats(s):
    """(start, kind) list: studio headline, report pictures, full-screen key figure, full-screen why"""
    dur = s["dur"]; t0 = min(3.6, dur * 0.28); R = dur - t0
    st, wy = bool(s.get("stat")), bool(s.get("why"))
    if st and wy: return [(0, "studio"), (t0, "report"), (t0 + R * 0.38, "stat"), (t0 + R * 0.62, "why")]
    if st: return [(0, "studio"), (t0, "report"), (t0 + R * 0.55, "stat")]
    if wy: return [(0, "studio"), (t0, "report"), (t0 + R * 0.55, "why")]
    return [(0, "studio"), (t0, "report")]

NUM = re.compile(r"[-+]?\d[\d,]*(?:\.\d+)?")
def count_up(text, q):
    """the first number in text rolls up from zero"""
    m = NUM.search(text or "")
    if not m or q >= 1: return text
    raw = m.group(0); dec = len(raw.split(".")[1]) if "." in raw else 0
    v = float(raw.replace(",", "")) * ease(q)
    shown = f"{v:,.{dec}f}" if "," in raw else f"{v:.{dec}f}"
    return text[:m.start()] + shown + text[m.end():]

def deep(c, k=0.35): return tuple(int(v * k) for v in c)

BLURS = {}
def blurred(s):
    b = BLURS.get(id(s))
    if b is None:
        ph = s.get("photo")
        b = BLURS[id(s)] = (ph.resize((W // 4, H // 4)).filter(ImageFilter.GaussianBlur(6)).resize((W, H), Image.BILINEAR) if ph is not None else False)
    return b or None

def color_field(img, d, s, t):
    """when a story has no picture: its section color, moving diagonal bands, the section word large"""
    c = kc(s.get("kicker"))
    img.paste(deep(c, 0.22), (0, 0, W, H))
    off = (t * 60) % 160
    for k in range(-2, 14):
        x = k * 160 - off
        d.polygon([(x, H), (x + 80, H), (x + 80 + 420, 0), (x + 420, 0)], fill=c + (26,))
    word = (s.get("kicker") or "NEWS").split()[0]
    T(d, (W / 2 + 30 * math.sin(t * 0.4), 300), word, F(240, True, True), c, 0.14, "mm")

def stat_beat(img, d, s, u):
    """full screen: the key figure rolls up, big, on the story's color"""
    c = kc(s.get("kicker")); a = ease(u / 0.35)
    bg = blurred(s)
    if bg is not None: img.paste(bg)
    else: img.paste(deep(c, 0.25), (0, 0, W, H))
    slab = Image.new("RGBA", (W, H), deep(c, 0.45) + (int(215 * a),)); img.paste(slab.convert("RGB"), (int(W * (1 - a)), 0), slab)
    d.rectangle((90, 210, 98, 210 + 260 * a), fill=c + (255,))
    T(d, (122, 214), "KEY FIGURE", F(22), c, a)
    txt = count_up(s["stat"], (u - 0.2) / 1.4)
    size = min(150, int(1050 / max(4, len(s["stat"]))))
    T(d, (118 + 30 * (1 - a), 250), txt, F(size, True, True), WHITE, a)
    for k, ln in enumerate(wrap(s["title"], F(30, False), 980)[:2]):
        T(d, (122, 270 + size * 1.15 + k * 40), ln, F(30, False), (225, 230, 240), ease((u - 0.5 - 0.15 * k) / 0.4))

def why_beat(img, d, s, u):
    """full screen: why it matters, line by line"""
    c = kc(s.get("kicker")); a = ease(u / 0.35)
    bg = blurred(s)
    if bg is not None: img.paste(bg); img.paste(BLACK, (0, 0), SHADE)
    else: studio(img)
    d.rectangle((0, 0, W, H), fill=(6, 10, 26, int(170 * a)))
    d.rectangle((90, 180, 96, 180 + 300 * a), fill=c + (255,))
    T(d, (118, 182), "WHY IT MATTERS", F(22), c, a)
    for k, ln in enumerate(wrap(s["why"], F(44), 1000)[:5]):
        T(d, (118, 228 + k * 58 + 12 * (1 - ease((u - 0.25 - 0.22 * k) / 0.4))), ln, F(44), WHITE, ease((u - 0.25 - 0.22 * k) / 0.4))
    T(d, (118, 560), s["title"][:90], F(20, False), MUTED, ease((u - 0.8) / 0.4))

def seg_story(img, d, s, t):
    B = beats(s); k = max((i for i, (st, _) in enumerate(B) if t >= st), default=0); st, kind = B[k]; u = t - st
    if kind == "studio" and s.get("section") and t < 1.3:   # a new part of the world: its name, full screen
        c = kc(s.get("kicker")); img.paste(deep(c, 0.3), (0, 0, W, H)); a = ease(t / 0.3)
        name = {"WORLD": "WORLD ECONOMY"}.get(s.get("kicker", ""), s.get("kicker", ""))
        d.rectangle((W / 2 - 260 * a, 392, W / 2 + 260 * a, 398), fill=c + (255,))
        T(d, (W / 2, 330 + 20 * (1 - a)), name, F(110, True, True), WHITE, a, "mm")
        return
    if kind == "studio": studio_shot(img, d, s, t)
    elif kind == "report":
        if s.get("photo") is None and not s.get("clip"):
            color_field(img, d, s, t); sub = " · ".join(x for x in [s.get("location", ""), s.get("source", "")] if x)
            lower_third(d, s.get("kicker", ""), s["title"], sub, u)
        else: report_shot(img, d, s, t, st)
    elif kind == "stat": stat_beat(img, d, s, u)
    else: why_beat(img, d, s, u)
    # a quick light sweep on each cut inside the story
    if k > 0 and u < 0.18:
        x = int(W * (u / 0.18)); d.rectangle((x - 120, 0, x, H), fill=(255, 255, 255, int(60 * (1 - u / 0.18))))

def seg_markets(img, d, s, t):
    studio(img)
    T(d, (60, 120), "MARKETS", F(20), GOLD, ease(t / 0.4))
    T(d, (60, 146), "The numbers this evening" if "EVENING" in plan.get("edition_label", "") else ("The numbers of the week" if "WEEK" in plan.get("edition_label", "") else "The numbers this morning"), F(40), WHITE, ease(t / 0.5))
    ser = s.get("chart") or []
    x0, y0, cw, ch = 60, 220, 640, 380
    d.rectangle((x0, y0, x0 + cw, y0 + ch), fill=NAVY + (220,))
    T(d, (x0 + 20, y0 + 16), s.get("chart_label", ""), F(20, False), MUTED)
    if len(ser) > 2:
        lo, hi = min(ser), max(ser); r = (hi - lo) or 1
        pts = [(x0 + 30 + (cw - 60) * k / (len(ser) - 1), y0 + 70 + (ch - 110) * (1 - (v - lo) / r)) for k, v in enumerate(ser)]
        q = inout((t - 0.5) / 3.0); n = max(2, int(len(pts) * q))
        if q > 0:
            d.polygon(pts[:n] + [(pts[n - 1][0], y0 + ch - 20), (pts[0][0], y0 + ch - 20)], fill=GOLD + (40,))
            d.line(pts[:n], fill=GOLD + (255,), width=4, joint="curve")
            ex, ey = pts[n - 1]; d.ellipse((ex - 7, ey - 7, ex + 7, ey + 7), fill=GOLD + (255,))
            if q >= 1: T(d, (ex - 6, ey - 40), s.get("chart_last", ""), F(26), WHITE, ease((t - 3.5) / 0.4), "ra")
    for k, m in enumerate(s["tiles"][:4]):
        a = ease((t - 0.8 - 0.4 * k) / 0.5)
        if a <= 0: continue
        y = 220 + k * 97; x = 730 + 40 * (1 - a)
        d.rectangle((x, y, W - 60, y + 85), fill=NAVY + (int(225 * a),))
        d.rectangle((x, y, x + 6, y + 85), fill=GOLD + (int(255 * a),))
        T(d, (x + 22, y + 42), m["label"], F(22, False), MUTED, a, "lm")
        T(d, (x + 330, y + 42), m["fmt"].format(m["value"]), F(30), WHITE, a, "rm")
        if m.get("chg") is not None:
            up = m["chg"] >= 0
            T(d, (W - 80, y + 42), ("▲ +" if up else "▼ ") + f"{m['chg']:.1f}%", F(24), GREEN if up else DOWN, a, "rm")

def seg_drivers(img, d, s, t):
    """why the euro, gold and oil moved: one card each, lit up as the voice reaches it"""
    studio(img)
    T(d, (60, 120), "MARKETS", F(20), GOLD, ease(t / 0.4))
    T(d, (60, 146), "Why the moves", F(40), WHITE, ease(t / 0.5))
    dr = s["drivers"]; n = len(dr); part = s["dur"] / max(1, n)
    for k, m in enumerate(dr):
        a = ease((t - 0.4 - 0.3 * k) / 0.5)
        if a <= 0: continue
        ats = [m2.get("at") for m2 in dr]
        if all(x2 is not None for x2 in ats): cur = max([j for j, x2 in enumerate(ats) if t >= x2 - 0.15] or [0])
        else: cur = min(n - 1, int(t / part))
        y = 225 + k * 128; x = 60 + 40 * (1 - a); on = cur == k
        d.rectangle((x, y, W - 60, y + 112), fill=NAVY + (int((245 if on else 200) * a),))
        d.rectangle((x, y, x + 8, y + 112), fill=(GOLD if on else MUTED) + (int(255 * a),))
        T(d, (x + 28, y + 30), m["label"], F(22), GOLD if on else MUTED, a, "lm")
        T(d, (x + 330, y + 30), m["fmt"].format(m["value"]), F(30), WHITE, a, "rm")
        if m.get("chg") is not None:
            up = m["chg"] >= 0
            T(d, (x + 470, y + 30), ("▲ +" if up else "▼ ") + f"{m['chg']:.1f}%", F(24), GREEN if up else DOWN, a, "rm")
        for j, ln in enumerate(wrap(m["why"][0].upper() + m["why"][1:], F(23, False), W - 220)[:2]):
            T(d, (x + 28, y + 68 + j * 28), ln, F(23, False), WHITE if on else (200, 208, 222), a, "lm")

def seg_oils(img, d, s, t):
    """edible oils: palm, sunflower, soybean, US dollars a tonne"""
    studio(img)
    T(d, (60, 120), "FOOD COMMODITIES", F(20), GOLD, ease(t / 0.4))
    T(d, (60, 146), "Edible oils · US$ per tonne", F(40), WHITE, ease(t / 0.5))
    oils = s["oils"]; n = len(oils); cw = (W - 120 - 30 * (n - 1)) / max(1, n)
    for k, o in enumerate(oils):
        a = ease((t - 0.5 - 0.35 * k) / 0.5)
        if a <= 0: continue
        x = 60 + k * (cw + 30); y = 240 + 40 * (1 - a)
        d.rectangle((x, y, x + cw, y + 330), fill=NAVY + (int(230 * a),))
        d.rectangle((x, y, x + cw, y + 6), fill=GOLD + (int(255 * a),))
        T(d, (x + 24, y + 40), o["label"].upper(), F(22), GOLD, a, "lm")
        T(d, (x + 24, y + 110), f"{o['value']:,.0f}", F(64), WHITE, a, "lm")
        if o.get("chg") is not None:
            c = o["chg"]
            if abs(c) < 0.05: T(d, (x + 24, y + 175), "● unchanged", F(28), MUTED, a, "lm")
            else: T(d, (x + 24, y + 175), ("▲ +" if c > 0 else "▼ ") + f"{c:.1f}%", F(28), GREEN if c > 0 else DOWN, a, "lm")
        ser = o.get("series") or []
        if len(ser) > 2:
            lo, hi = min(ser), max(ser); r = (hi - lo) or 1
            q = inout((t - 0.8 - 0.35 * k) / 2.0); m2 = max(2, int(len(ser) * q))
            pts = [(x + 24 + (cw - 48) * j / (len(ser) - 1), y + 300 - 80 * (v - lo) / r) for j, v in enumerate(ser)]
            if q > 0: d.line(pts[:m2], fill=GOLD + (int(255 * a),), width=3, joint="curve")
            T(d, (x + 24, y + 214), "last 30 days", F(16, False), MUTED, a, "lm")

def seg_events(img, d, s, t):
    studio(img)
    T(d, (60, 120), "THE WEEK AHEAD", F(20), GOLD, ease(t / 0.4))
    T(d, (60, 146), "On the calendar", F(40), WHITE, ease(t / 0.5))
    ev = s["events"][:3]; n = len(ev); cw = (W - 120 - 30 * (n - 1)) / max(1, n)
    for k, e in enumerate(ev):
        a = ease((t - 0.5 - 0.6 * k) / 0.5)
        if a <= 0: continue
        x = 60 + k * (cw + 30); y = 230 + 40 * (1 - a)
        d.rectangle((x, y, x + cw, y + 340), fill=NAVY + (int(225 * a),))
        d.rectangle((x, y, x + cw, y + 120), fill=BLUE + (int(240 * a),)); d.rectangle((x, y, x + cw, y + 5), fill=AMBER + (int(255 * a),))
        T(d, (x + 24, y + 60), e["d"], F(66), AMBER, a, "lm")
        T(d, (x + 24 + F(66).getlength(e["d"]) + 14, y + 60), e["m"], F(28), WHITE, a, "lm")
        for j, ln in enumerate(wrap(e["text"], F(26), cw - 48)[:5]): T(d, (x + 24, y + 145 + j * 36), ln, F(26), WHITE, a)
        if e.get("when"): T(d, (x + 24, y + 305), e["when"], F(18, False), MUTED, a)

def seg_otd(img, d, s, t):
    if s["photo"] is not None:
        ph = s["photo"]; z = 1 + 0.08 * inout(t / s["dur"]); cw, ch = int(ph.width / z), int(ph.height / z)
        img.paste(ph.crop(((ph.width - cw) // 2, (ph.height - ch) // 2, (ph.width - cw) // 2 + cw, (ph.height - ch) // 2 + ch)).resize((W, H), Image.BILINEAR))
        img.paste(BLACK, (0, 0), SHADE)
    else: studio(img)
    T(d, (60, 140), "ON THIS DAY", F(22), GOLD, ease(t / 0.5), stroke=2)
    T(d, (60, 170), s["year"], F(120), WHITE, ease((t - 0.2) / 0.6), stroke=3)
    lower_third(d, "ARCHIVE", s["text"], "", t, 0.8)

def seg_outro(img, d, s, t):
    studio(img)
    a = ease(t / 0.6)
    w = 560 * ease((t - 0.1) / 0.6)
    T(d, (W / 2, 280 + 14 * (1 - a)), "BUSINESS DESK", F(80, True, True), WHITE, a, "mm")
    d.rectangle((W / 2 - w / 2, 330, W / 2 + w / 2, 335), fill=AMBER + (255,))
    T(d, (W / 2, 372), plan.get("next", "Back tomorrow at 08:30").upper(), F(22), AMBER, ease((t - 0.4) / 0.5), "mm")
    T(d, (W / 2, 440), "Every story, chart and the full analysis in the app", F(20, False), MUTED, ease((t - 0.8) / 0.5), "mm")
    T(d, (W / 2, 520), "KNOW FIRST.", F(26, True, True), WHITE, ease((t - 1.1) / 0.5), "mm")

def seg_cold(img, d, s, t):
    """cold open: three headlines, each a quick full-screen card"""
    te = s.get("tease") or []
    if not te: studio(img); return
    part = s["dur"] / len(te); k = min(len(te) - 1, int(t / part)); u = (t - k * part) / part; x = te[k]
    ph = x.get("_ph")
    if ph is None and x.get("img"):
        try: ph = x["_ph"] = ImageEnhance.Color(cover(Image.open(x["img"]).convert("RGB"), int(W * 1.15), int(H * 1.15))).enhance(1.05)
        except Exception: x["img"] = ""; ph = None
    if ph is not None:
        z = 1 + 0.10 * u; cw, ch = int(ph.width / z), int(ph.height / z)
        ox, oy = (ph.width - cw) // 2, (ph.height - ch) // 2
        img.paste(ph.crop((ox, oy, ox + cw, oy + ch)).resize((W, H), Image.BILINEAR)); img.paste(BLACK, (0, 0), SHADE); img.paste(BLACK, (0, 0), VIG)
    else: studio(img)
    a = ease(u / 0.18)
    T(d, (60, 60), "TODAY ON BUSINESS DESK", F(20), GOLD, ease(t / 0.3), stroke=2)
    if x.get("kicker"):
        kw = F(20).getlength(x["kicker"]) + 28
        d.rectangle((60, H - 250, 60 + kw * a, H - 214), fill=RED + (255,)); T(d, (60 + kw / 2, H - 232), x["kicker"], F(20), WHITE, a, "mm")
    for j, ln in enumerate(wrap(x["title"], F(58), W - 140)[:2]):
        T(d, (60 + 40 * (1 - a), H - 200 + j * 70), ln, F(58), WHITE, a, stroke=2)
    fl = 1 - ease(u / 0.12) if k > 0 else 0          # white flash between cards
    if fl > 0: d.rectangle((0, 0, W, H), fill=(255, 255, 255, int(160 * fl)))

def seg_answer(img, d, s, t):
    studio(img)
    T(d, (W / 2, 150), "LAST EDITION'S QUESTION", F(22), GOLD, ease(t / 0.4), "mm")
    for j, ln in enumerate(wrap(s["q"], F(44), 1000)[:2]): T(d, (W / 2, 215 + j * 56), ln, F(44), WHITE, ease((t - 0.2) / 0.5), "mm")
    a = ease((t - 1.6) / 0.35)
    if a > 0:
        col = GREEN if s["a"] == "YES" else DOWN if s["a"] == "NO" else MUTED
        sc = 1.6 - 0.6 * a
        d.rounded_rectangle((W / 2 - 160 * sc, 360 - 60 * sc, W / 2 + 160 * sc, 360 + 60 * sc), radius=int(20 * sc), fill=col + (int(255 * a),))
        T(d, (W / 2, 360), s["a"], F(80 * sc), WHITE, a, "mm")
        T(d, (W / 2, 470), s["line"], F(28, False), (220, 228, 240), ease((t - 2.1) / 0.5), "mm")

def seg_number(img, d, s, t):
    studio(img)
    T(d, (W / 2, 140), "NUMBER OF THE DAY", F(24), GOLD, ease(t / 0.4), "mm")
    a = ease((t - 0.3) / 0.6); sc = 0.7 + 0.3 * a + 0.015 * math.sin(t * 3)
    f = F(min(190, 1000 / max(3, len(s["big"]))) * sc)
    for g2 in (10, 6):                                    # soft glow
        T(d, (W / 2, 330), s["big"], f, GOLD, a * 0.12, "mm", stroke=g2)
    T(d, (W / 2, 330), s["big"], f, WHITE, a, "mm")
    T(d, (W / 2, 470), s["label"], F(30), GOLD, ease((t - 0.8) / 0.5), "mm")
    for j, ln in enumerate(wrap(s["line"], F(26, False), 900)[:2]): T(d, (W / 2, 515 + j * 34), ln, F(26, False), (220, 228, 240), ease((t - 1.0) / 0.5), "mm")

def seg_question(img, d, s, t):
    studio(img)
    T(d, (W / 2, 140), "QUESTION FOR " + s.get("when", "NEXT EDITION"), F(22), GOLD, ease(t / 0.4), "mm")
    for j, ln in enumerate(wrap(s["q"], F(46), 1040)[:3]): T(d, (W / 2, 210 + j * 58), ln, F(46), WHITE, ease((t - 0.2 - 0.15 * j) / 0.5), "mm")
    for k2, (lab, col) in enumerate((("▲  ABOVE", GREEN), ("▼  BELOW", DOWN))):
        a = ease((t - 1.0 - 0.25 * k2) / 0.4)
        if a <= 0: continue
        pulse = 1 + 0.04 * math.sin(t * 4 + k2 * 3)
        cx = W / 2 + (-190 if k2 == 0 else 190); wv, hv = 150 * pulse, 44 * pulse
        d.rounded_rectangle((cx - wv, 440 - hv, cx + wv, 440 + hv), radius=int(hv), fill=col + (int(235 * a),))
        T(d, (cx, 440), lab, F(32), WHITE, a, "mm")
    T(d, (W / 2, 540), "Make your call. The answer opens the next edition.", F(24, False), MUTED, ease((t - 1.8) / 0.5), "mm")

SEG = {"drivers": seg_drivers, "oils": seg_oils, "cold": seg_cold, "answer": seg_answer, "number": seg_number, "question": seg_question, "intro": seg_intro, "story": seg_story, "markets": seg_markets, "events": seg_events, "otd": seg_otd, "outro": seg_outro}

def render(si, t, tt):
    s = segs[si]
    img = Image.new("RGB", (W, H), NAVY)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    CAP["y"] = H - 92; NOW["tt"] = tt
    SEG[s["kind"]](img, d, s, t)
    NOW["tt"] = tt
    full = s["kind"] not in ("intro", "outro", "cold")
    if s["kind"] not in ("intro", "cold"): captions(d, s, t)
    bug(d, full);
    if full: ticker(d, tt)
    return img, layer

STING = 0.6
ff = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                       "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", OUT], stdin=subprocess.PIPE)
frames = int(math.ceil(TOTAL * FPS - 1e-6)); si = 0
for fi in range(frames):
    tt = fi / FPS
    while si < len(segs) - 1 and tt >= starts[si + 1] - 1e-6: si += 1
    t = tt - starts[si]
    img, layer = render(si, t, tt)
    d = ImageDraw.Draw(layer)
    # logo wipe across every cut: first half at the end of a segment, second half at the start of the next
    if si > 0 and t < STING / 2: stinger(d, 0.5 + t / STING)
    elif si < len(segs) - 1 and segs[si]["dur"] - t < STING / 2: stinger(d, (STING / 2 - (segs[si]["dur"] - t)) / STING)
    frame = Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")
    ff.stdin.write(frame.tobytes())
ff.stdin.close(); ff.wait()

# ---- music: soft news bed, royalty-free, made here -----------------------------------------------
SR = 22050; N = int((TOTAL + 1) * SR)
try:
    import numpy as np
    out = np.zeros(N)
    def add(sig, at):
        a = int(at * SR); b = min(N, a + len(sig))
        if 0 <= a < N: out[a:b] += sig[:b - a]
    hz = lambda m: 440 * 2 ** ((m - 69) / 12)
    BPM = 112; BEAT = 60 / BPM; bar = BEAT * 4
    prog = [(48, 55, 60, 64), (43, 55, 59, 62), (45, 52, 57, 60), (41, 53, 57, 60)]     # C  G  Am  F
    pdur = np.arange(int(bar * SR)) / SR; env = np.minimum(1, pdur / 0.05) * np.minimum(1, (pdur[-1] - pdur) / 0.2)
    pk = np.arange(int(0.12 * SR)) / SR; rng0 = np.random.default_rng(3)
    hat = rng0.standard_normal(len(pk)) * np.exp(-pk * 70) * 0.018
    kd = np.arange(int(0.25 * SR)) / SR; kick = np.sin(2 * np.pi * np.cumsum(48 + 90 * np.exp(-kd * 35)) / SR) * np.exp(-kd * 12) * 0.42
    sn = np.arange(int(0.2 * SR)) / SR; snare = rng0.standard_normal(len(sn)) * np.exp(-sn * 28) * 0.07
    bd = np.arange(int(BEAT / 2 * SR)) / SR; benv = np.exp(-bd * 9)
    ad = np.arange(int(BEAT / 2 * SR)) / SR; aenv = np.exp(-ad * 10)
    k = 0; at = 0.0
    while at < TOTAL + 1:
        ch = prog[k % 4]
        add(sum(np.sin(2 * np.pi * hz(m) * pdur) for m in ch[1:]) * 0.022 * env, at)            # pad
        for e in range(8):
            add(np.sign(np.sin(2 * np.pi * hz(ch[0] - 12) * bd)) * 0.05 * benv, at + e * BEAT / 2)   # bass pulse
            add(np.sin(2 * np.pi * hz([ch[1], ch[2], ch[3], ch[2] + 12][e % 4] + 12) * ad) * 0.04 * aenv, at + e * BEAT / 2)   # pluck arp
        for b2 in range(4):
            add(kick, at + b2 * BEAT)
            if b2 % 2: add(snare, at + b2 * BEAT)
            for h in range(4): add(hat * (1.4 if h == 2 else 1), at + b2 * BEAT + h * BEAT / 4)
        at += bar; k += 1
    # a soft whoosh on every cut
    wd = np.arange(int(0.5 * SR)) / SR; rng = np.random.default_rng(7)
    nz = rng.standard_normal(len(wd)); nz = np.convolve(nz, np.ones(9) / 9, mode="same")
    whoosh = nz * np.sin(np.pi * wd / wd[-1]) ** 2 * 0.06
    for st0 in starts[1:]: add(whoosh, max(0, st0 - 0.3))
    hd = np.arange(int(0.6 * SR)) / SR; hit = (np.sin(2 * np.pi * 55 * hd) * 0.3 + rng.standard_normal(len(hd)) * 0.05) * np.exp(-hd * 7)
    for st0, sg in zip(starts, segs):
        if sg["kind"] == "story":
            for bt, kind in beats(sg)[1:]:
                add(whoosh * 0.8, max(0, st0 + bt - 0.25))
                if kind == "stat": add(hit, st0 + bt + 0.05)
    # opening sting
    sd = np.arange(int(1.5 * SR)) / SR
    add(sum(np.sin(2 * np.pi * hz(m + 12) * sd) for m in prog[0]) * np.exp(-sd * 2.2) * 0.08, 0.4)
    fade = np.ones(N); fl = int(2 * SR); fade[-fl:] = np.linspace(1, 0, fl)
    out = np.tanh(out * 1.1) * 0.85 * fade
    pcm = (np.clip(out, -1, 1) * 32767).astype("<i2").tobytes()
except ImportError:
    pcm = b"\x00\x00" * N
with wave.open(MUSIC, "wb") as wf:
    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(SR); wf.writeframes(pcm)
print(f"render: {frames} frames, {TOTAL:.1f} s (TV 16:9)")
