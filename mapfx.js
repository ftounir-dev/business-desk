/* Business Desk — animated satellite-map briefing ("Today on the map") and per-story map scenes.
   Base: NASA Blue Marble (public domain) — a bundled Mercator image, sharpened with NASA GIBS tiles when online.
   Borders: Natural Earth 1:50m (public domain) via world-atlas. Voice: the device's own speech synthesis. */
(function () {
"use strict";
const GB = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/";
/* GIBS accepts a few spellings of the same tile path; the first that answers is kept for the session */
const TPL = [GB + "GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg", GB + "/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg", GB + "EPSG3857_500m/{z}/{y}/{x}.jpeg", GB + "/EPSG3857_500m/{z}/{y}/{x}.jpeg"];
let tplI = 0, tplOk = 0, tplBad = 0;
const MAXZ_TILE = 8;
const DPR = () => Math.min(2, window.devicePixelRatio || 1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const mx = lon => (lon + 180) / 360;
const my = lat => { const s = Math.sin(clamp(lat, -85, 85) * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };

/* ---------- data ---------- */
let BASE = null, BASE_OK = false, C = null, cLoad = null;
function loadBase() { if (BASE) return; BASE = new Image(); BASE.onload = () => { BASE_OK = true; }; BASE.src = "assets/world-merc.jpg"; }
function loadCountries() { return cLoad ||= fetch("assets/countries.json").then(r => r.json()).then(j => { C = j; for (const k in C) { const c = C[k]; c.p = c.r.map(r => { const a = new Float32Array(r.length); for (let i = 0; i < r.length; i += 2) { a[i] = mx(r[i]); a[i + 1] = my(r[i + 1]); } return a; }); } return C; }).catch(() => (C = {})); }
const tiles = new Map();
function tile(z, x, y) { const k = z + "/" + y + "/" + x; let t = tiles.get(k); if (t) return t.ok ? t.img : null;
  if (tplI >= TPL.length) return null; const my_t = tplI;
  t = { img: new Image(), ok: false }; t.img.onload = () => { t.ok = true; tplOk++; }; t.img.onerror = () => { t.bad = true; if (!tplOk && my_t === tplI && ++tplBad >= 3) { tplI++; tplBad = 0; tiles.clear(); } };
  t.img.src = TPL[tplI].replace("{z}", z).replace("{y}", y).replace("{x}", x); tiles.set(k, t);
  if (tiles.size > 400) { const f = tiles.keys().next().value; tiles.delete(f); } return null; }

/* places: aliases (EN/FR) → Natural Earth id; cities and sea lanes as points */
const A = [
 [178, "congo-brazzaville|republic of congo|congo republic|république du congo|congolais\\w*|congolese|brazzaville|pointe-noire|sassou|snpc|congo"],
 [180, "rdc|drc|démocratique|democratic republic|kinshasa|lubumbashi"], [422, "lebanon|liban\\w*|beirut|beyrouth|hezbollah|hizbullah|unifil|finul|aoun|salam"],
 [364, "iran\\w*|tehran|téhéran"], [376, "israel\\w*|israël\\w*|tel aviv|netanyahu|idf"], [275, "gaza|palestin\\w*|west bank|cisjordanie"],
 [840, "nvidia|apple|microsoft|google|alphabet|openai|amazon|tesla|silicon valley|jpmorgan|goldman|united states|u\\.s\\.|us |usa|america\\w*|américain\\w*|états-unis|washington|wall street|fed\\b|federal reserve|trump|white house|nasdaq|s&p|dow"],
 [156, "china|chine|chinese|chinois\\w*|beijing|pékin|shanghai|yuan|xi jinping|evergrande"], [392, "japan\\w*|japon\\w*|tokyo|boj|nikkei"], [826, "britain|british|uk\\b|royaume-uni|london|londres|bank of england|ftse"],
 [250, "france|français\\w*|french|paris|macron"], [276, "germany|allemagne|german\\w*|berlin|frankfurt|francfort|bundesbank"], [682, "saudi|arabie saoudite|saoudien\\w*|riyadh|riyad|aramco|opec|opep"],
 [784, "emirates|émirats|uae|abu dhabi|dubai|dubaï"], [634, "qatar|doha"], [643, "russia\\w*|russie|russe\\w*|moscow|moscou|kremlin|putin|poutine"], [804, "ukrain\\w*|kyiv|kiev"],
 [356, "india\\w*|inde\\b|indien\\w*|delhi|mumbai"], [566, "nigeria\\w*|lagos|abuja|naira"], [288, "ghana\\w*|accra|cedi"], [404, "kenya\\w*|nairobi"], [120, "cameroon|cameroun\\w*|douala|yaoundé"],
 [266, "gabon\\w*|libreville"], [148, "chad|tchad\\w*|n'djamena"], [140, "central african|centrafri\\w*|bangui"], [226, "equatorial guinea|guinée équatoriale|malabo"], [24, "angola\\w*|luanda"],
 [686, "senegal\\w*|sénégal\\w*|dakar"], [384, "ivory coast|côte d'ivoire|ivoirien\\w*|abidjan"], [710, "south africa|afrique du sud|johannesburg|pretoria|rand\\b"], [818, "egypt\\w*|égypte|cairo|le caire|suez"],
 [504, "morocco|maroc\\w*|rabat|casablanca"], [12, "algeria\\w*|algérie\\w*|alger"], [231, "ethiopia\\w*|éthiopie|addis"], [894, "zambia\\w*|zambie|lusaka|kwacha"], [324, "guinea\\b|guinée\\b|conakry"],
 [768, "togo\\w*|lomé"], [204, "benin|bénin|cotonou"], [466, "mali\\b|bamako"], [562, "niger\\b|niamey"], [854, "burkina\\w*|ouagadougou"], [454, "malawi"], [834, "tanzania|tanzanie|dar es salaam"],
 [800, "uganda|ouganda|kampala"], [646, "rwanda\\w*|kigali"], [508, "mozambi\\w*|maputo"], [716, "zimbabwe\\w*|harare"], [729, "sudan\\b|soudan\\b|khartoum"], [434, "libya|libye|tripoli"], [788, "tunisia|tunisie|tunis"],
 [450, "madagascar|antananarivo"], [862, "venezuela\\w*|caracas|maduro"], [192, "cuba\\w*|havana|la havane"], [792, "turkey|turquie|turkish|turc\\w*|ankara|istanbul"], [760, "syria\\w*|syrie\\w*|damascus|damas"],
 [368, "iraq\\w*|irak\\w*|baghdad|bagdad"], [887, "yemen\\w*|houthi\\w*"], [400, "jordan\\w*|jordanie|amman"], [414, "kuwait|koweït"], [512, "oman\\b|muscat"], [76, "brazil\\w*|brésil\\w*"], [484, "mexic\\w*"],
 [124, "canad\\w*"], [36, "australia\\w*|australie"], [410, "korea\\w*|corée|seoul"], [158, "taiwan\\w*|tsmc|foxconn"], [756, "switzerland|suisse|swiss|zurich|genève|geneva"], [380, "italy|italie|italian|rome|milan"],
 [724, "spain|espagne|madrid"], [528, "netherlands|pays-bas|dutch|amsterdam"], [56, "belgium|belgique|brussels|bruxelles"], [32, "argentin\\w*"], [604, "peru|pérou"], [360, "indonesia\\w*|jakarta"]
].map(([id, re]) => [id, new RegExp("(^|[^\\p{L}])(" + re + ")(?![\\p{L}])", "iu")]);
const GROUPS = [[/\b(cemac|cémac|beac|cobac|afrique centrale|central africa\b|ueac|bvmac)\b/i, [178, 120, 266, 148, 140, 226]],
 [/\b(uemoa|umoa|waemu|bceao|brvm)\b/i, [686, 384, 466, 562, 854, 204, 768, 624]], [/\b(euro ?zone|zone euro|ecb|bce|lagarde|european union|union européenne|\beu\b|\bue\b|eurozone|brussels|bruxelles)\b/i, [250, 276, 380, 724, 528, 56]],
 [/\b(gulf|golfe|hormuz|ormuz|opec|opep)\b/i, [682, 364, 784, 634, 414, 512]], [/\b(middle east|moyen-orient|proche-orient|mideast)\b/i, [682, 364, 368, 760, 400, 422, 376, 784]]];
const PTS = { 178: [15.28, -4.27, "Brazzaville"], 422: [35.5, 33.89, "Beirut"], 364: [51.39, 35.69, "Tehran"], 840: [-77.04, 38.9, "Washington"], 566: [3.38, 6.52, "Lagos"], 250: [2.35, 48.86, "Paris"],
 826: [-.13, 51.5, "London"], 276: [8.68, 50.11, "Frankfurt"], 682: [46.7, 24.7, "Riyadh"], 784: [54.37, 24.45, "Abu Dhabi"], 156: [116.4, 39.9, "Beijing"], 120: [9.7, 4.05, "Douala"], 266: [9.45, .39, "Libreville"],
 384: [-4.02, 5.35, "Abidjan"], 686: [-17.45, 14.7, "Dakar"], 404: [36.82, -1.29, "Nairobi"], 710: [28.05, -26.2, "Johannesburg"], 818: [31.24, 30.04, "Cairo"], 180: [15.31, -4.32, "Kinshasa"], 324: [-13.7, 9.5, "Conakry"],
 894: [28.28, -15.4, "Lusaka"], 392: [139.7, 35.7, "Tokyo"], 643: [37.6, 55.75, "Moscow"], 804: [30.5, 50.45, "Kyiv"], 275: [34.45, 31.5, "Gaza"], 862: [-66.9, 10.5, "Caracas"], 192: [-82.36, 23.1, "Havana"],
 768: [1.23, 6.13, "Lomé"], 466: [-8, 12.64, "Bamako"], 148: [15.05, 12.1, "N'Djamena"], 140: [18.56, 4.36, "Bangui"], 226: [8.78, 3.75, "Malabo"], 24: [13.23, -8.84, "Luanda"], 376: [34.78, 32.08, "Tel Aviv"],
 288: [-.19, 5.6, "Accra"], 356: [77.2, 28.6, "New Delhi"], 634: [51.53, 25.29, "Doha"], 792: [32.86, 39.93, "Ankara"], 454: [33.79, -13.96, "Lilongwe"], 56: [4.35, 50.85, "Brussels"] };
const SPOT = { hormuz: [56.4, 26.6, { en: "Strait of Hormuz", fr: "Détroit d'Ormuz" }], pointenoire: [11.86, -4.78, { en: "Pointe-Noire", fr: "Pointe-Noire" }], suez: [32.55, 30.0, { en: "Suez Canal", fr: "Canal de Suez" }], redsea: [39, 18, { en: "Red Sea", fr: "Mer Rouge" }] };
/* big countries whose bbox misleads (Alaska, overseas territories) */
const VIEW = { 840: [-125, 24, -66, 50], 643: [30, 41, 110, 70], 250: [-5, 42, 8.5, 51.2], 124: [-130, 42, -55, 62], 578: [4, 57, 31, 71], 528: [3.3, 50.7, 7.3, 53.6], 36: [112, -44, 154, -10], 152: [-76, -56, -66, -17], 76: [-74, -34, -34, 5] };

const lower = s => String(s || "").toLowerCase().replace(/[’‘]/g, "'");
function placesIn(text) { const t = " " + lower(text) + " ", hits = [];
  for (const [id, re] of A) { const m = t.match(re); if (m) hits.push([m.index, id]); }
  hits.sort((a, b) => a[0] - b[0]); const ids = [...new Set(hits.map(h => h[1]))];
  let group = null; for (const [re, g] of GROUPS) if (re.test(t)) { group = g; break; }
  const spots = []; if (/hormuz|ormuz/i.test(t)) spots.push("hormuz"); if (/pointe-noire/i.test(t)) spots.push("pointenoire"); if (/suez/i.test(t)) spots.push("suez"); if (/red sea|mer rouge|houthi/i.test(t)) spots.push("redsea");
  return { ids, group, spots }; }

/* topic → emblem (24×24 stroke icons) */
const ICON = {
 oil: "M12 2.5c-3 4.2-6 7.7-6 11a6 6 0 0 0 12 0c0-3.3-3-6.8-6-11z", fx: "M6 8h9.5a3.5 3.5 0 0 1 0 7H8m-2 0h2m3-10v3m0 9v3M4 12h10",
 bank: "M3 10l9-6 9 6M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18", budget: "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5m-5 4h5", drink: "M10 2h4v4l2 3v12H8V9l2-3zM8 13h8",
 food: "M12 21V9m0 0c-3 0-5-2-5-5 3 0 5 2 5 5zm0 0c3 0 5-2 5-5-3 0-5 2-5 5zm0 5c-3 0-5-2-5-5 3 0 5 2 5 5zm0 0c3 0 5-2 5-5-3 0-5 2-5 5z",
 trade: "M3 15h18l-2.5 5h-13zM6 15V9h5v6m2 0V6h5v9M12 3v3", energy: "M13 2L4 14h7l-1 8 9-12h-7z", security: "M12 2.5l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10v-6z",
 tech: "M7 7h10v10H7zM10 3v4m4-4v4m-4 10v4m4-4v4M3 10h4m-4 4h4m10-4h4m-4 4h4", health: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z", accounting: "M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zm14 0l-3 7a3 3 0 0 0 6 0zM8 21h8",
 politics: "M4 11h16v10H4zM8 11V4h8v7M10 7h4", growth: "M3 20h18M5 16l5-5 4 3 6-7m0 0h-4m4 0v4", strike: "M12 2v4m0 12v4M2 12h4m12 0h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"
};
const P2 = {}; const iconPath = k => P2[k] ||= new Path2D(ICON[k] || ICON.growth);
const TOPIC_RX = [["strike", /\b(strikes?|frappes?|attacks?|attaques?|missiles?|drones?|bombard\w*|raids?|war|guerre|troops|military|militaire\w*|army|armée)\b/i], ["oil", /\b(oil|p[ée]trol\w*|brent|crude|brut|opec|opep|barrel|baril|lng|gaz)\b/i], ["fx", /\b(dollar|euro|franc cfa|fcfa|xaf|currency|devises?|exchange rate|taux de change|naira|kwacha|rand|yuan)\b/i],
 ["bank", /\b(banks?|banques?|central bank|banque centrale|beac|bceao|fed|ecb|bce|rates?|taux|credit|crédit|bonds?|obligat\w*|eurobond\w*|bourse|stock|brvm|bvmac|yields?)\b/i], ["budget", /\b(budget\w*|loi de finances|d[ée]cret\w*|law|loi|tax\w*|imp[ôo]ts?|tva|debt|dette|imf|fmi|deficit|déficit)\b/i],
 ["drink", /\b(beverages?|boissons?|drinks?|beer|bière|brasser\w*|brew\w*|juice|jus|water|eau|bottl\w*|pet\b|sugar|sucre)\b/i], ["food", /\b(food|aliment\w*|wheat|blé|rice|riz|maize|maïs|edible oil|huile|palm|palme|cocoa|cacao|agric\w*)\b/i],
 ["trade", /\b(trade|commerce|exports?|imports?|tariffs?|douanes?|ports?|shipping|ships?|navires?|tankers?|freight|fret|containers?)\b/i], ["energy", /\b(electricity|électricité|power|énergie|energy|solar|solaire|grid|réseau)\b/i],
 ["tech", /\b(ai\b|ia\b|artificial intelligence|intelligence artificielle|chips?|nvidia|tech\w*|digital|numérique|data|données|cyber)\b/i], ["health", /\b(health|santé|hospital|hôpital|vaccin\w*|epidemic|épidémie|laborator\w*)\b/i],
 ["accounting", /\b(ifrs|ias|audit\w*|accounting|comptab\w*|ohada|syscohada)\b/i], ["politics", /\b(elections?|élections?|vote|parliament|parlement|president|président|government|gouvernement|minister|ministre)\b/i], ["security", /\b(security|sécurité|police|protest\w*|manifest\w*|violence)\b/i]];
const topicOfText = t => { for (const [k, re] of TOPIC_RX) if (re.test(t)) return k; return "growth"; };

/* ---------- scene model ---------- */
const SEC = { congo: ["#e0a21b", "Congo"], official: ["#e0a21b", "Official"], lebanon: ["#e0483e", "Lebanon"], diaspora: ["#c0567a", "Lebanese in Africa"], africa: ["#2fa36b", "Africa & CEMAC"], industry: ["#d9822b", "FMCG & beverages"],
 worldwide: ["#3b82f6", "World"], markets: ["#14b8a6", "Economy"], finance: ["#8b5cf6", "Finance"], accounting: ["#64748b", "Accounting & IFRS"], tech: ["#06b6d4", "Tech"], ideas: ["#f59e0b", "Ideas"] };
function sceneOf(st, lang, label) {
  const text = [st.t, st.sum, st.note && (st.note.happened || ""), st.en || ""].join(" "), P = placesIn(text);
  let ids = P.ids.filter(id => !C || C[id]); const def = { congo: 178, official: 178, lebanon: 422, diaspora: 422 }[st.c];
  if (def && !ids.includes(def)) ids.unshift(def);
  let hl = ids.slice(0, 3); if (P.group && hl.length < 2) hl = [...new Set([...hl, ...P.group])];
  const arc = ids.length >= 2 && ids[0] !== ids[1] && /\b(strikes?|frappes?|attack\w*|attaqu\w*|exports?|imports?|visit\w*|visite|deal|accord|talks|pourparlers|sanctions?|tariffs?|targets?|cible\w*|loans?|prêts?|aid|aide|invest\w*|vs\.?|against|contre|to|vers|en)\b/i.test(lower(text)) ? [ids[0], ids[1]] : null;
  return { c: st.c, col: (SEC[st.c] || ["#3b82f6"])[0], label: label || (SEC[st.c] || ["", ""])[1], title: st.t || "", say: st.say || "", hl, group: !!P.group, spots: P.spots, arc, icon: topicOfText(text), url: st.url || "", lang };
}
/* camera target for a scene: fit its highlighted countries (and spots) */
function target(sc, w, h) {
  let b = null; const add = (x0, y0, x1, y1) => { b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; };
  for (const id of sc.hl) { const c = C && C[id]; if (!c) continue; const v = VIEW[id] || c.b; add(mx(v[0]), my(v[3]), mx(v[2]), my(v[1])); }
  for (const s of sc.spots) { const p = SPOT[s]; add(mx(p[0]) - .004, my(p[1]) - .004, mx(p[0]) + .004, my(p[1]) + .004); }
  if (!b) return { x: .53, y: .45, z: Math.log2(Math.max(w, h) / 256) - .2 };
  const pad = 2.4, bw = Math.max(.012, (b[2] - b[0]) * pad), bh = Math.max(.012, (b[3] - b[1]) * pad);
  const z = Math.log2(Math.min(w / (bw * 256), h * .62 / (bh * 256)));
  return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 + bh * .06, z: clamp(z, 1.2, 7.6) };
}

/* ---------- renderer ---------- */
function Renderer(canvas) {
  const g = canvas.getContext("2d"); let W = 0, H = 0, dpr = 1;
  const size = () => { dpr = DPR(); const r = canvas.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height); if (canvas.width !== Math.round(W * dpr)) canvas.width = Math.round(W * dpr); if (canvas.height !== Math.round(H * dpr)) canvas.height = Math.round(H * dpr); };
  const cam = { x: .53, y: .45, z: 1.5 };
  const toS = (x, y) => { const s = 256 * Math.pow(2, cam.z); return [(x - cam.x) * s + W / 2, (y - cam.y) * s + H / 2]; };
  function drawBase() {
    const s = 256 * Math.pow(2, cam.z), x0 = W / 2 - cam.x * s, y0 = H / 2 - cam.y * s;
    g.fillStyle = "#06152b"; g.fillRect(0, 0, W, H);
    if (BASE_OK) for (const k of [-1, 0, 1]) g.drawImage(BASE, x0 + k * s, y0, s, s);
    const z = clamp(Math.round(cam.z - .3), 2, MAXZ_TILE); if (cam.z < 2.6) return;
    const n = 1 << z, ts = s / n, c0 = Math.floor((cam.x * s - W / 2) / ts), c1 = Math.floor((cam.x * s + W / 2) / ts), r0 = Math.max(0, Math.floor((cam.y * s - H / 2) / ts)), r1 = Math.min(n - 1, Math.floor((cam.y * s + H / 2) / ts));
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 60) return;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const cc = ((c % n) + n) % n, im = tile(z, cc, r); if (im) g.drawImage(im, x0 + c * ts, y0 + r * ts, ts + .6, ts + .6); }
  }
  function shade() { const v = g.createRadialGradient(W / 2, H * .45, Math.min(W, H) * .25, W / 2, H / 2, Math.max(W, H) * .75); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,8,20,.55)"); g.fillStyle = v; g.fillRect(0, 0, W, H); }
  function poly(id) { const c = C && C[id]; if (!c) return null; const p = new Path2D(), s = 256 * Math.pow(2, cam.z);
    for (const ring of c.p) { let jump = false; for (let i = 2; i < ring.length; i += 2) if (Math.abs(ring[i] - ring[i - 2]) > .4) { jump = true; break; } if (jump) continue; for (let i = 0; i < ring.length; i += 2) { const X = (ring[i] - cam.x) * s + W / 2, Y = (ring[i + 1] - cam.y) * s + H / 2; i ? p.lineTo(X, Y) : p.moveTo(X, Y); } p.closePath(); } return p; }
  function country(id, col, a, fill) { const p = poly(id); if (!p) return; g.save(); g.globalAlpha = a;
    if (fill) { g.fillStyle = col + "38"; g.fill(p, "evenodd"); }
    g.shadowColor = col; g.shadowBlur = 14; g.strokeStyle = col; g.lineWidth = 2.2; g.lineJoin = "round"; g.stroke(p); g.shadowBlur = 0; g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = .9; g.stroke(p); g.restore(); }
  function borders(a) { if (!C || cam.z < 2.2) return; g.save(); g.globalAlpha = a * clamp((cam.z - 2.2) / 1.5, 0, .45); g.strokeStyle = "#fff"; g.lineWidth = .6; const s = 256 * Math.pow(2, cam.z), m = 60;
    for (const k in C) { const b = C[k].b, [X0, Y0] = toS(mx(b[0]), my(b[3])), [X1, Y1] = toS(mx(b[2]), my(b[1])); if (X1 < -m || X0 > W + m || Y1 < -m || Y0 > H + m) continue; const p = poly(k); p && g.stroke(p); } g.restore(); }
  function pin(lon, lat, col, t, label) { const [X, Y] = toS(mx(lon), my(lat)); const a = clamp(t * 3, 0, 1); if (a <= 0) return; g.save(); g.globalAlpha = a;
    for (let i = 0; i < 2; i++) { const ph = ((t * .9 + i * .5) % 1); g.beginPath(); g.arc(X, Y, 6 + ph * 26, 0, 7); g.strokeStyle = `rgba(255,255,255,${.7 * (1 - ph)})`; g.lineWidth = 1.6; g.stroke(); }
    g.beginPath(); g.arc(X, Y, 6.5, 0, 7); g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 12; g.fill(); g.shadowBlur = 0; g.lineWidth = 2.2; g.strokeStyle = "#fff"; g.stroke();
    if (label) { g.font = "600 13px Inter,system-ui,sans-serif"; g.textBaseline = "middle"; const tw = g.measureText(label).width; g.fillStyle = "rgba(6,12,24,.72)"; rr(X + 12, Y - 11, tw + 14, 22, 11); g.fill(); g.fillStyle = "#fff"; g.fillText(label, X + 19, Y + .5); }
    g.restore(); }
  function rr(x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function arc(a, b, col, t) { if (t <= 0) return; const [X0, Y0] = toS(mx(a[0]), my(a[1])), [X1, Y1] = toS(mx(b[0]), my(b[1])); const dx = X1 - X0, dy = Y1 - Y0, L = Math.hypot(dx, dy); if (L < 8) return;
    const cx = (X0 + X1) / 2 - dy * .28, cy = (Y0 + Y1) / 2 + dx * .28 * Math.sign(-dx || 1) * -1; const q = u => [(1 - u) * (1 - u) * X0 + 2 * (1 - u) * u * cx + u * u * X1, (1 - u) * (1 - u) * Y0 + 2 * (1 - u) * u * cy + u * u * Y1];
    const e = clamp(t, 0, 1); g.save(); g.beginPath(); g.moveTo(X0, Y0); for (let i = 1; i <= 40 * e; i++) { const [x, y] = q(i / 40); g.lineTo(x, y); }
    g.strokeStyle = col; g.lineWidth = 3; g.lineCap = "round"; g.shadowColor = col; g.shadowBlur = 10; g.stroke(); g.shadowBlur = 0; g.strokeStyle = "rgba(255,255,255,.9)"; g.lineWidth = 1.1; g.setLineDash([6, 7]); g.lineDashOffset = -t * 40; g.stroke(); g.setLineDash([]);
    const [hx, hy] = q(e), [px, py] = q(Math.max(0, e - .02)); const an = Math.atan2(hy - py, hx - px); g.translate(hx, hy); g.rotate(an); g.beginPath(); g.moveTo(8, 0); g.lineTo(-6, -6); g.lineTo(-3, 0); g.lineTo(-6, 6); g.closePath(); g.fillStyle = "#fff"; g.fill(); g.restore(); }
  function badge(X, Y, key, col, t) { const a = ease(clamp(t * 2.2, 0, 1)); if (a <= 0) return; const R = 24; g.save(); g.translate(X, Y); g.scale(.6 + .4 * a, .6 + .4 * a); g.globalAlpha = a;
    g.beginPath(); g.arc(0, 0, R, 0, 7); g.fillStyle = "rgba(255,255,255,.96)"; g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 16; g.shadowOffsetY = 4; g.fill(); g.shadowBlur = 0; g.shadowOffsetY = 0; g.lineWidth = 3; g.strokeStyle = col; g.stroke();
    g.translate(-12, -12); g.lineWidth = 2; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#0b1220"; g.stroke(iconPath(key)); g.restore(); }
  return { g, cam, size, toS, drawBase, shade, country, borders, pin, arc, badge, get W() { return W; }, get H() { return H; } };
}

/* draw one scene at time t (seconds) with camera already set */
function paintScene(R, sc, t, fade) {
  R.drawBase(); R.borders(1);
  const col = sc.col;
  sc.hl.forEach((id, i) => R.country(id, i === 0 || sc.group ? col : "#ffffff", clamp((t - .6 - i * .25) * 1.6, 0, 1) * fade, i === 0 || sc.group));
  const pts = []; for (const id of sc.hl.slice(0, sc.group ? 1 : 3)) { const p = PTS[id] || (C && C[id] && [...C[id].c, C[id].n]); if (p) pts.push(p); }
  for (const s of sc.spots) { const p = SPOT[s]; pts.push([p[0], p[1], p[2][sc.lang === "fr" ? "fr" : "en"]]); }
  if (sc.arc) { const a = PTS[sc.arc[0]] || (C[sc.arc[0]] && C[sc.arc[0]].c), b = PTS[sc.arc[1]] || (C[sc.arc[1]] && C[sc.arc[1]].c); if (a && b) R.arc(a, b, col, (t - 1.4) / 1.6); }
  const placed = []; pts.forEach((p, i) => { const [X, Y] = R.toS(mx(p[0]), my(p[1])); const clash = placed.some(q => Math.abs(q[0] - X) < 90 && Math.abs(q[1] - Y) < 26); placed.push([X, Y]);
    R.pin(p[0], p[1], i ? "#ffffff" : col, Math.max(0, t - 1 - i * .35), !clash && (R.W > 360 || i === 0) ? p[2] : ""); });
  if (pts[0]) { const [X, Y] = R.toS(mx(pts[0][0]), my(pts[0][1])); R.badge(clamp(X - 46, 30, R.W - 30), clamp(Y - 52, 80, R.H - 30), sc.icon, col, Math.max(0, t - 1.8)); }
  R.shade();
}

/* ---------- per-story cover: a short looping scene ---------- */
const covers = new WeakMap();
function cover(el, st, lang, label, opts = {}) {
  stopCover(el); loadBase(); el.innerHTML = '<canvas class="mfx-c"></canvas>'; const cv = el.firstChild, R = Renderer(cv); let raf = 0, t0 = 0, sc = null, from = null, to = null, dead = false;
  /* opts.settle: play the flight once, then keep the last frame (no animation while the page scrolls) */
  const run = ts => { if (dead) return; if (!cv.isConnected) { dead = true; return; } if (document.hidden) { raf = requestAnimationFrame(run); return; } R.size(); if (!t0) t0 = ts; const t = (ts - t0) / 1000;
    if (opts.settle && t > 4.2) { paintScene(R, sc, 4.2, 1); return; }
    if (!to) { to = target(sc, R.W, R.H); from = { x: to.x, y: to.y + .02, z: Math.max(1.2, to.z - 2.2) }; }
    const k = ease(clamp(t / 2.4, 0, 1)); R.cam.x = from.x + (to.x - from.x) * k; R.cam.y = from.y + (to.y - from.y) * k; R.cam.z = from.z + (to.z - from.z) * k + Math.sin(t / 5) * .03 * k;
    paintScene(R, sc, t, 1); raf = requestAnimationFrame(run); };
  loadCountries().then(() => { if (dead) return; sc = sceneOf(st, lang, label); raf = requestAnimationFrame(run); });
  covers.set(el, () => { dead = true; cancelAnimationFrame(raf); });
}
function stopCover(el) { const s = el && covers.get(el); if (s) { s(); covers.delete(el); } }

/* ---------- the daily map briefing ---------- */
const T = { en: { hi: n => `Good ${n}, Rayan. Here is your briefing on the map.`, bye: "That's the essentials for today. Open the stories for the detail.", morning: "morning", afternoon: "afternoon", evening: "evening", title: "Today on the map" },
  fr: { hi: n => `${n} Rayan. Voici votre point du jour, sur la carte.`, bye: "C'est l'essentiel pour aujourd'hui. Ouvrez les articles pour le détail.", morning: "Bonjour", afternoon: "Bon après-midi", evening: "Bonsoir", title: "Le jour sur la carte" } };
const firstSentence = s => { s = String(s || "").replace(/\s+/g, " ").trim(); const m = s.match(/^(.{30,220}?[.!?])(\s|$)/); return (m ? m[1] : s.slice(0, 200)).trim(); };
const cleanT = s => String(s || "").replace(/\s*[|–-]\s*[^|–-]{2,40}$/, "").replace(/\s+/g, " ").trim();
function buildDaily(S, B, lang) {
  const L = lang === "fr" ? "fr" : "en", byUrl = new Map((B.news || []).map(h => [h.url, h])), out = [];
  for (const sec of S) { const x = sec.it.find(i => i.url) || sec.it[0]; if (!x) continue; const h = byUrl.get(x.url) || {};
    const t = cleanT((h.t && h.t[L]) || (L === "en" ? h.title : "") || x.t), n = h.note && (h.note[L] || h.note.en), why = firstSentence((n && n.why) || (h.d && h.d[L]) || x.imp || x.sum || "");
    const lab = L === "fr" ? ({ congo: "Congo", official: "Officiel", lebanon: "Liban", diaspora: "Libanais d'Afrique", africa: "Afrique & CEMAC", industry: "Agroalimentaire & boissons", worldwide: "Monde", markets: "Économie", finance: "Finance", accounting: "Comptabilité & IFRS", tech: "Tech", ideas: "Idées" }[x.c] || sec.lb) : ((SEC[x.c] || [])[1] || sec.lb);
    out.push(Object.assign(sceneOf({ t, sum: x.sum, note: n, c: x.c, url: x.url, en: (h.t && h.t.en) || h.title || "" }, L, lab), { say: [t.replace(/[.!?]?$/, "."), why].filter(Boolean).join(" "), head: t, si: S.indexOf(sec) }));
    if (out.length >= 9) break; }
  const hr = new Date().getHours(), part = hr < 12 ? "morning" : hr < 18 ? "afternoon" : "evening";
  return [{ intro: 1, col: "#d9a441", label: T[L].title, hl: [], spots: [], say: T[L].hi(L === "fr" ? T.fr[part] : T.en[part]), lang: L, icon: "growth" }, ...out, { outro: 1, col: "#d9a441", label: T[L].title, hl: [], spots: [], say: T[L].bye, lang: L, icon: "growth" }];
}

/* voice */
let VOICES = []; const loadVoices = () => { try { VOICES = speechSynthesis.getVoices() || []; } catch { VOICES = []; } };
if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
function bestVoice(L) { const want = L === "fr" ? /^fr/i : /^en/i, v = VOICES.filter(x => want.test(x.lang)); if (!v.length) return null;
  const score = x => (/premium|enhanced|natural|neural|online/i.test(x.name) ? 4 : 0) + (/google/i.test(x.name) ? 2 : 0) + (L === "fr" ? (/fr-FR/i.test(x.lang) ? 2 : 0) : (/en-GB|en-US/i.test(x.lang) ? 2 : 0)) + (/daniel|samantha|thomas|amélie|audrey|serena|karen|moira|aurelie/i.test(x.name) ? 1 : 0) + (x.localService ? 1 : 0);
  return v.sort((a, b) => score(b) - score(a))[0]; }
const chunks = s => { const w = String(s).split(/\s+/).filter(Boolean), out = []; let cur = []; for (const x of w) { cur.push(x); if (cur.length >= 8 || /[.!?:;]$/.test(x) && cur.length >= 4) { out.push(cur.join(" ")); cur = []; } } if (cur.length) out.push(cur.join(" ")); return out; };

function play(S, B, lang, opts = {}) {
  loadBase(); const L = lang === "fr" ? "fr" : "en", ui = T[L];
  const v = document.createElement("div"); v.className = "mfx"; v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true"); v.setAttribute("aria-label", ui.title);
  v.innerHTML = `<canvas class="mfx-c"></canvas><div class="mfx-top"><div class="mfx-seg"></div><div class="mfx-bar"><span class="mfx-lab"></span><span class="mfx-sp"></span>
   <button type="button" class="mfx-b mfx-snd" aria-label="${L === "fr" ? "Voix" : "Voice"}"></button><button type="button" class="mfx-b mfx-x" aria-label="${L === "fr" ? "Fermer" : "Close"}">✕</button></div></div>
   <div class="mfx-head"></div><div class="mfx-sub" aria-live="polite"></div>
   <div class="mfx-nav"><button type="button" class="mfx-b mfx-prev" aria-label="${L === "fr" ? "Précédent" : "Previous"}">‹</button><button type="button" class="mfx-b mfx-pp" aria-label="Pause">❚❚</button><button type="button" class="mfx-b mfx-next" aria-label="${L === "fr" ? "Suivant" : "Next"}">›</button>${opts.onRead ? `<button type="button" class="mfx-read">${L === "fr" ? "Lire l'article" : "Read the story"}</button>` : ""}</div>`;
  document.body.appendChild(v); document.documentElement.classList.add("mfx-lock"); requestAnimationFrame(() => v.classList.add("on"));
  const $ = s => v.querySelector(s), R = Renderer($(".mfx-c"));
  let noVoice = false, scenes = [], i = 0, st = 0, raf = 0, paused = false, voice = opts.voice !== false && "speechSynthesis" in window, from = null, to = null, subs = [], si = 0, dead = false, ends = 0, spoke = false, tLast = 0;
  const sndIco = () => { $(".mfx-snd").innerHTML = voice ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>' : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6m0-6l-5 6"/></svg>'; };
  sndIco();
  const seg = () => { $(".mfx-seg").innerHTML = scenes.map((_, k) => `<i class="${k < i ? "d" : k === i ? "c" : ""}"><b></b></i>`).join(""); };
  const speakNow = sc => { try { speechSynthesis.cancel(); } catch {} spoke = false; if (!voice) return;
    try { const u = new SpeechSynthesisUtterance(sc.say); const bv = bestVoice(L); if (bv) u.voice = bv; u.lang = bv ? bv.lang : (L === "fr" ? "fr-FR" : "en-GB"); u.rate = L === "fr" ? 1.02 : 1.0; u.pitch = 1;
      let acc = 0; const starts = subs.map(c => { const s = acc; acc += c.length + 1; return s; });
      u.onboundary = e => { if (e.charIndex == null) return; let k = 0; while (k + 1 < starts.length && starts[k + 1] <= e.charIndex) k++; if (k !== si) { si = k; showSub(); } };
      let started = false; u.onstart = () => { started = true; }; u.onend = () => { spoke = true; }; u.onerror = () => { spoke = true; }; speechSynthesis.speak(u);
      setTimeout(() => { if (!started && !dead) { spoke = true; noVoice = true; } }, 2500); } catch { spoke = true; } };
  const showSub = () => { $(".mfx-sub").innerHTML = subs[si] ? `<span>${esc(subs[si])}</span>` : ""; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function go(k) { if (k < 0) k = 0; if (k >= scenes.length) return close(); i = k; const sc = scenes[i]; st = performance.now(); R.size();
    from = { x: R.cam.x, y: R.cam.y, z: R.cam.z }; to = sc.intro || sc.outro ? { x: mx(20), y: my(12), z: clamp(Math.log2(R.W / (256 * (110 / 360))), 1, 3.2) } : target(sc, R.W, R.H);
    subs = chunks(sc.say); si = 0; showSub(); ends = Math.max(5.5, sc.say.split(/\s+/).length / 2.55 + 1.6);
    $(".mfx-lab").innerHTML = `<i style="background:${sc.col}"></i>${esc(sc.label)}`; $(".mfx-head").innerHTML = sc.head ? `<b>${esc(sc.head)}</b>` : ""; $(".mfx-head").classList.toggle("on", !!sc.head);
    const rd = $(".mfx-read"); if (rd) rd.hidden = !sc.url; seg(); speakNow(sc); }
  function frame(ts) { if (dead) return; R.size(); const sc = scenes[i]; if (!sc) return; if (paused) { st += ts - (tLast || ts); } tLast = ts;
    const t = (ts - st) / 1000, fly = sc.intro ? 2.6 : 2.2, k = ease(clamp(t / fly, 0, 1));
    const zArc = sc.intro || sc.outro ? 0 : Math.max(0, Math.min(1.4, Math.abs(to.z - from.z) * .3 + Math.hypot(to.x - from.x, to.y - from.y) * 6)); const dip = Math.sin(Math.PI * k) * zArc;
    R.cam.x = from.x + (to.x - from.x) * k; R.cam.y = from.y + (to.y - from.y) * k; R.cam.z = from.z + (to.z - from.z) * k - dip + (k >= 1 ? Math.min(.25, (t - fly) * .02) : 0);
    if (sc.intro || sc.outro) { R.drawBase(); R.borders(.6); R.shade(); R.cam.x += .00004; } else paintScene(R, sc, Math.max(0, t - fly + 1.0), 1);
    const p = clamp(t / ends, 0, 1); const cur = v.querySelector(".mfx-seg i.c b"); if (cur) cur.style.width = (voice && !spoke ? Math.min(p, .97) : p) * 100 + "%";
    if (!voice || noVoice) { const k2 = Math.min(subs.length - 1, Math.floor(p * subs.length)); if (k2 !== si) { si = k2; showSub(); } }
    if (!paused && t > ends && (!voice || spoke || noVoice)) go(i + 1);
    else if (!paused && voice && t > ends + 8) go(i + 1);
    raf = requestAnimationFrame(frame); }
  function close() { if (dead) return; dead = true; cancelAnimationFrame(raf); try { speechSynthesis.cancel(); } catch {} v.classList.remove("on"); document.documentElement.classList.remove("mfx-lock"); document.removeEventListener("keydown", kd); setTimeout(() => v.remove(), 220); opts.onClose && opts.onClose(); }
  const kd = e => { if (e.key === "Escape") close(); else if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); else if (e.key === " ") { e.preventDefault(); toggle(); } };
  const toggle = () => { paused = !paused; $(".mfx-pp").textContent = paused ? "▶" : "❚❚"; $(".mfx-pp").setAttribute("aria-label", paused ? "Play" : "Pause"); try { paused ? speechSynthesis.pause() : speechSynthesis.resume(); } catch {} };
  document.addEventListener("keydown", kd);
  $(".mfx-x").onclick = close; $(".mfx-next").onclick = () => go(i + 1); $(".mfx-prev").onclick = () => go(i - 1); $(".mfx-pp").onclick = toggle;
  $(".mfx-snd").onclick = () => { voice = !voice && "speechSynthesis" in window; sndIco(); if (!voice) { try { speechSynthesis.cancel(); } catch {} spoke = true; } else speakNow(scenes[i]); };
  const rd = $(".mfx-read"); if (rd) rd.onclick = () => { const sc = scenes[i]; if (sc && sc.url) { close(); opts.onRead(sc); } };
  $(".mfx-c").addEventListener("click", e => { const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.left) / r.width; if (x < .28) go(i - 1); else if (x > .72) go(i + 1); else toggle(); });
  let sx = null; v.addEventListener("touchstart", e => { sx = e.touches[0].clientX; }, { passive: true }); v.addEventListener("touchend", e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 60) go(i + (dx < 0 ? 1 : -1) * (document.dir === "rtl" ? -1 : 1)); sx = null; }, { passive: true });
  loadCountries().then(() => { if (dead) return; scenes = buildDaily(S, B, L); R.size(); R.cam.x = .52; R.cam.y = .47; R.cam.z = .6; go(0); raf = requestAnimationFrame(frame); });
  return { close };
}

window.MapFX = { play, cover, stopCover, sceneOf, placesIn, preload() { loadBase(); loadCountries(); } };
})();
