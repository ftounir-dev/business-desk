// Business Desk — continuous audit and correction (runs at the end of every update, before the brief is published).
// It re-checks the whole brief with fixed rules, corrects what can be corrected, removes what cannot,
// and writes what it did to data/qa.json and to brief.qa. Nothing here asks an AI: every rule is deterministic.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOP_WORTHY, PERSONAL_TRADES, JUNK_SOURCES, JUNK, FLUFF, summaryFits, sectionOk, CG_SOFT, worthIt, placeOf, sameNews, farAway, WEAK_SOURCE, sourceTier, sameEvent } from "./rules.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "data", "brief.json");
const B = JSON.parse(await fs.readFile(FILE, "utf8"));
const found = [], fixed = [];
const note = (area, what, fix) => { found.push({ area, what }); if (fix) fixed.push({ area, what: fix }); };
const M = B.markets || [], by = id => M.find(m => m.id === id);
const days = d => (Date.now() - new Date(d)) / 864e5;

// ---- 1. Prices: the franc CFA peg, impossible values, stale quotes ----
const fx = by("usdxaf"), eu = by("eurusd");
if (fx && eu && isFinite(fx.value) && isFinite(eu.value)) {
  const impl = 655.957 / eu.value, gap = (fx.value / impl - 1) * 100;
  if (Math.abs(gap) > 0.3) { note("prices", `USD/XAF ${fx.value.toFixed(2)} does not match 655.957 / EUR/USD (${impl.toFixed(2)})`, "USD/XAF set from the peg");
    fx.value = impl; }
}
for (const m of M) {
  if (!isFinite(m.value) || m.value <= 0) note("prices", `${m.id}: no valid price`);
  if (m.date && days(m.date) > (m.static || /week|month/i.test((m.unit || "") + (m.period || "")) ? 45 : 6)) note("prices", `${m.id}: last price is from ${String(m.date).slice(0, 10)}`);
  if (isFinite(m.change_pct) && Math.abs(m.change_pct) > 25 && !m.static) { note("prices", `${m.id}: day move ${m.change_pct.toFixed(1)}% looks impossible`, `${m.id}: day move hidden`); m.change_pct = null; }
}

// ---- 2. Histories: a series must reach today without a gap, and its figures must agree with it ----
for (const m of M) {
  const L = (m.long || []).filter(p => p && isFinite(p[1]));
  if (L.length >= 3) {
    const gap = (new Date(L[L.length - 1][0]) - new Date(L[L.length - 2][0])) / 864e5;
    if (gap > 10) { note("history", `${m.id}: series jumps ${Math.round(gap)} days (old data glued to today)`, `${m.id}: history and its % changes removed`); delete m.long; m.hist = {}; continue; }
  }
  const h = m.hist || {};
  if (L.length > 40 && isFinite(h.m1)) {
    const t = Date.now() - 30 * 864e5, a = [...L].reverse().find(p => +new Date(p[0]) <= t);
    if (a) { const c = (L[L.length - 1][1] / a[1] - 1) * 100; if (Math.abs(c - h.m1) > 3) { note("history", `${m.id}: 1M ${h.m1.toFixed(1)}% vs ${c.toFixed(1)}% from its own series`, `${m.id}: 1M recomputed`); h.m1 = +c.toFixed(1); } }
  }
  for (const k of ["w1", "m1", "m3", "m6", "y1"]) if (isFinite(h[k]) && Math.abs(h[k]) > 400) { note("history", `${m.id}: ${k} ${h[k]}% is impossible`, `${m.id}: ${k} removed`); delete h[k]; }
}

// ---- 3. Outlooks: the direction, the most likely price and the range must agree ----
const num = v => parseFloat(String(v ?? "").replace(/[^\d.\-]/g, ""));
for (const m of M) { const o = m.drivers && m.drivers.outlook; if (!o) continue;
  for (const k of ["short", "medium"]) { const z = o[k]; if (!z) continue;
    const r = (String(z.range || "").match(/[\d.,]+/g) || []).map(x => +x.replace(/,/g, "")).filter(isFinite), b = num(z.base);
    if (r.length >= 2 && isFinite(b) && (b < Math.min(r[0], r[1]) || b > Math.max(r[0], r[1]))) { note("outlook", `${m.id} ${k}: most likely ${z.base} outside its range ${z.range}`, `${m.id} ${k}: most likely set to the middle of the range`); z.base = String(+((r[0] + r[1]) / 2).toPrecision(5)); }
    const b2 = num(z.base);
    if (isFinite(b2) && isFinite(m.value)) { const d = (b2 / m.value - 1) * 100, want = d > 0.5 ? "up" : d < -0.5 ? "down" : "sideways";
      // only a real contradiction: "rising" with a lower target, or the reverse
      if ((z.dir === "up" && d < -0.5) || (z.dir === "down" && d > 0.5)) { note("outlook", `${m.id} ${k}: says ${z.dir} but its most likely price is ${d.toFixed(1)}% from today`, `${m.id} ${k}: direction set to ${want}`); z.dir = want; } }
    if (r.length >= 2 && isFinite(m.value) && (Math.max(...r) < m.value * 0.6 || Math.min(...r) > m.value * 1.4)) { note("outlook", `${m.id} ${k}: range ${z.range} is far from today's price`, `${m.id} ${k}: outlook removed`); delete o[k]; }
  } }

