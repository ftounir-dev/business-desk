#!/usr/bin/env python3
"""Business Desk — vertical 9:16 news video in a satellite map-explainer style: every story sits on a NASA Blue Marble
map with its country glowing in the section colour, an arrow when two countries are involved, a topic badge, a caption box
with the words being spoken, a pin with the flag and the place, a short headline with one red-highlighted phrase,
a photo card with a mono caption, the key figure in large type, and a source card that shows the sentence
being spoken. Dark music bed generated here.
Usage: python3 render_fort.py plan.json out_video.mp4 out_music.wav
"""
import json, math, os, re, subprocess, sys, wave
import numpy as np, cv2
import cairocffi as cairo
from PIL import Image, ImageDraw, ImageFont, ImageOps

plan = json.load(open(sys.argv[1])); OUT, MUSIC = sys.argv[2], sys.argv[3]
LANG = plan.get("lang", "en")             # en | fr | ar — the French and Arabic editions share this template
LBL = {"fr": {"TODAY": "AUJOURD'HUI", "MARKETS": "MARCHÉS", "OILS": "HUILES", "AGENDA": "AGENDA", "ON THIS DAY": "CE JOUR-LÀ", "NEWS": "INFOS", "BREAKING NEWS": "ALERTE INFO",
        "MARKETS · ": "MARCHÉS · ", "USD PER TONNE · ": "USD LA TONNE · ", "SOURCE": "SOURCE", "MARKET NEWS": "ACTU MARCHÉS", "ARCHIVE · ": "ARCHIVES · ", "HISTORY": "HISTOIRE",
        "PALM OIL": "HUILE DE PALME", "SUNFLOWER OIL": "HUILE DE TOURNESOL", "SOYBEAN OIL": "HUILE DE SOJA", "DOLLAR": "DOLLAR",
        "Markets:": "Marchés :", "MARKETS CLOSED": "MARCHÉS FERMÉS", "Edible oils:": "Huiles alimentaires :", "today.": "aujourd'hui.", "prices.": "les prix."},
       "ar": {"TODAY": "اليوم", "MARKETS": "الأسواق", "OILS": "الزيوت", "AGENDA": "الأجندة", "ON THIS DAY": "في مثل هذا اليوم", "NEWS": "أخبار", "BREAKING NEWS": "عاجل",
        "MARKETS · ": "الأسواق · ", "USD PER TONNE · ": "دولار للطن · ", "SOURCE": "المصدر", "MARKET NEWS": "أخبار السوق", "ARCHIVE · ": "أرشيف · ", "HISTORY": "تاريخ",
        "PALM OIL": "زيت النخيل", "SUNFLOWER OIL": "زيت دوار الشمس", "SOYBEAN OIL": "زيت الصويا", "DOLLAR": "الدولار",
        "Markets:": "الأسواق:", "MARKETS CLOSED": "الأسواق مغلقة", "Edible oils:": "الزيوت الغذائية:", "today.": "اليوم.", "prices.": "الأسعار."}}
def TR(x): return LBL.get(LANG, {}).get(x, x)
CN = {"CONGO": ("CONGO", "الكونغو"), "LEBANON": ("LIBAN", "لبنان"), "IRAN": ("IRAN", "إيران"), "UNITED STATES": ("ÉTATS-UNIS", "الولايات المتحدة"), "USA": ("ÉTATS-UNIS", "الولايات المتحدة"),
      "ISRAEL": ("ISRAËL", "إسرائيل"), "CHINA": ("CHINE", "الصين"), "NIGERIA": ("NIGERIA", "نيجيريا"), "CAMEROON": ("CAMEROUN", "الكاميرون"), "GABON": ("GABON", "الغابون"), "FRANCE": ("FRANCE", "فرنسا"),
      "SAUDI ARABIA": ("ARABIE SAOUDITE", "السعودية"), "UKRAINE": ("UKRAINE", "أوكرانيا"), "ARGENTINA": ("ARGENTINE", "الأرجنتين"), "MALAYSIA · INDONESIA": ("MALAISIE · INDONÉSIE", "ماليزيا · إندونيسيا"),
      "WORLD": ("MONDE", "العالم"), "GLOBAL": ("MONDE", "العالم"), "CEMAC": ("CEMAC", "سيماك"), "EUROZONE": ("ZONE EURO", "منطقة اليورو"), "RUSSIA": ("RUSSIE", "روسيا"), "GHANA": ("GHANA", "غانا"), "KENYA": ("KENYA", "كينيا"),
      "SOUTH AFRICA": ("AFRIQUE DU SUD", "جنوب أفريقيا"), "DR CONGO": ("RD CONGO", "الكونغو الديمقراطية"), "SENEGAL": ("SÉNÉGAL", "السنغال"), "IVORY COAST": ("CÔTE D'IVOIRE", "ساحل العاج"), "CÔTE D'IVOIRE": ("CÔTE D'IVOIRE", "ساحل العاج"),
      "EGYPT": ("ÉGYPTE", "مصر"), "UNITED KINGDOM": ("ROYAUME-UNI", "المملكة المتحدة"), "UK": ("ROYAUME-UNI", "المملكة المتحدة"), "GERMANY": ("ALLEMAGNE", "ألمانيا"), "JAPAN": ("JAPON", "اليابان"), "INDIA": ("INDE", "الهند"),
      "TURKEY": ("TURQUIE", "تركيا"), "ANGOLA": ("ANGOLA", "أنغولا"), "CHAD": ("TCHAD", "تشاد"), "PERSIAN GULF": ("GOLFE PERSIQUE", "الخليج"), "QATAR": ("QATAR", "قطر"), "UAE": ("ÉMIRATS", "الإمارات"), "SYRIA": ("SYRIE", "سوريا"), "IRAQ": ("IRAK", "العراق")}
