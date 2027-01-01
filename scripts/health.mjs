// Business Desk health check: looks for gaps in everything the app shows (prices, history, explanations,
// translations, references, news sections, editions, video, memo, agenda) and writes data/health.json.
// Runs after every hourly update; the analyst desk reads it and fixes what needs research.
import fs from "node:fs/promises";
import path from "node:path";
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const rd = async (f, d = null) => { try { return JSON.parse(await fs.readFile(path.join(ROOT, f), "utf8")); } catch { return d; } };
const B = await rd("data/brief.json", {}), V = await rd("data/video.json", {}), MM = await rd("data/memo.json", {}), AN = await rd("data/analyst.json", {});
const now = Date.now(), ageD = d => d ? (now - new Date(d)) / 864e5 : Infinity, ageH = d => d ? (now - new Date(d)) / 36e5 : Infinity;
const issues = [];
const isAr = s => { const t = String(s || ""), a = (t.match(/[\u0600-\u06FF]/g) || []).length, l = (t.match(/[A-Za-z]/g) || []).length; return a > 0 && a >= l * 0.5; };
const add = (sev, where, what, fix) => issues.push({ sev, where, what, fix, level: sev, key: where, text: what });   // level/key/text: the names the analyst desk reads

// prices and history
const WEEKLY = /pet_fea|pet_eu/, NO_EXPL = new Set(["pet_margin"]);
for (const m of B.markets || []) {
  const id = m.id, h = m.hist || {}, d = m.drivers || {};
  if (!isFinite(m.value)) { add("high", id, "no price", "check the source in scripts/update.mjs"); continue; }
  const a = ageD(m.date), lim = WEEKLY.test(id) ? 10 : 4;
  if (a > lim) add(a > 2 * lim ? "high" : "medium", id, `price is ${Math.round(a)} days old (${m.date})`, m.carried ? "source failed; last value carried" : "check the source");
  if (!m.computed) {
    const L = (m.long || []).length;
    for (const k of ["w1", "m1"]) if (h[k] == null && L >= 30) add("medium", id, `missing ${k} change although ${L} days of history exist`, "history fill in update.mjs");
    if (h.m1 == null && L < 30 && !WEEKLY.test(id)) add("low", id, "no 1-month history yet", "fills as daily prices accumulate");
  }
  if (NO_EXPL.has(id)) continue;
  if (!d.en || !d.move) { add("medium", id, "no explanation of the move", "analyst desk / drivers.mjs"); continue; }
  if (!d.fr || !d.i18n || !d.i18n.ar || !isAr(d.i18n.ar.en || (d.i18n.ar.points || [])[0])) add("medium", id, "explanation not translated (FR/AR)", "i18n.mjs translation pass");
  if (!d.outlook) add("low", id, "no outlook", "drivers.mjs");
  // the stated move against today's figures
  const t = String(d.move), hz = /\bday\b|today/i.test(t) ? m.change_pct : /week/i.test(t) ? h.w1 : /3 months|three months/i.test(t) ? h.m3 : /month/i.test(t) ? h.m1 : null;
  const was = /^\s*(up|rose)/i.test(t) ? 1 : /^\s*(down|fell)/i.test(t) ? -1 : 0;
  if (hz != null && Math.abs(hz) >= 0.5 && was && Math.sign(hz) !== was) add("high", id, `explanation describes a ${was > 0 ? "rise" : "fall"} but the price ${hz > 0 ? "rose" : "fell"} ${Math.abs(hz).toFixed(1)}%`, "drivers rerun / analyst desk");
}
// references
for (const r of B.static_rates || []) {
  const a = ageD(r.date), lim = /^beac/.test(r.id) ? 60 : /^rpet/.test(r.id) ? 200 : r.group === "freight" ? 10 : 45;
  if (a > lim) add("medium", "ref:" + r.id, `reference is ${Math.round(a)} days old (${r.date})`, "analyst desk: look for a newer public figure");
}
// news
const cats = (B.categories || []).map(c => c.id), N = B.news || [];
for (const c of cats) { const win = ["accounting", "ideas"].includes(c) ? 192 : ["lebanon"].includes(c) ? 96 : c === "official" ? 168 : 48, n = N.filter(x => x.cat === c && ageH(x.date) <= win).length; if (n < 3) add(n === 0 ? "high" : "medium", "news:" + c, `only ${n} stories in the last ${win} h`, "widen the section's queries in config.json"); }
const S = B.summary || {};
if ((S.en || []).length < 5) add("high", "edition", `edition has ${(S.en || []).length} stories`, "update.mjs summary");
for (const lg of ["fr", "ar"]) if ((S[lg] || []).length !== (S.en || []).length) add("medium", "edition", `${lg} edition has ${(S[lg] || []).length} stories vs ${(S.en || []).length} in English`, "translation pass");
if (ageH(B.summary_at) > 14) add("high", "edition", `edition is ${Math.round(ageH(B.summary_at))} h old`, "update workflow");
const bad = JSON.stringify({ s: B.summary, n: N.slice(0, 60).map(x => [x.title, x.source]), m: (B.markets || []).map(x => x.drivers && [x.drivers.en, x.drivers.move]) }).match(/undefined|NaN|\[object Object\]/g);
if (bad) add("high", "text", `${bad.length} broken values (undefined/NaN) in visible text`, "find the template that prints them");
// video, memo, desk, agenda
if (ageH(V.at) > 14) add("high", "video", `video is ${Math.round(ageH(V.at))} h old`, "update workflow video step");
if (!(V.stories || []).length) add("low", "video", "video has no story list", "update.yml writes stories from plan.json");
if (ageH(MM.at) > 36) add("medium", "playbook", `procurement memo is ${Math.round(ageH(MM.at))} h old (the app falls back to the automatic memo)`, "analyst desk");
const desk = Object.values(AN || {}).map(x => x.at).sort().pop();
if (ageH(desk) > 10) add("medium", "analyst", `analyst desk last wrote ${Math.round(ageH(desk))} h ago`, "check the scheduled task");
const today = new Date().toISOString().slice(0, 10), fut = (B.agenda || []).filter(a => a.date && a.date >= today);
if (!fut.length) add("medium", "agenda", "no upcoming event in the agenda", "analyst desk: add the next BEAC / Fed / ECB / OPEC+ dates");
// Arabic: everything shown in English must also exist in Arabic (i18n.mjs fills it every hour)
{ const en = (B.summary && B.summary.en) || [], ar = (B.summary && B.summary.ar) || [];
  const miss = en.filter((x, k) => !isAr(ar[k] && ar[k].title)).length; if (miss) add(miss > 2 ? "high" : "medium", "arabic:edition", `${miss} of ${en.length} edition stories have no Arabic text`, "i18n.mjs translation pass");
  if (B.takeaway && B.takeaway.en && !isAr(B.takeaway.ar)) add("medium", "arabic:takeaway", "the day's takeaway has no Arabic text", "i18n.mjs");
  const nm = (B.news || []).filter(h => !isAr(h.t && h.t.ar)).length; if (nm > 3) add("medium", "arabic:news", `${nm} headlines have no Arabic title`, "i18n.mjs");
  if (MM.en && !(B.memo_i18n && B.memo_i18n.at === MM.at && isAr(B.memo_i18n.ar && B.memo_i18n.ar.takeaway))) add("medium", "arabic:playbook", "the Playbook memo has no Arabic version yet", "i18n.mjs");
  const O = B.on_this_day || {}, om = Object.values(O.ar || {}).flat().filter(x => x && !isAr(x.text)).length; if (om) add("low", "arabic:otd", `${om} 'On this day' entries have no Arabic text`, "i18n.mjs"); }
const rank = { high: 0, medium: 1, low: 2 };
issues.sort((a, b) => rank[a.sev] - rank[b.sev]);
const out = { at: new Date().toISOString(), ok: !issues.some(i => i.sev === "high"), counts: { high: issues.filter(i => i.sev === "high").length, medium: issues.filter(i => i.sev === "medium").length, low: issues.filter(i => i.sev === "low").length }, issues };
await fs.writeFile(path.join(ROOT, "data", "health.json"), JSON.stringify(out, null, 1));
console.log(`health: ${out.counts.high} high, ${out.counts.medium} medium, ${out.counts.low} low`);
for (const i of issues) console.log(`  [${i.sev}] ${i.where}: ${i.what} -> ${i.fix}`);