// ---- 4. Texts: no company, no "you", no vague currency talk, no empty hedges ----
const DUMB = /\bITE\b|the company\b|your (company|business|beverages|snacks|imports|products|juice|drinks)|l'entreprise\b|(notre|votre) entreprise|vos (boissons|importations|produits|en-cas|fournisseurs)|\b(US )?dollars? or euros?\b|\bUSD or EUR\b|purchasing power remains|if (shipping|logistics)[^.]{0,40}remain stable|financial advice|conseil financier/i;
const EMPTY = /not (?:been )?reported|do(?:es)? not (?:say|give|explain|state)|ne (?:précisent|disent|sont) pas|غير مذكور|لم تذكر/i;
const textOf = o => JSON.stringify(o || "");
for (const m of M) { const d = m.drivers; if (!d) continue;
  if (d.explain && (DUMB.test(textOf(d.explain.en)) || DUMB.test(textOf(d.explain.fr)))) { note("texts", `${m.id}: explanation breaks the writing rules («${(textOf(d.explain.en).match(DUMB) || [""])[0]}»)`, `${m.id}: explanation removed, rewritten next update`); delete d.explain; }
  if (d.roots) for (const lg of ["en", "fr", "ar"]) for (const r of d.roots[lg] || []) {
    if (r.next && EMPTY.test(r.next.a || "")) { if (lg === "en") note("texts", `${m.id}: empty follow-up «${r.next.q}»`, `${m.id}: follow-up removed`); r.next = null; }
    if (EMPTY.test(r.a || "") && (r.a || "").length < 140) { if (lg === "en") note("texts", `${m.id}: "why it happened" says nothing («${r.a.slice(0, 60)}»)`, `${m.id}: answer removed`); r.a = ""; } }
  if (d.roots) for (const lg of ["en", "fr", "ar"]) if (d.roots[lg]) d.roots[lg] = d.roots[lg].filter(r => r.a);
  for (const p of d.points || []) if (/\bITE\b/.test(p.text || "") || /\bITE\b/.test(p.how || "")) { p.text = String(p.text).replace(/\bITE(?: Congo)?\b/g, "buyers"); p.how = String(p.how || "").replace(/\bITE(?: Congo)?\b/g, "buyers"); note("texts", `${m.id}: a cause named the company`, `${m.id}: name removed`); }
  // a cause in the analysis must be confirmed (tier-1 outlet, two outlets, or our own price data): any other goes to "unconfirmed"
  const unv = (d.points || []).filter(p => p.verify && p.verify.ok === false);
  if (unv.length) { d.points = d.points.filter(p => !unv.includes(p)); d.unconfirmed = [...(d.unconfirmed || []), ...unv.map(p => ({ text: p.text, by: (p.verify && p.verify.by) || [] }))];
    note("analysis", `${m.id}: ${unv.length} unconfirmed cause(s) were in the analysis`, `${m.id}: moved to "unconfirmed reports"`); }
  const W = (d.points || []).reduce((t, p) => t + (+p.w || 0), 0);
  if ((d.points || []).length && W && Math.abs(W - 100) > 2) { (d.points || []).forEach(p => { if (p.w) p.w = Math.round(p.w / W * 100); }); note("texts", `${m.id}: weights added up to ${W}%`, `${m.id}: weights rescaled to 100%`); }
}