CITY = {"BRAZZAVILLE": ("BRAZZAVILLE", "برازافيل"), "BEIRUT": ("BEYROUTH", "بيروت"), "TEHRAN": ("TÉHÉRAN", "طهران"), "POINTE-NOIRE": ("POINTE-NOIRE", "بوانت نوار"), "WASHINGTON": ("WASHINGTON", "واشنطن"), "FRANKFURT": ("FRANCFORT", "فرانكفورت")}
def TC(name, table=None):
    if LANG == "en" or not name: return name
    t = (table or CN).get(str(name).upper().strip())
    return (t[0] if LANG == "fr" else t[1]) if t else name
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
            if LANG == "ar":   # Cairo: Arabic and Latin in one face, shaped right to left by raqm
                f = ImageFont.truetype(A("fonts", "Cairo.ttf"), k[0], layout_engine=ImageFont.Layout.RAQM)
                f.set_variation_by_axes([{"Thin": 300, "Light": 300, "Regular": 400, "Medium": 500, "SemiBold": 600, "Bold": 700, "ExtraBold": 800, "Black": 900}.get(w, 700), 0])
                _fc[k] = f; return f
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
def tw(s, font, track=0): return font.getlength(s) + (0 if LANG == "ar" else track * max(0, len(s) - 1))
def mono(d, xy, s, size, fill, w="Bold", track=None, anchor="l"):
    """letter-spaced capitals in the mono face"""
    f = F(size, w, True); track = size * 0.14 if track is None else track; s = str(s).upper()
    x, y = xy
    if LANG == "ar":   # joined letters: the whole label at once, no letter-spacing
        if anchor == "r": x -= f.getlength(s)
        d.text((x, y), s, font=f, fill=fill); return x + f.getlength(s)
    if anchor == "r": x -= tw(s, f, track)
    for ch in s:
        d.text((x, y), ch, font=f, fill=fill); x += f.getlength(ch) + track
    return x
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ease(x): x = clamp(x); return 1 - (1 - x) ** 3

# ---- map ---------------------------------------------------------------------------------------------
WORLD = json.load(open(A("world.json")))
ALIAS = {"congo": "CG", "republic of congo": "CG", "congo-brazzaville": "CG", "brazzaville": "CG", "pointe-noire": "CG", "drc": "CD", "dr congo": "CD", "kinshasa": "CD",
         "democratic republic of congo": "CD", "usa": "US", "us": "US", "united states": "US", "america": "US", "washington": "US", "new york": "US", "texas": "US", "wall street": "US", "white house": "US", "tehran": "IR", "iran": "IR", "israel": "IL", "gaza": "PS", "hormuz": "IR", "opec": "SA", "uk": "GB", "britain": "GB",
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
        big = rings[0]; bx = [x for x, y in big]
        keep = [r for r in rings[:3] if abs(sum(x for x, y in r) / len(r) - sum(bx) / len(bx)) < 25]
        for r in keep:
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

# ---- satellite imagery: NASA Blue Marble (public domain) — bundled Mercator image, sharpened with NASA GIBS tiles when reachable ----
import urllib.request, io
SAT0 = np.asarray(Image.open(A("world-merc.jpg")).convert("RGB"))
SAT_WIDE = np.ascontiguousarray(np.concatenate([SAT0, SAT0, SAT0], axis=1))          # 2048² Web-Mercator, lat ±85.05 ↔ merc-degrees ±180
GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/"
TPL = [GIBS + "GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg", GIBS + "/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg", GIBS + "EPSG3857_500m/{z}/{y}/{x}.jpeg"]
TILE_DIR = "/tmp/bd-gibs"; os.makedirs(TILE_DIR, exist_ok=True)
_tpl = [None]; _tiles = {}
def _get(url):
    r = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "BusinessDesk/1.0 (personal news video)"}), timeout=12)
    return r.read()
def tile(z, x, y):
    """one 256px GIBS tile as an RGB array, or None (offline / not available)"""
    if os.environ.get("BD_NO_TILES"): return None
    key = (z, x, y)
    if key in _tiles: return _tiles[key]
    f = os.path.join(TILE_DIR, f"{z}_{y}_{x}.jpg"); a = None
    try:
        if not os.path.exists(f):
            if _tpl[0] is None:                       # find the path spelling GIBS accepts, once
                _tpl[0] = ""
                for t in TPL:
                    try: b = _get(t.format(z=2, y=1, x=2)); Image.open(io.BytesIO(b)).verify(); _tpl[0] = t; break
                    except Exception: pass
                print("render: satellite tiles " + ("from NASA GIBS" if _tpl[0] else "not reachable, bundled image used"))
            if not _tpl[0]: _tiles[key] = None; return None
            open(f, "wb").write(_get(_tpl[0].format(z=z, y=y, x=x)))
        a = np.asarray(Image.open(f).convert("RGB").resize((256, 256)))
    except Exception: a = None
    _tiles[key] = a; return a
