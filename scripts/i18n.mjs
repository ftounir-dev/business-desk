// Business Desk: language completeness pass.
// Runs after the brief is built (and after the audit). Every text the app shows in English gets its
// Arabic (and, where missing, French) version. A failed translation is never left as English:
// it is retried by the next engine (Google → AI → MyMemory) and again on the next hourly run.
// Translations are cached (data/i18n-cache.json) so the same sentence is translated only once.
import fs from "fs";
import crypto from "crypto";

const MOCK = process.argv.includes("--mock"), MEMO_ONLY = process.argv.includes("--memo-only");
const B = JSON.parse(fs.readFileSync("data/brief.json", "utf8"));
const CF = "data/i18n-cache.json";
let C = {}; try { C = JSON.parse(fs.readFileSync(CF, "utf8")); } catch {}
const now = Date.now(), log = [];

const AR = /[\u0600-\u06FF]/g, LAT = /[A-Za-z\u00C0-\u024F]/g;
export const isAr = s => { const t = String(s || ""); const a = (t.match(AR) || []).length, l = (t.match(LAT) || []).length; return a > 0 && a >= l * 0.5; };
const key = (lg, s) => lg + "|" + crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
const good = (lg, src, v) => typeof v === "string" && v.trim().length > 0 && (lg === "ar" ? isAr(v) || !(src.match(LAT) || []).length : v.trim() !== src.trim() || src.length < 25);

/* ---------- what needs translating ---------- */
const jobs = []; let upg = 0;
// cur: the text already there; set: writes the translation. For Arabic a non-Arabic text counts as missing.
function need(lg, src, cur, set) {
  src = String(src ?? "").replace(/\s+/g, " ").trim();
  if (src.length < 2 || !/[A-Za-z]/.test(src)) return;
  if (lg === "ar" ? isAr(cur) : (cur && String(cur).trim())) {
    // a machine (Google/MyMemory) translation stays on screen but is asked again from the AI, up to 40 a run, every 6 hours
    const c = C[key(lg, src)];
    if (c && c.via !== "ai" && c.v === cur && upg < 40 && now - (c.r || 0) > 6 * 36e5) { c.r = now; upg++; jobs.push({ lg, src, set, up: true }); }
    return;
  }
  jobs.push({ lg, src, set });
}
const arr = x => Array.isArray(x) ? x : [];

// 1. The edition ("Overnight"): Arabic items follow the English ones
if (!MEMO_ONLY && B.summary && Array.isArray(B.summary.en)) {
  const labAr = Object.fromEntries((B.categories || []).map(c => [c.id, c.ar]));
  const A = B.summary.ar = arr(B.summary.ar);
  B.summary.en.forEach((e, k) => {
    if (!A[k] || A[k].url !== e.url) A[k] = { ...e, owner: labAr[e.cat] || e.owner, ctx: (A[k] && A[k].url === e.url && A[k].ctx) || "" };
    for (const f of ["title", "detail", "impact", "gist", "short"]) need("ar", e[f], A[k][f], v => A[k][f] = v);
  });
  A.length = B.summary.en.length;
}
// 2. The day's takeaway
if (!MEMO_ONLY && B.takeaway && B.takeaway.en) { need("ar", B.takeaway.en, B.takeaway.ar, v => B.takeaway.ar = v); need("fr", B.takeaway.en, B.takeaway.fr, v => B.takeaway.fr = v); }
// 3. Market explanations (the viewer reads drivers.i18n.ar)
for (const m of MEMO_ONLY ? [] : B.markets || []) {
  if (m.why && m.why.en) need("ar", m.why.en, m.why.ar, v => m.why.ar = v);
  const d = m.drivers; if (!d || !Object.keys(d).length) continue;
  d.i18n = d.i18n || {}; const T = d.i18n.ar = d.i18n.ar || {};
  need("ar", d.move, T.move, v => T.move = v);
  need("ar", d.en, T.en, v => T.en = v);
  need("ar", d.analysis, T.analysis, v => T.analysis = v);
  need("ar", d.corr, T.corr, v => T.corr = v);
  arr(d.points).forEach((p, k) => { T.points = arr(T.points); T.hows = arr(T.hows);
    need("ar", p.text, T.points[k], v => T.points[k] = v); need("ar", p.how, T.hows[k], v => T.hows[k] = v); });
  arr(d.context).forEach((c, k) => { T.context = arr(T.context); need("ar", c.text, T.context[k], v => T.context[k] = v); });
  arr(d.tags).forEach((t, k) => { T.tags = arr(T.tags); need("ar", t, T.tags[k], v => T.tags[k] = v); });
  const o = d.outlook;
  // the outlook, the recommendation and what to watch: Arabic AND French (the drivers step can run out of time before its French pass)
  if (o) for (const lg of ["ar", "fr"]) {
    const X = d.i18n[lg] = d.i18n[lg] || {};
    if (o.short) { need(lg, o.short.base, X.short_base, v => X.short_base = v); need(lg, o.short.why, X.short_why, v => X.short_why = v); }
    if (o.medium) { need(lg, o.medium.base, X.medium_base, v => X.medium_base = v); need(lg, o.medium.why, X.medium_why, v => X.medium_why = v); }
    arr(o.watch).forEach((w, k) => { X.watch = arr(X.watch); need(lg, w, X.watch[k], v => X.watch[k] = v); });
    if (o.reco) { need(lg, o.reco.procurement, X.reco_procurement, v => X.reco_procurement = v); need(lg, o.reco.finance, X.reco_finance, v => X.reco_finance = v); }
    need(lg, o.action, X.action, v => X.action = v);
  }
}
// 4. Headlines
for (const h of MEMO_ONLY ? [] : B.news || []) {
  h.t = h.t || {}; const te = h.t.en || h.title; need("ar", te, h.t.ar, v => h.t.ar = v);
  const de = (h.d && h.d.en) || h.desc; if (de) { h.d = h.d || { en: de }; need("ar", de, h.d.ar, v => h.d.ar = v); }
  if (h.note && h.note.en) { h.note.ar = h.note.ar || {}; for (const k of ["happened", "why", "watch"]) if (h.note.en[k]) need("ar", h.note.en[k], h.note.ar[k], v => h.note.ar[k] = v); }
}
// 5. Reference prices (names, grades, notes)
for (const r of MEMO_ONLY ? [] : B.static_rates || []) {
  r.i18n = r.i18n || {};
  for (const lg of ["ar", "fr"]) { const X = r.i18n[lg] = r.i18n[lg] || {};
    for (const f of ["name", "grade", "region", "basis", "note", "period"]) if (r[f]) need(lg, r[f], X[f], v => X[f] = v); }
}
// 6. On this day
const O = B.on_this_day;
if (!MEMO_ONLY && O && O.en) { O.ar = O.ar || {};
  for (const g of Object.keys(O.en)) { const E = arr(O.en[g]); O.ar[g] = arr(O.ar[g]);
    E.forEach((e, k) => { if (!O.ar[g][k] || O.ar[g][k].year !== e.year) O.ar[g][k] = { ...e }; need("ar", e.text, O.ar[g][k].text, v => O.ar[g][k].text = v); });
    O.ar[g].length = E.length; } }