// ---- 5. News: relevance, junk, age, duplicates; the top five follow his order of interests ----
const bad = h => farAway(h.cat, `${h.title || ""} ${(h.t && h.t.en) || ""}`) || (WEAK_SOURCE(h.source) && !["congo", "official", "lebanon"].includes(h.cat)) || !worthIt(h.cat, `${h.title || ""} ${(h.t && h.t.en) || ""}`, (h.d && h.d.en) || h.desc || h.detail || "") || ["bev", "freight", "cfo"].includes(h.cat) || (sourceTier(h.source) < 3 && JUNK.test(h.desc || "")) || (["congo", "official"].includes(h.cat) && CG_SOFT.test(`${h.title} ${(h.t && h.t.en) || ""}`)) || (h.cat === "cfo" && !sectionOk("cfo", h.title || "", "")) || JUNK.test(h.title || "") || PERSONAL_TRADES.test(h.title || "") || JUNK_SOURCES.test(String(h.source || "").trim()) || FLUFF.test(h.title || "");
const N0 = (B.news || []).length;
B.news = (B.news || []).filter(h => { if (bad(h)) { note("news", `junk: «${(h.title || "").slice(0, 70)}» (${h.source})`, "removed"); return false; }
  if (h.date && days(h.date) > (["accounting", "ideas", "diaspora"].includes(h.cat) ? 8 : 4) && h.cat !== "official") { note("news", `old: «${(h.title || "").slice(0, 70)}» from ${String(h.date).slice(0, 10)}`, "removed"); return false; } return true; });
{ const seen = new Set(); B.news = B.news.filter(h => { const k = String(h.title || "").toLowerCase().replace(/[^a-z0-9à-ÿ ]/g, "").split(" ").filter(w => w.length > 3).slice(0, 6).join(" "); if (k && seen.has(k)) { note("news", `duplicate: «${h.title.slice(0, 70)}»`, "removed"); return false; } seen.add(k); return true; }); }
if (B.summary) for (const lg of Object.keys(B.summary)) { const S = B.summary[lg]; if (!Array.isArray(S)) continue;
  B.summary[lg] = S.filter(x => { if (bad(x)) { if (lg === "en") note("briefing", `junk in today's briefing: «${(x.title || "").slice(0, 70)}»`, "removed"); return false; } return true; }); }
// the top five: at least two Congo/CEMAC stories and one Lebanon story about the economy, money, the state or security, when fresh ones exist
if (B.summary && Array.isArray(B.summary.en)) {
  const label = (cat, lg) => ((B.categories || []).find(c => c.id === cat) || {})[lg] || cat;
  const mk = (h, lg) => ({ level: "med", score: h.score || null, cat: h.cat, source: h.source, date: h.date, img: h.img || null, owner: label(h.cat, lg), title: (h.t && h.t[lg]) || h.title, kind: "news", detail: (h.d && h.d[lg]) || h.desc || "", impact: "", url: h.url });
  for (const [cats, n, name, at] of [[["congo", "official"], 2, "Congo/CEMAC", 0], [["lebanon"], 1, "Lebanon", 2]]) {
    const have = B.summary.en.slice(0, 5).filter(x => cats.includes(x.cat)).length; if (have >= n) continue;
    const used = new Set(B.summary.en.map(x => x.url));
    const add = B.news.filter(h => cats.includes(h.cat) && days(h.date) <= 2 && !used.has(h.url) && !bad(h) && TOP_WORTHY.test(((h.t && h.t.en) || "") + " " + h.title)).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, n - have);
    if (!add.length) { note("briefing", `only ${have} ${name} story in the top five, and no fresh one about the economy or the state to add`); continue; }
    for (const h of add) { for (const lg of Object.keys(B.summary)) if (Array.isArray(B.summary[lg])) B.summary[lg].splice(Math.min(at, B.summary[lg].length), 0, mk(h, lg));
      note("briefing", `the top five lacked ${name} news`, `added «${((h.t && h.t.en) || h.title).slice(0, 70)}»`); } } }

// every story in its right section (Congo = Republic of Congo only; CEMAC-wide and other countries in Africa & CEMAC)
for (const h of B.news || []) { const to = placeOf(h); if (to !== h.cat) { note("news", `in the wrong section (${h.cat}): «${String(h.title).slice(0, 60)}»`, `moved to ${to}`); h.cat = to; } }
if (B.summary) for (const lg of Object.keys(B.summary)) if (Array.isArray(B.summary[lg])) B.summary[lg].forEach(x => { const e = (B.summary.en || []).find(z => z.url === x.url) || x; if (["congo", "official", "africa"].includes(x.cat)) { const to = placeOf({ title: e.title, cat: x.cat }); if (to !== x.cat) { if (lg === "en") note("briefing", `in the wrong section (${x.cat}): «${String(e.title).slice(0, 60)}»`, `moved to ${to}`); x.cat = to; } } });
// the same story from two outlets appears once (the one with a summary, else the first)
{ const keep = []; for (const h of B.news || []) { const j = keep.findIndex(k => (k.cat === "official" ? "congo" : k.cat) === (h.cat === "official" ? "congo" : h.cat) && sameNews(k, h));
    if (j < 0) { keep.push(h); continue; } const k = keep[j], hs = !!((h.d && h.d.en) || h.desc), ks = !!((k.d && k.d.en) || k.desc);
    note("news", `same story twice: «${String(h.title).slice(0, 50)}» / «${String(k.title).slice(0, 50)}»`, "one kept"); if (hs && !ks) keep[j] = h; }
  B.news = keep; }