def sat_view(DW, DH, ox, oy, cx, cy, k):
    """satellite picture where Mercator point (mx, my) lands at (ox + (mx-cx)*k, oy - (my-cy)*k)"""
    z = int(max(0, min(8, round(math.log2(max(1e-6, 360 * k / 256))))))
    N = 256 * (1 << z); s = N / (360.0 * k)                        # mosaic pixels per screen pixel
    u0 = (cx + 180) / 360 * N - ox * s; v0 = (180 - cy) / 360 * N - oy * s   # mosaic coords of screen (0, 0)
    if z >= 3 and _tpl[0] != "":
        c0, c1 = int(math.floor(u0 / 256)), int(math.floor((u0 + DW * s) / 256)); r0, r1 = max(0, int(math.floor(v0 / 256))), min((1 << z) - 1, int(math.floor((v0 + DH * s) / 256)))
        if (c1 - c0 + 1) * (r1 - r0 + 1) <= 80:
            mos = np.zeros(((r1 - r0 + 1) * 256, (c1 - c0 + 1) * 256, 3), np.uint8); ok = True
            for r in range(r0, r1 + 1):
                for c in range(c0, c1 + 1):
                    t = tile(z, c % (1 << z), r)
                    if t is None: ok = False; break
                    mos[(r - r0) * 256:(r - r0 + 1) * 256, (c - c0) * 256:(c - c0 + 1) * 256] = t
                if not ok: break
            if ok:
                M = np.float32([[s, 0, u0 - c0 * 256], [0, s, v0 - r0 * 256]])
                return cv2.warpAffine(mos, M, (DW, DH), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=(6, 21, 43))
    S0 = SAT0.shape[1] / N                                           # the bundled world image (wraps east-west)
    wide = SAT_WIDE
    M = np.float32([[s * S0, 0, u0 * S0 + SAT0.shape[1]], [0, s * S0, v0 * S0]])
    return cv2.warpAffine(wide, M, (DW, DH), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=(6, 21, 43))

def shade_rows(n, off=0):
    """light darkening: the top (header and headline) and the very bottom; the middle stays bright"""
    yy = (np.arange(n)[:, None] - off) / H
    return np.clip(1 - 0.80 * np.clip(1 - yy / 0.36, 0, 1) ** 1.2 - 0.40 * np.clip((yy - 0.86) / 0.14, 0, 1), 0.18, 1)

def _hex(c): c = c.lstrip("#"); return tuple(int(c[i:i + 2], 16) / 255 for i in (0, 2, 4))
def draw_map(DW, DH, ox, oy, cx, cy, k, lit, off=0, col="#e2232a"):
    """satellite map; lit countries glow in the story's colour (the first) and in white (the others)"""
    sat = sat_view(DW, DH, ox, oy, cx, cy, k)
    sh_ = shade_rows(DH, off)
    base = (sat.astype(np.float32) * (0.92 * sh_[:, :, None])).astype(np.uint8)
    bgra = np.dstack([base[:, :, 2], base[:, :, 1], base[:, :, 0], np.full(base.shape[:2], 255, np.uint8)]).copy()
    surf = cairo.ImageSurface.create_for_data(memoryview(bgra.reshape(-1)), cairo.FORMAT_RGB24, DW, DH, DW * 4); g = cairo.Context(surf)
    lit = list(lit); litset = set(lit); halfw = DW / (2 * k) + 2
    groups = {}
    for iso, a, x0, x1, y0, y1 in RINGS:
        for sh in (0.0, -360.0, 360.0):
            if x1 + sh < cx - halfw or x0 + sh > cx + halfw: continue
            if oy - (y1 - cy) * k > DH + 2 or oy - (y0 - cy) * k < -2: continue
            if x1 - x0 > 300: continue
            groups.setdefault(iso in litset, []).append((iso, a, sh))
    g.set_line_join(cairo.LINE_JOIN_ROUND)
    def path(a, sh):
        xs = ox + (a[:, 0] + sh - cx) * k; ys = oy - (a[:, 1] - cy) * k
        g.move_to(xs[0], ys[0])
        for x, y in zip(xs[1:], ys[1:]): g.line_to(x, y)
        g.close_path()
    # every border, faint
    for iso, a, sh in groups.get(False, []): path(a, sh)
    g.set_source_rgba(1, 1, 1, 0.30 if k > 3 else 0.18); g.set_line_width(0.9 if k > 3 else 0.6); g.stroke()
    # lit countries: tinted fill, soft glow, crisp edge
    for rank, iso in enumerate(lit):
        rings = [(a, sh) for i2, a, sh in groups.get(True, []) if i2 == iso]
        if not rings: continue
        r_, g_, b_ = _hex(col) if rank == 0 else (1, 1, 1)
        for a, sh in rings: path(a, sh)
        g.set_source_rgba(r_, g_, b_, 0.26 if rank == 0 else 0.10); g.fill_preserve()
        for w_, al in ((16, 0.10), (9, 0.18), (4.5, 0.55)):
            g.set_source_rgba(r_, g_, b_, al); g.set_line_width(w_); g.stroke_preserve()
        g.set_source_rgba(1, 1, 1, 0.95); g.set_line_width(1.7); g.stroke()
    surf.flush()
    return bgra[:, :, [2, 1, 0]].copy()

def camera(isos, view="country", center_y=0.70, col="#e2232a", pin_first=False):
    """(cx, cy, k, oy on screen, pin in Mercator or None) for a country or the world"""
    S = 1.1; BW, BH = int(W * S), int(H * S)
    b = bbox(isos) if isos else None
    if view == "world" or not b:
        cx, cy, span, px = 15.0, merc(0, 8)[1], 260.0, None
    else:
        x0, y0, x1, y1 = b; cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        span = min(max((x1 - x0) / 0.42, (y1 - y0) / 0.30 * (W / H), 22.0), 150.0)
        px = merc(*BY_ISO[isos[0]]["c"]) if (len(isos) == 1 or (len(isos) == 2 and pin_first)) and BY_ISO[isos[0]].get("c") else (cx, cy)
    k = BW / span
    return {"cx": cx, "cy": cy, "k": k, "oy": BH * center_y - (BH - H) / 2, "pin": px, "lit": list(isos), "col": col}

