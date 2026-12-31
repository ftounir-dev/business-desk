// Business Desk — continuous audit and correction (runs at the end of every update, before the brief is published).
// It re-checks the whole brief with fixed rules, corrects what can be corrected, removes what cannot,
// and writes what it did to data/qa.json and to brief.qa. Nothing here asks an AI: every rule is deterministic.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOP_WORTHY, PERSONAL_TRADES, JUNK_SOURCES, JUNK, FLUFF } from "./rules.mjs";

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
const bad = h => JUNK.test(h.title || "") || PERSONAL_TRADES.test(h.title || "") || JUNK_SOURCES.test(String(h.source || "").trim()) || FLUFF.test(h.title || "");
const N0 = (B.news || []).length;
B.news = (B.news || []).filter(h => { if (bad(h)) { note("news", `junk: «${(h.title || "").slice(0, 70)}» (${h.source})`, "removed"); return false; }
  if (h.date && days(h.date) > 4 && h.cat !== "official") { note("news", `old: «${(h.title || "").slice(0, 70)}» from ${String(h.date).slice(0, 10)}`, "removed"); return false; } return true; });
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

// ---- report ----
const report = { at: new Date().toISOString(), checked: { markets: M.length, news: N0, briefing: (B.summary && B.summary.en || []).length }, found: found.length, fixed: fixed.length, issues: found.slice(0, 200), corrections: fixed.slice(0, 200) };
B.qa = { at: report.at, found: found.length, fixed: fixed.length };
await fs.writeFile(FILE, JSON.stringify(B));
let H = []; try { H = JSON.parse(await fs.readFile(path.join(ROOT, "data", "qa.json"), "utf8")).history || []; } catch {}
H.push({ at: report.at, found: found.length, fixed: fixed.length }); H = H.slice(-200);
await fs.writeFile(path.join(ROOT, "data", "qa.json"), JSON.stringify({ ...report, history: H }, null, 1));
console.log(`qa: ${found.length} issues found, ${fixed.length} corrected`);
for (const f of found.slice(0, 40)) console.log(`qa: [${f.area}] ${f.what}`);