// one event (e.g. strikes on Iran lifting oil) at most twice across all sections: the most trusted outlets, with a note or summary, are kept
{ const rank = h => sourceTier(h.source) * 4 + (h.note ? 2 : 0) + (((h.d && h.d.en) || h.desc) ? 1 : 0);
  const order = [...(B.news || [])].sort((a, b) => rank(b) - rank(a)), groups = [], drop = new Set();
  for (const h of order) { const t = (h.t && h.t.en) || h.title; const g = groups.find(g => g.some(k => sameEvent((k.t && k.t.en) || k.title, t)));
    if (!g) { groups.push([h]); continue; } if (g.length >= 2) { drop.add(h); note("news", `same event a third time: «${String(t).slice(0, 60)}» (${h.source})`, "removed"); } else g.push(h); }
  B.news = (B.news || []).filter(h => !drop.has(h)); }
// one story appears once in the briefing (same link, or the same story under a reworded title)
if (B.summary) for (const lg of Object.keys(B.summary)) if (Array.isArray(B.summary[lg])) { const seen = new Set(), n0 = B.summary[lg].length;
  B.summary[lg] = B.summary[lg].filter(x => { const k = x.url || x.title; if (seen.has(k)) return false; seen.add(k); return true; });
  if (lg === "en" && B.summary[lg].length < n0) note("briefing", `${n0 - B.summary[lg].length} story repeated in the briefing`, "repeat removed"); }
// wire bylines are not part of a summary ("By Ann Saphir Dec 31 (Reuters) - ")
{ const BY = /^\s*(by [^()]{2,60}?\s+)?([A-Z][a-z]{2,8}\.? \d{1,2}(, \d{4})?\s*)?\((Reuters|AP|AFP|Bloomberg)\)\s*[-–—]\s*/i;
  const cl = v => typeof v === "string" ? v.replace(BY, "").replace(/^\w/, c => c.toUpperCase()) : v;
  for (const h of B.news || []) { if (h.d) for (const k in h.d) h.d[k] = cl(h.d[k]); if (h.desc) h.desc = cl(h.desc); }
  if (B.summary) for (const lg in B.summary) if (Array.isArray(B.summary[lg])) B.summary[lg].forEach(x => { if (x.detail) x.detail = cl(x.detail); }); }
// a summary line must be about its own headline (else it is dropped: no line is better than a wrong one)
for (const h of B.news || []) { const T = [h.title, h.t && h.t.en, h.t && h.t.fr];
  if (h.d && Object.values(h.d).some(v => v) && !Object.values(h.d).some(v => v && summaryFits(v, ...T))) { note("news", `summary does not match its headline: «${String(h.title).slice(0, 60)}»`, "summary removed"); delete h.d; }
  if (h.desc && !summaryFits(h.desc, ...T)) { if (!h.d) note("news", `summary does not match its headline: «${String(h.title).slice(0, 60)}»`, "summary removed"); delete h.desc; } }
if (B.summary && Array.isArray(B.summary.en)) B.summary.en.forEach((x, i) => {
  const n = (B.news || []).find(h => h.url === x.url), T = [x.title, n && n.title, n && n.t && n.t.en, n && n.t && n.t.fr];
  if (x.detail && !summaryFits(x.detail, ...T)) { note("briefing", `summary does not match its headline: «${String(x.title).slice(0, 60)}»`, "summary removed");
    for (const lg of Object.keys(B.summary)) { const y = Array.isArray(B.summary[lg]) && B.summary[lg].find(z => z.url === x.url); if (y) y.detail = ""; } } });