def base_map(isos, view="country", center_y=0.70, col="#e2232a", pin_first=False):
    """map at 1.1x (for the slow push-in); returns (rgb array, pin xy in base pixels, camera)"""
    key = (tuple(isos), view, center_y, col, pin_first)
    if key in MAPS: return MAPS[key]
    S = 1.1; BW, BH = int(W * S), int(H * S)
    cam = camera(isos, view, center_y, col, pin_first)
    off = (BH - H) / 2
    arr = draw_map(BW, BH, BW / 2, cam["oy"] + off, cam["cx"], cam["cy"], cam["k"], isos, off, col)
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
    return draw_map(W, H, W / 2, oy, cx, cy, k, c1["lit"] if e > 0.5 else c0["lit"], 0, c1.get("col", "#e2232a") if e > 0.5 else c0.get("col", "#e2232a"))

def globe(isos, lon0=15.0, lat0=5.0, R=230):
    """small dark globe (orthographic), for the opening and the sign-off; RGBA image"""
    S = 2 * R + 8; surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S); g = cairo.Context(surf)
    l0, p0 = math.radians(lon0), math.radians(lat0)
    def P(lon, lat):
        l, p = math.radians(lon), math.radians(lat)
        c = math.sin(p0) * math.sin(p) + math.cos(p0) * math.cos(p) * math.cos(l - l0)
        return S / 2 + R * math.cos(p) * math.sin(l - l0), S / 2 - R * (math.cos(p0) * math.sin(p) - math.sin(p0) * math.cos(p) * math.cos(l - l0)), c
    # satellite texture (orthographic view sampled from the Mercator image)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float64); X = (xx - S / 2) / R; Y = -(yy - S / 2) / R; rho = np.sqrt(X * X + Y * Y); inside = rho <= 1
    cc = np.arcsin(np.clip(rho, 0, 1)); sinc, cosc = np.sin(cc), np.cos(cc)
    with np.errstate(invalid="ignore", divide="ignore"):
        lat = np.arcsin(np.clip(cosc * math.sin(p0) + np.where(rho > 0, Y * sinc * math.cos(p0) / rho, 0), -1, 1))
        lon = l0 + np.arctan2(X * sinc, rho * cosc * math.cos(p0) - Y * sinc * math.sin(p0))
    latd = np.clip(np.degrees(lat), -85, 85); mer = np.degrees(np.log(np.tan(np.pi / 4 + np.radians(latd) / 2)))
    Ws = SAT0.shape[1]; u = (((np.degrees(lon) + 180) % 360) / 360 * Ws).astype(np.int32).clip(0, Ws - 1); v = ((180 - mer) / 360 * Ws).astype(np.int32).clip(0, Ws - 1)
    tex = SAT0[v, u].astype(np.float32) * (0.55 + 0.45 * cosc[:, :, None])
    bgra0 = np.zeros((S, S, 4), np.uint8); bgra0[..., 0] = tex[..., 2]; bgra0[..., 1] = tex[..., 1]; bgra0[..., 2] = tex[..., 0]; bgra0[..., 3] = 255
    bgra0[~inside] = 0
    src = cairo.ImageSurface.create_for_data(memoryview(bgra0.reshape(-1)), cairo.FORMAT_ARGB32, S, S, S * 4)
    g.set_source_surface(src, 0, 0); g.paint()
    g.arc(S / 2, S / 2, R, 0, 2 * math.pi); g.set_source_rgba(0.55, 0.75, 1, 0.55); g.set_line_width(2.2); g.stroke()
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
        if on: g.set_source_rgba(0.96, 0.72, 0.18, 0.35); g.fill_preserve(); g.set_source_rgba(1, 0.85, 0.4, 1); g.set_line_width(1.6)
        else: g.set_source_rgba(1, 1, 1, 0.18); g.set_line_width(0.5)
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
    if LANG == "ar":
        lines = wrap((str(lead) + " " + str(mid) + " " + str(hi)).strip(), f, maxw)[:3]
        im, d = rgba(W, lh * len(lines) + 14)
        for j, ln in enumerate(lines): d.text((W - X0 + 30, 4 + j * lh), ln, font=f, fill=WHITE, anchor="ra", stroke_width=3, stroke_fill=(0, 0, 0))
        return im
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
                d.text((x, y), w, font=f, fill=WHITE, stroke_width=3, stroke_fill=(0, 0, 0)); x += f.getlength(w + " "); k += 1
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
    country = TC(country)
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
if LANG != "en":
    m = re.search(r"(\d{1,2})\s+(\S+)", DAY); DATE_TAG = ((m.group(1) + " " + m.group(2).rstrip(".,،")).upper()) if m else ""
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
    if LANG != "en": lead = TC(iso_name).title() if LANG == "fr" and iso_name and iso_name not in ("WORLD", "GLOBAL") else (TC(iso_name) if iso_name and iso_name not in ("WORLD", "GLOBAL") else str(s.get("kicker") or ""))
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

# ---- story scenes in the map-explainer style: colour per section, caption pill, topic badge, arrow between two countries ----
CAT_COL = {"congo": "#f5b82e", "official": "#f5b82e", "cemac": "#2ecc71", "africa": "#2ecc71", "lebanon": "#ff4d4d", "diaspora": "#ff6b9a", "worldwide": "#4da3ff", "markets": "#2dd4bf",
           "finance": "#a78bfa", "cfo": "#a78bfa", "tech": "#22d3ee", "ideas": "#fbbf24", "industry": "#fb923c", "bev": "#fb923c", "accounting": "#94a3b8"}