// 7. Agenda
for (const a of MEMO_ONLY ? [] : B.agenda || []) { if (a.en) need("ar", a.en, a.ar, v => a.ar = v);
  a.i18n = a.i18n || {}; for (const lg of ["ar", "fr"]) { const X = a.i18n[lg] = a.i18n[lg] || {}; for (const f of ["institution", "country"]) if (a[f]) need(lg, a[f], X[f], v => X[f] = v); } }
// 8. The Playbook memo (data/memo.json is written by the analyst desk in EN/FR; its Arabic lives in the brief)
let memo = null; try { memo = JSON.parse(fs.readFileSync("data/memo.json", "utf8")); } catch {}
if (memo && memo.en && memo.ar && memo.ar.sections) { B.memo_i18n = { at: memo.at, ar: memo.ar }; }
else if (memo && memo.en) {
  const prev = B.memo_i18n && B.memo_i18n.at === memo.at ? B.memo_i18n.ar : null;
  const E = memo.en, A = prev || { title: "", takeaway: "", sections: E.sections.map(s => ({ h: "", items: s.items.map(() => ({})) })) };
  need("ar", E.title, A.title, v => A.title = v);
  need("ar", E.takeaway, A.takeaway, v => A.takeaway = v);
  E.sections.forEach((s, i) => { const S = A.sections[i] = A.sections[i] || { h: "", items: [] };
    need("ar", s.h, S.h, v => S.h = v);
    s.items.forEach((it, j) => { const I = S.items[j] = S.items[j] || {};
      for (const f of ["tag", "head", "text", "basis"]) need("ar", it[f], I[f], v => I[f] = v);
      if (it.fig) { if (/[A-Za-z]{3,}/.test(it.fig.replace(/USD|EUR|XAF|TIMP|TIAO|PET|MEG|PTA/g, ""))) need("ar", it.fig, I.fig, v => I.fig = v); else I.fig = it.fig; } }); });
  B.memo_i18n = { at: memo.at, ar: A };
}