// the briefing is ranked by impact on prices, costs, financing and rules (not by how official the source is), keeping the Congo and Lebanon picks in the top five
if (B.summary && Array.isArray(B.summary.en) && B.summary.en.length > 1) {
  const MOVE = /\b(oil|brent|crude|opec|gas|lng|gold|copper|cocoa|sugar|wheat|palm|prices?|prix|inflation|currenc\w*|devises?|dollar|euro|franc|xaf|fcfa|exchange rate|taux|interest rates?|rates? (cuts?|hikes?|rises?)|fed|federal reserve|central banks?|treasur\w*|ecb|bce|beac|cobac|bvmac|bonds?|obligat\w*|eurobond\w*|debt|dette|imf|fmi|world bank|budget|tax\w*|impôts?|tva|vat|tariffs?|customs|douanes?|subsid\w*|fuel|carburant|strikes?|grèves?|sanctions?|war|guerre|attacks?|blockade|shortages?|pénurie|supply|exports?|imports?|bank\w*|banque\w*|credit|crédit|liquidit\w*|recession|growth|croissance|gdp|pib|markets?|marchés?|stocks?|yields?)\b/gi;
  const SOFT = /\b(greetings?|vœux|voeux|message (of|to) (the )?nation|organi[sz]ing (the )?ministry|portant organisation|condolences?|congratulat\w*|anniversar\w*|celebrat\w*|festivit\w*|awards?|toys?|jouets?|appoint\w*|nomm\w*|ceremony|cérémonie|(said to )?picks?|to (lead|head|run|chair)|names? (new )?(ceo|cfo|chair\w*|head|chief)|steps? down|resigns?|successor|promot\w*|share issue|third-party allotment)\b/i;
  const score = x => { const t = `${x.title} ${x.detail || ""}`; const hits = new Set((t.match(MOVE) || []).map(w => w.toLowerCase())).size;
    return Math.min(hits, 4) * 2 + (x.level === "high" ? 2 : 0) + (TOP_WORTHY.test(t) ? 1 : 0) - (SOFT.test(x.title) ? 4 : 0) - (x.date && days(x.date) > 1 ? 1 : 0); };
  for (const lg of Object.keys(B.summary)) if (Array.isArray(B.summary[lg])) B.summary[lg].forEach(x => { const e = B.summary.en.find(z => z.url === x.url) || x; if (SOFT.test(e.title)) { if (x.level === "high") x.level = "med"; if (+x.score >= 5) x.score = 3; } });   // a ceremony is not "high impact"
  const before = B.summary.en.map(x => x.url).join("|");
  let order = B.summary.en.map((x, i) => ({ x, i, s: score(x) })).sort((a, b) => b.s - a.s || a.i - b.i).map(o => o.x);
  { const req = [];   // the picks for his order of interests stay in the top five
    for (const [cats, n] of [[["congo", "official"], 2], [["lebanon"], 1]]) req.push(...order.filter(x => cats.includes(x.cat)).slice(0, n));
    const top = [...req, ...order.filter(x => !req.includes(x))].slice(0, 5); top.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    order = [...top, ...order.filter(x => !top.includes(x))]; }
  const pos = new Map(order.map((x, i) => [x.url, i]));
  if (order.map(x => x.url).join("|") !== before) { for (const lg of Object.keys(B.summary)) if (Array.isArray(B.summary[lg])) B.summary[lg].sort((a, b) => (pos.get(a.url) ?? 99) - (pos.get(b.url) ?? 99));
    for (const lg of Object.keys(B.summary)) if (Array.isArray(B.summary[lg])) B.summary[lg].forEach((x, i) => { x.level = i === 0 ? "high" : x.level; });
    note("briefing", "briefing order was not by impact", `top story now «${String(order[0].title).slice(0, 60)}»`); } }

// ---- report ----
const report = { at: new Date().toISOString(), checked: { markets: M.length, news: N0, briefing: (B.summary && B.summary.en || []).length }, found: found.length, fixed: fixed.length, issues: found.slice(0, 200), corrections: fixed.slice(0, 200) };
B.qa = { at: report.at, found: found.length, fixed: fixed.length };
await fs.writeFile(FILE, JSON.stringify(B));
let H = []; try { H = JSON.parse(await fs.readFile(path.join(ROOT, "data", "qa.json"), "utf8")).history || []; } catch {}
H.push({ at: report.at, found: found.length, fixed: fixed.length }); H = H.slice(-200);
await fs.writeFile(path.join(ROOT, "data", "qa.json"), JSON.stringify({ ...report, history: H }, null, 1));
console.log(`qa: ${found.length} issues found, ${fixed.length} corrected`);
for (const f of found.slice(0, 40)) console.log(`qa: [${f.area}] ${f.what}`);