ICONS = {"oil": "M12 2.5c-3 4.2-6 7.7-6 11a6 6 0 0 0 12 0c0-3.3-3-6.8-6-11z", "fx": "M6 8h9.5a3.5 3.5 0 0 1 0 7H8m-2 0h2m3-10v3m0 9v3M4 12h10",
 "bank": "M3 10l9-6 9 6M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18", "budget": "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5m-5 4h5", "drink": "M10 2h4v4l2 3v12H8V9l2-3zM8 13h8",
 "food": "M12 21V9m0 0c-3 0-5-2-5-5 3 0 5 2 5 5zm0 0c3 0 5-2 5-5-3 0-5 2-5 5zm0 5c-3 0-5-2-5-5 3 0 5 2 5 5zm0 0c3 0 5-2 5-5-3 0-5 2-5 5z", "trade": "M3 15h18l-2.5 5h-13zM6 15V9h5v6m2 0V6h5v9M12 3v3",
 "energy": "M13 2L4 14h7l-1 8 9-12h-7z", "security": "M12 2.5l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10v-6z", "tech": "M7 7h10v10H7zM10 3v4m4-4v4m-4 10v4m4-4v4M3 10h4m-4 4h4m10-4h4m-4 4h4",
 "health": "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z", "accounting": "M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zm14 0l-3 7a3 3 0 0 0 6 0zM8 21h8", "politics": "M4 11h16v10H4zM8 11V4h8v7M10 7h4",
 "growth": "M3 20h18M5 16l5-5 4 3 6-7m0 0h-4m4 0v4", "strike": "M12 2v4m0 12v4M2 12h4m12 0h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"}
TOPICS = [("strike", r"\b(strikes?|frappes?|attacks?|attaques?|missiles?|drones?|bombard\w*|raids?|war|guerre|troops|military|army|armée)\b"), ("oil", r"\b(oil|p[ée]trol\w*|brent|crude|brut|opec|opep|barrels?|lng|gas)\b"),
 ("fx", r"\b(dollar|euro|franc cfa|fcfa|xaf|currency|exchange rate|naira|yuan)\b"), ("bank", r"\b(banks?|banques?|central bank|beac|bceao|fed|ecb|rates?|credit|crédit|bonds?|eurobonds?|stock|brvm|bvmac|smes?|pme)\b"),
 ("budget", r"\b(budget\w*|finance law|loi de finances|decree|décret|law|tax\w*|debt|dette|imf|fmi|deficit)\b"), ("drink", r"\b(beverages?|drinks?|beer|brew\w*|juice|water|bottl\w*|pet|rpet|sugar)\b"),
 ("food", r"\b(food|wheat|rice|maize|edible oil|palm|cocoa|agric\w*)\b"), ("trade", r"\b(trade|exports?|imports?|tariffs?|customs|ports?|shipping|ships?|tankers?|freight)\b"),
 ("energy", r"\b(electricity|power|energy|solar|grid)\b"), ("tech", r"\b(ai|artificial intelligence|chips?|nvidia|google|tech\w*|digital|data|cyber)\b"), ("health", r"\b(health|hospital|vaccin\w*|epidemic)\b"),
 ("accounting", r"\b(ifrs|audit\w*|accounting|ohada)\b"), ("politics", r"\b(elections?|vote|parliament|president|government|minister)\b"), ("security", r"\b(security|police|protest\w*|violence)\b")]
def topic(text):
    for k, rx in TOPICS:
        if re.search(rx, str(text), re.I): return k
    return "growth"
BADGES = {}
def badge(key, col, R=38):
    """white disc with the topic icon and a ring in the section colour"""
    k = (key, col, R)
    if k not in BADGES:
        try: import cairosvg
        except Exception: BADGES[k] = None; return None
        sz = 2 * R + 24
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{sz}" height="{sz}"><defs><filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="4" stdDeviation="5" flood-opacity=".45"/></filter></defs>'
               f'<circle cx="{sz/2}" cy="{sz/2}" r="{R}" fill="#fff" stroke="{col}" stroke-width="5" filter="url(#s)"/>'
               f'<g transform="translate({sz/2 - R*0.55},{sz/2 - R*0.55}) scale({R*1.1/24})"><path d="{ICONS.get(key, ICONS["growth"])}" fill="none" stroke="#0b1220" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>')
        BADGES[k] = Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode()))).convert("RGBA")
    return BADGES[k]