/* ---------- engines ---------- */
async function google(texts, tl) {
  const q = encodeURIComponent(texts.join("\n"));
  for (const host of ["translate.googleapis.com", "translate.google.com"]) for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(`https://${host}/translate_a/single?client=gtx&sl=en&tl=${tl}&dt=t&q=${q}`, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15" }, signal: AbortSignal.timeout(12000) });
      if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 3000 * (a + 1))); continue; }
      if (!r.ok) break;
      const j = await r.json(), out = j[0].map(x => x[0]).join("").split("\n").map(s => s.trim());
      if (out.length === texts.length) return out;
      break;
    } catch { await new Promise(res => setTimeout(res, 1500)); }
  }
  return null;
}
async function ai(texts, tl) {
  const name = { ar: "Modern Standard Arabic", fr: "French" }[tl];
  const prompt = `Translate each string of this JSON array into ${name} for a finance executive's news app. Keep numbers, currency codes, tickers (USD, XAF, EUR, PET, PTA, MEG, TIMP, TIAO, BEAC, CEMAC), units and proper names exact. Natural, professional wording, no explanations. Return ONLY a JSON array of the same length, in the same order.\n\n${JSON.stringify(texts)}`;
  const parse = t => { try { const a = JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1)); return Array.isArray(a) && a.length === texts.length ? a.map(String) : null; } catch { return null; } };
  const tries = [];
  if (process.env.ANTHROPIC_API_KEY) tries.push(async () => { const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(90e3), headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 8000, messages: [{ role: "user", content: prompt }] }) }); return r.ok ? (await r.json()).content?.map(c => c.text || "").join("") : null; });
  const oa = (url, k, models) => { for (const model of models.filter(Boolean)) tries.push(async () => { const r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(90e3), headers: { authorization: "Bearer " + k, "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 8000, messages: [{ role: "user", content: prompt }] }) }); return r.ok ? (await r.json()).choices?.[0]?.message?.content : null; }); };
  if (process.env.GEMINI_API_KEY) oa("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", process.env.GEMINI_API_KEY, [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"]);
  if (process.env.GROQ_API_KEY) oa("https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, [process.env.GROQ_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "meta-llama/llama-4-maverick-17b-128e-instruct", "meta-llama/llama-4-scout-17b-16e-instruct", "moonshotai/kimi-k2-instruct-0905", "llama-3.1-8b-instant"]);
  for (const f of tries) { try { const t = await f(); const a = t && parse(t); if (a) return a; } catch {} }
  return null;
}
let mmLeft = 60;
async function mymemory(text, tl) {
  if (mmLeft-- <= 0 || text.length > 480) return null;
  try { const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|${tl}`, { signal: AbortSignal.timeout(8000) }); const j = await r.json();
    const t = j && j.responseStatus == 200 && j.responseData && j.responseData.translatedText; return t && !/MYMEMORY WARNING|QUERY LENGTH/i.test(t) ? t : null; } catch { return null; }
}

/* ---------- run ---------- */
if (MEMO_ONLY && !jobs.length) { console.log("i18n: memo already translated"); process.exit(0); }
const stats = { jobs: jobs.length, cache: 0, google: 0, ai: 0, mm: 0, failed: 0 };
const todo = { ar: [], fr: [] };
for (const j of jobs) { const c = C[key(j.lg, j.src)]; if (!j.up && c && good(j.lg, j.src, c.v)) { j.set(c.v); c.t = now; stats.cache++; } else todo[j.lg].push(j); }
const put = (j, v, via) => { j.set(v); C[key(j.lg, j.src)] = { v, t: now, via }; stats[via]++; };
if (!MOCK) for (const lg of ["ar", "fr"]) {
  const uniq = [...new Set(todo[lg].map(j => j.src))], got = {};
  // AI first: it keeps the finance meaning ("fix prices" = lock them, not "repair"), 25 strings at a time
  for (let i = 0; i < uniq.length && Date.now() - now < 240e3; i += 25) { const ch = uniq.slice(i, i + 25), out = await ai(ch, lg); if (out) ch.forEach((s, k) => { if (good(lg, s, out[k])) got[s] = [out[k], "ai"]; }); }
  // Google for what the AI missed, in chunks under ~1,500 characters
  const upOnly = new Set(todo[lg].filter(j => j.up).map(j => j.src)), miss = uniq.filter(s => !got[s] && !upOnly.has(s));
  for (let i = 0; i < miss.length;) { const ch = []; let len = 0;
    while (i < miss.length && (len + miss[i].length < 1500 || !ch.length)) { ch.push(miss[i]); len += miss[i].length + 1; i++; }
    const out = await google(ch, lg); if (out) ch.forEach((s, k) => { if (good(lg, s, out[k])) got[s] = [out[k], "google"]; });
    await new Promise(res => setTimeout(res, 500)); }
  // MyMemory for the last short ones
  for (const s of miss.filter(s => !got[s])) { const v = await mymemory(s, lg); if (good(lg, s, v)) got[s] = [v, "mm"]; }
  for (const j of todo[lg]) { const g = got[j.src]; if (g) put(j, g[0], g[1]); else if (!j.up) stats.failed++; }
}
// keep the cache small: drop what was not used for 21 days
for (const k of Object.keys(C)) if (now - (C[k].t || 0) > 21 * 864e5) delete C[k];
fs.writeFileSync(CF, JSON.stringify(C));
fs.writeFileSync("data/brief.json", JSON.stringify(B, null, 1));
console.log(`i18n: ${stats.jobs} texts needed a translation · ${stats.cache} from cache · ${stats.google} Google · ${stats.ai} AI · ${stats.mm} MyMemory · ${stats.failed} still missing (retried next run)`);