def caption(text):
    """the spoken words in a dark rounded box, centred — the explainer-video caption"""
    f = F(31, "Bold"); maxw = W - 2 * 56
    lines = wrap(str(text).strip(), f, maxw)[:3]
    lh = 42; w = int(max(f.getlength(l) for l in lines) + 44) if lines else 10; h = lh * len(lines) + 26
    im, d = rgba(W, h)
    x0 = (W - w) // 2
    d.rounded_rectangle([x0, 0, x0 + w, h - 1], radius=16, fill=(0, 0, 0, 212))
    for j, l in enumerate(lines): d.text((W // 2, 13 + j * lh + lh // 2), l, font=f, fill=WHITE, anchor="mm")
    return im
def second_place(s, first):
    """another country named in the headline, for the arrow (e.g. Washington → Tehran)"""
    t = " " + str(s.get("title") or "").lower() + " "
    hits = []
    for k, iso in list(ALIAS.items()) + list(NAMES.items()):
        if len(k) < 4 and k not in ("us", "uk", "usa", "uae", "drc"): continue
        m = re.search(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])", t)
        if m and iso in BY_ISO and iso not in first: hits.append((m.start(), iso))
    hits.sort()
    return hits[0][1] if hits else None
def base_px(cam, lon, lat):
    S = 1.1; BW, BH = int(W * S), int(H * S); off = (BH - H) / 2; mx_, my_ = merc(lon, lat)
    return (BW / 2 + ((mx_ - cam["cx"] + 540) % 360 - 180) * cam["k"], cam["oy"] + off - (my_ - cam["cy"]) * cam["k"])

class Scene:
    def __init__(self, s, idx):
        self.s, self.items, self.idx = s, [], idx       # items: (image, x, y, t_in, t_out)
        self.map, self.pin, self.globe, self.pinlab, self.flag, self.cam = None, None, None, None, None, None
        self.arc, self.badge, self.col, self.M = None, None, "#e2232a", None
    def add(self, im, x, y, t_in=0.0, t_out=1e9):
        if im is not None: self.items.append((im, int(x), int(y), t_in, t_out))

def build(si):
    s = segs[si]; k = s["kind"]; dur = float(s["dur"]); sc = Scene(s, si)
    story_i = sum(1 for x in segs[:si] if x["kind"] == "story")
    prog = (story_i - (1 if k == "story" else 0)) if k != "outro" else STORY_N
    isos, cname, city = place(s) if k == "story" else (["CG"], "CONGO", "Brazzaville")
    lab = {"intro": TR("TODAY"), "markets": TR("MARKETS"), "oils": TR("OILS"), "drivers": TR("MARKETS"), "events": TR("AGENDA"), "otd": TR("ON THIS DAY"), "outro": "BUSINESS DESK"}.get(k, str(s.get("kicker") or TR("NEWS")))
    if k not in ("intro", "outro"): sc.add(header(lab, prog, STORY_N), 0, 196 - 18, -1.0)
    G = spoken_groups(s)
    if k in ("intro", "outro"):
        gim, _ = globe(["CG"], 15, 2, 250); sc.globe = gim
        im, d = rgba(W, 70); logo(d, (W - 300) // 2, 8, 34); sc.add(im, 0, 210)
        n = plan.get("n", STORY_N)
        if k == "intro":
            nst = {"fr": f"{n} sujets.", "ar": f"{n} أخبار."}.get(LANG, f"{n} stories.")
            sc.add(headline(plan.get("day", "").split(" ")[0].rstrip(",،") + ":", nst, 46), 0, 300, 0.25)
            im, d = rgba(W, 30); mono(d, (W // 2 - tw(plan.get("edition_label", ""), F(14, "Bold", True), 2.4) // 2, 4), plan.get("edition_label", ""), 14, MONO_G, track=2.4); sc.add(im, 0, 370, 0.45)
            for j, t0 in enumerate((plan.get("teasers") or [])[:3]):
                tim, d = rgba(W, 40); mono(d, (X0, 8), f"0{j + 1}", 14, RED); txt = t0 if F(19, "SemiBold").getlength(t0) < W - X0 - 140 else t0[:52].rsplit(" ", 1)[0] + "…"
                if LANG == "ar": d.text((W - X0 - 44, 4), txt, font=F(19, "SemiBold"), fill=WHITE, anchor="ra")
                else: d.text((X0 + 44, 4), txt, font=F(19, "SemiBold"), fill=WHITE)
                sc.add(tim, 0, 1060 + j * 44, 0.8 + 0.25 * j)
        else:
            sc.add(headline("Back", plan.get("next", "").replace("Back ", "") + ".", 44) if LANG == "en" else headline("", plan.get("next", "").rstrip(".") + ".", 44), 0, 300, 0.2)
        return sc
    if k == "story":
        iso = isos[0] if len(isos) == 1 else (isos[3] if "CG" in isos else (isos[0] if isos else ""))
        col = CAT_COL.get(str(s.get("cat") or ""), "#e2232a")
        if not isos:
            guess = second_place({"title": str(s.get("title") or "") + " " + " ".join(w["w"] for w in (s.get("words") or [])[:80])}, [])
            if guess: isos, cname, city = [guess], {"US": "USA", "GB": "UK", "AE": "UAE", "CD": "DR CONGO", "CF": "CAR", "SA": "SAUDI ARABIA"}.get(guess, BY_ISO[guess]["n"].upper()), ""
        two = second_place(s, isos) if len(isos) == 1 else None
        far = False
        if two and BY_ISO[two].get("c") and isos and BY_ISO[isos[0]].get("c"):
            (l1, p1), (l2, p2) = BY_ISO[isos[0]]["c"], BY_ISO[two]["c"]
            far = math.hypot((l2 - l1 + 540) % 360 - 180, p2 - p1) > 40       # too far to fit both: the arrow comes in from off-screen
        lit = isos + ([two] if two and not far else [])
        sc.map, sc.pin, sc.cam = base_map(lit, "country" if isos else "world", 0.58 if s.get("stat") else 0.50, col, pin_first=bool(two) and not far)
        if two and sc.pin is not None and BY_ISO[two].get("c") and BY_ISO[isos[0]].get("c"):
            a_, b_ = base_px(sc.cam, *BY_ISO[isos[0]]["c"]), base_px(sc.cam, *BY_ISO[two]["c"])
            tl = " " + str(s.get("title") or "").lower() + " "
            def pos(iso):
                ks = [k for k, v in list(ALIAS.items()) + list(NAMES.items()) if v == iso and (len(k) >= 4 or k in ("us", "uk", "usa", "uae", "drc"))]
                ps = [m.start() for k in ks for m in [re.search(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])", tl)] if m]
                return min(ps) if ps else 999
            sc.arc = (b_, a_) if pos(two) < pos(isos[0]) else (a_, b_)
        sc.col = col; sc.badge = badge(topic(str(s.get("title") or "") + " " + str(s.get("why") or "")), col)
        lead, mid, hi = lead_hi(s, cname)
        if s.get("breaking"):   # red BREAKING NEWS bar above the headline
            f_ = F(26, "Bold"); lab = TR("BREAKING NEWS"); w_ = int(tw(lab, F(26, "Bold", True), 3) + 64)
            im, d = rgba(W, 56); d.rounded_rectangle([40, 4, 40 + w_, 52], radius=10, fill=(226, 35, 42, 255)); d.ellipse([58, 21, 72, 35], fill=WHITE)
            mono(d, (86, 14), lab, 26, WHITE, track=3); sc.add(im, 0, 234, 0.2)
        hy = 300 if s.get("breaking") else 238
        hl = headline(lead, hi, mid=mid); sc.add(hl, 0, hy)
        y = hy + hl.height + 14
        src = re.sub(r"\.(com|org|net|fr|cg)$", "", str(s.get("source") or ""), flags=re.I)
        if s.get("stat"):
            fig = big_figure(s["stat"], (s.get("stat_label") or s.get("kicker") or "") + (" · " + DATE_TAG if DATE_TAG else ""), iso)
            sc.add(fig, 0, y, dur * 0.30, dur * 0.62 if G else 1e9)
        # the words being spoken, in the explainer caption box
        for j, (a, b, text) in enumerate(G):
            t_in = max(0.6, a - 0.05); nxt = G[j + 1][0] - 0.05 if j + 1 < len(G) else 1e9
            if nxt <= t_in: continue
            cp = caption(text.strip("…").strip()); sc.add(cp, 0, int(H * 0.755) - cp.height // 2, t_in, nxt)
        im, d = rgba(W, 34); mono(d, (W // 2 - tw(src.upper()[:34], F(13, "Bold", True), 1.8) / 2, 8), src.upper()[:34], 13, (230, 230, 235), track=1.8); sc.add(im, 0, int(H * 0.86), 0.6)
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
        iso_ = (lambda t: "\u2066" + t + "\u2069") if LANG == "ar" else (lambda t: t)   # numbers stay left-to-right inside Arabic
        hi = (f"{short(big['label']) if LANG != 'ar' else big['label']} {iso_(chg_txt(big.get('chg')))}." if big else TR("today."))
        hl = headline(TR("Markets:"), hi); sc.add(hl, 0, 238); y = 238 + hl.height + 6
        if s.get("closed"):   # amber "MARKETS CLOSED" tag: prices are the last close
            lab = TR("MARKETS CLOSED"); fw = int(tw(lab, F(18, "Bold", True), 2) + 40)
            im, d = rgba(W, 40); x0 = X0 if LANG != "ar" else W - X0 - fw
            d.rounded_rectangle([x0, 2, x0 + fw, 38], radius=8, fill=(217, 164, 65, 235)); mono(d, (x0 + 20, 9), lab, 18, (20, 14, 2), track=2)
            sc.add(im, 0, y, 0.2); y += 48
        usd = next((x for x in tl if "XAF" in x["label"]), tl[0] if tl else None)
        if usd: fg = big_figure(fmt(usd["fmt"], usd["value"]), f"{usd['label']} · {chg_txt(usd.get('chg'))} · {DATE_TAG}", "CG"); sc.add(fg, 0, y, 0.2); y += fg.height + 10
        rows = [(x["label"], fmt(x["fmt"], x["value"]), chg_txt(x.get("chg")), x is big) for x in tl[:5]]
        rc = rows_card(TR("MARKETS · ") + DATE_TAG, rows); sc.add(rc, X0 - 10, y, 0.5); y += rc.height + 14
        if s.get("chart"): sc.add(spark_card(s["chart"], s.get("chart_label", ""), s.get("chart_last", "")), X0 - 10, y, 0.9)
        sc.pinlab = None
    elif k == "oils":
        ol = s.get("oils") or []
        big = max(ol, key=lambda x: abs(x.get("chg") or 0)) if ol else None
        olab = big['label'].split()[0].lower() if LANG == "en" else (big['label'].lower() if LANG == "fr" else big['label']) if big else ""
        ochg = ("\u2066" + chg_txt(big.get('chg')) + "\u2069") if LANG == "ar" and big and big.get("chg") is not None else (chg_txt(big.get('chg')) if big and big.get("chg") is not None else "")
        sc.add(headline(TR("Edible oils:"), f"{olab} {ochg}." if big and big.get("chg") is not None else TR("prices.")), 0, 238)
        rows = [(x["label"], f"${x['value']:,.0f}", chg_txt(x.get("chg")), x is big) for x in ol]
        sc.add(rows_card(TR("USD PER TONNE · ") + DATE_TAG, rows), X0 - 10, 340, 0.3)
    elif k == "drivers":
        dr = s.get("drivers") or []
        sc.add(headline("Why:", "the moves."), 0, 238)
        part = dur / max(1, len(dr))
        for j, x in enumerate(dr):
            sc.add(source_card(x.get("label", ""), DATE_TAG, f"{x.get('name', '')} {x.get('dirw', '')}: {x.get('why', '')}", TR("SOURCE"), TR("MARKET NEWS")), X0, 340, j * part + 0.2, (j + 1) * part)
    elif k == "events":
        ev = s.get("events") or []
        sc.add(headline("Coming up:", (ev[0]["text"].split(" ")[0] if False else (f"{len(ev)} dates." if len(ev) != 1 else "1 date."))), 0, 238)
        rows = [(f"{x.get('d', '')} {x.get('m', '')}".strip(), "", "", False) for x in ev]
        im, d = rgba(W - 2 * X0 + 20, 60 + 74 * len(ev))
        d.rounded_rectangle([0, 0, im.width - 1, im.height - 1], radius=6, fill=(13, 13, 14, 238), outline=(62, 62, 66), width=1)
        mono(d, (18, 17), TR("AGENDA"), 13, WHITE)
        for j, x in enumerate(ev[:4]):
            y = 52 + j * 74
            d.rounded_rectangle([18, y, 86, y + 58], radius=5, fill=RED)
            d.text((52, y + 20), str(x.get("d", "")), font=F(24, "Bold"), fill=WHITE, anchor="mm"); mono(d, (52 - tw(str(x.get("m", "")), F(11, "Bold", True), 1.4) / 2, y + 38), x.get("m", ""), 11, WHITE, track=1.4)
            for q, ln in enumerate(wrap(x.get("text", ""), F(19, "SemiBold"), im.width - 130)[:2]): d.text((104, y + 4 + q * 25), ln, font=F(19, "SemiBold"), fill=WHITE)
        sc.add(im, X0 - 10, 340, 0.3)
    elif k == "otd":
        sc.map, sc.pin, sc.cam = base_map(*((otd_place(s), "country") if otd_place(s) else ([], "world")), 0.80); sc.pinlab = None; sc.flag = None
        sc.add(headline("On this day:", f"{s.get('year', '')}."), 0, 238)
        pc = photo_card(s["img"], TR("ARCHIVE · ") + str(s.get("year", ""))) if s.get("img") else None
        if pc: sc.add(pc, X0, 320, 0.2)
        sc.add(source_card(TR("ON THIS DAY"), str(s.get("year", "")), s.get("text", ""), TR("HISTORY"), ""), X0, 320 + (pc.height + 18 if pc else 0), 0.5)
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
    px_screen = (sx, sy); sc.M = (ax, ay, sx, sy, z)
    f = cv2.warpAffine(base, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(6, 21, 43))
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


def scr(sc, q):
    ax, ay, sx, sy, z = sc.M; return (sx + (q[0] - ax) * z, sy + (q[1] - ay) * z)
def draw_story_fx(frame, sc, p, t):
    """the arrow between two countries and the topic badge, drawn after the camera has landed"""
    t0 = FLY if getattr(sc, "flew", False) else 0.35
    if sc.arc:
        e = clamp((t - t0 - 0.5) / 1.3)
        if e > 0:
            (x0, y0), (x1, y1) = scr(sc, sc.arc[0]), scr(sc, sc.arc[1])
            dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy)
            if L > 20:
                cx_, cy_ = (x0 + x1) / 2 - dy * 0.3, (y0 + y1) / 2 + dx * 0.3 * (-1 if dx > 0 else 1) * -1
                n = max(2, int(48 * e)); pts = []
                for i in range(n + 1):
                    u = e * i / n; pts.append(((1 - u) ** 2 * x0 + 2 * (1 - u) * u * cx_ + u * u * x1, (1 - u) ** 2 * y0 + 2 * (1 - u) * u * cy_ + u * u * y1))
                P = np.array(pts, np.int32).reshape(-1, 1, 2)
                c = tuple(int(sc.col.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))
                ov = frame.copy(); cv2.polylines(ov, [P], False, c, 12, cv2.LINE_AA); cv2.addWeighted(ov, 0.30, frame, 0.70, 0, frame)
                cv2.polylines(frame, [P], False, c, 5, cv2.LINE_AA); cv2.polylines(frame, [P], False, (255, 255, 255), 2, cv2.LINE_AA)
                (hx, hy), (qx, qy) = pts[-1], pts[-2]; an = math.atan2(hy - qy, hx - qx)
                tri = np.array([(hx + 16 * math.cos(an), hy + 16 * math.sin(an)), (hx + 11 * math.cos(an + 2.5), hy + 11 * math.sin(an + 2.5)), (hx + 11 * math.cos(an - 2.5), hy + 11 * math.sin(an - 2.5))], np.int32)
                cv2.fillConvexPoly(frame, tri, (255, 255, 255), cv2.LINE_AA)
                if e >= 1:
                    cv2.circle(frame, (int(x1), int(y1)), 8, (255, 255, 255), -1, cv2.LINE_AA); cv2.circle(frame, (int(x1), int(y1)), 5, c, -1, cv2.LINE_AA)
    if sc.badge is not None and p is not None:
        a = clamp((t - t0 - 0.9) / 0.35)
        if a > 0:
            b = sc.badge; sz = max(8, int(b.width * (0.6 + 0.4 * ease(a))))
            bi = b.resize((sz, sz), Image.LANCZOS) if sz != b.width else b
            bx = int(p[0] - 150 - sz / 2) if p[0] > W * 0.45 else int(p[0] + 150 - sz / 2)
            blend(frame, np.asarray(bi), max(10, min(W - sz - 10, bx)), int(max(H * 0.30, p[1] - 60 - sz / 2)), ease(a))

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
    if not flying and sc.M is not None: draw_story_fx(f, sc, p, t)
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
