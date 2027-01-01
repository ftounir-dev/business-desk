// Business Desk — internal audit of every market explanation before it is published.
// Runs after drivers.mjs on each update. Two layers:
//  1. Rules (always): economic direction of each cause, non-causes, facts that contradict our own price data,
//     causes that do not add up to the actual move, recommendation claims checked against price history.
//  2. An independent AI reviewer (when quota allows) that re-checks each cause against its source headlines.
// Wrong causes are corrected or removed; every finding is logged in data/audit.json and on the market (drivers.audit).
import fs from "node:fs/promises";
import path from "node:path";
import { verdict } from "./sources.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const FILE = process.env.BD_AUDIT_FILE || path.join(ROOT, "data", "brief.json");
const B = JSON.parse(await fs.readFile(FILE, "utf8"));
const NOW = new Date().toISOString();
const findings = [];
const note = (id, rule, action, text) => { findings.push({ id, rule, action, text: String(text).slice(0, 220) }); console.log(`audit ${id}: ${rule} -> ${action}: ${String(text).slice(0, 110)}`); };

// ---------- rules ----------
const SUPPLY = "export|output|production|crush|harvest|crop|supply|supplies|shipment|yield|mining|refin|pumping|exports|inventor(?:y|ies)|stock(?:s|pile)";
const CUT = "fell|fall|drop|declin|reduc|cut|lower|smaller|shortage|disrupt|halt|ban|attack|war|drought|frost|flood|strike|outage|shut|curb|tight";
const RISE = "rose|rise|rising|higher|record|bumper|increas|surge|jump|grow|ample|abundant|recover|more|boost|expand|glut|surplus|build";
const reBoth = (a, b) => new RegExp(`\\b(?:${a})\\w*\\b[^.,;]{0,30}\\b(?:${b})\\w*|\\b(?:${b})\\w*\\b[^.,;]{0,30}\\b(?:${a})\\w*`, "i");
const EASED_RISK = /\b(fears?|risks?|concerns?|worr\w*|premium|threat\w*)\b[^.]{0,40}\b(eas\w*|strip\w*|remov\w*|ruled out|fad\w*|lower\w*|reduc\w*|subsid\w*)|\b(eas\w*|strip\w*|remov\w*|ruled out|lower\w*|reduc\w*)\b[^.]{0,40}\b(fears?|risks?|concerns?|premium|threat\w*)/i;
const PRICE_VERB = /\b(prices?|futures|values?|quotes?|contracts?)\s+(\w+\s+){0,2}(rose|fell|slid|dropped|climbed|declined|gained|eased|settled \w+|rallied)\b/gi;
const SUPPLY_CUT = reBoth(CUT, SUPPLY), SUPPLY_UP = reBoth(RISE, SUPPLY);
const DEMAND = /demand|buyer|consum|purchas|appetite/i;
const NONCAUSE = [/\b(remained|remain|held|stayed|holding|steady)\b[^.]{0,20}\b(steady|stable|firm|unchanged|flat)\b|\bprices? (were|was) steady\b/i, /\bfailed to (support|lift|help)\b/i, /\bled (miners|producers|sellers|suppliers|processors) to\b/i, /\b(declining|falling|rising|higher|lower) [a-z ]*prices? (led|forced|prompted|caused)\b/i,
  /^(prices?|values?|futures|it)\s+(fell|rose|dropped|slid|climbed|declined|gained)[^.]*\bdespite\b/i, /^(prices?|futures)\s+(fell|rose|dropped|declined)\s+(significantly|sharply|slightly)?\s*over the\b/i];
const METALS = new Set(["gold", "silver"]);
const TXT_DOWN = /\b(weigh(?:ed|ing|s)? on|reduc\w* (?:the )?appeal|pushed (?:\w+ ){0,2}(?:lower|down)|dragg\w* (?:\w+ ){0,3}(?:lower|down)|pressur\w* on (?:prices|values)|keeping pressure)\b/i;
const TXT_UP = /\b(pushed (?:\w+ ){0,2}(?:higher|up)|kept (?:prices|values|it) (?:elevated|high|firm)|support(?:ed|ing|s)? (?:\w+ ){0,2}(?:prices|values|the euro|the dollar)|provid\w* (?:\w+ ){0,3}support|lifted)\b/i;
const HEDGED = /\b(mixed (?:supply )?signals|created debate|potentially|it is unclear|unclear whether)\b/i;
const METAL_UP = /\b(rate[- ]cuts?|easing|lower (interest )?rates|weak(er)? dollar|dollar (fell|weak)|safe[- ]haven|geopolit|(weak|soft|disappoint|drop|fell|declin|slow)\w*[^.]{0,30}\b(data|orders|jobs|payrolls?|gdp|growth|economy|inflation)|\b(data|orders|jobs|payrolls?|gdp|growth|sales)\b[^.]{0,20}\b(dropped|fell|declined|slowed|disappointed|missed))/i;
const METAL_DOWN = /\b(rate[- ]hikes?|rate[- ]hike bets|reduc\w* (?:the )?appeal|higher (yields|rates)|yields? (rose|climb|jump)|strong(er)? dollar|dollar (rose|strength|rall))/i;
// EUR/USD is the price of one euro in dollars: a stronger dollar pushes it DOWN, a stronger euro pushes it UP. USD/XAF is the reverse.
const USD_UP = /\b(dollar (?:\w+ ){0,2}(?:higher|rose|rises|rising|gain\w*|strength\w*|rall\w*|firm\w*|jump\w*)|strong(?:er)? dollar|(?:fed|federal reserve)[^.]{0,30}(?:hike|hawkish)|rate[- ]hike (?:bets|expectations)|(?:us|u\.s\.|treasury) yields? (?:rose|rise|rising|climb\w*|jump\w*|above|higher)|strong (?:u\.s\.|us) (?:economic|data|growth|jobs))/i;
const USD_DOWN = /\b(dollar (?:\w+ ){0,2}(?:lower|fell|falls|falling|slip\w*|dip\w*|weak\w*|eas\w*|declin\w*)|weak(?:er)? dollar|(?:fed|federal reserve)[^.]{0,30}(?:cut|dovish)|rate[- ]cut (?:bets|expectations)|(?:us|u\.s\.|treasury) yields? (?:fell|fall|falling|drop\w*|declin\w*))/i;
const EUR_UP = /\b(ecb[^.]{0,40}(?:hike|hawkish)|euro (?:\w+ ){0,2}(?:rose|gain\w*|strength\w*|rall\w*|firm\w*))/i;
const PEERWORD = { palmoil: /palm(?: oil)?/i, soyoil: /soy(?:bean)?(?: oil)?/i, sunoil: /sunflower(?: oil)?/i, brent: /(?:crude|brent)(?: oil)?/i, gold: /gold/i, silver: /silver/i, cocoa: /cocoa/i };
const SAME = { brent: ["wti"], wti: ["brent"] };
const mk = id => (B.markets || []).find(m => m.id === id);
const moveDir = (d, m) => { const t = String(d.move || ""); if (/^\s*(up|rose|higher|gain)/i.test(t)) return "up"; if (/^\s*(down|fell|lower|drop)/i.test(t)) return "down"; if (/^\s*flat|steady|unchanged/i.test(t)) return "flat"; const c = d.chg ?? m.change_pct; return c > 0 ? "up" : c < 0 ? "down" : "flat"; };

function arrays(d) {   // every list aligned with points, so a removal or flip stays in step in EN, FR and AR
  const L = [d.points];
  if (Array.isArray(d.points_fr)) L.push(d.points_fr);
  for (const lg of ["fr", "ar"]) { if (d.i18n && d.i18n[lg] && Array.isArray(d.i18n[lg].points)) L.push(d.i18n[lg].points); if (d.i18n && d.i18n[lg] && Array.isArray(d.i18n[lg].hows)) L.push(d.i18n[lg].hows); }
  return L;
}
function drop(d, idx) { const L = arrays(d); for (const a of L) if (a !== d.points) a.splice(idx, 1); d.points.splice(idx, 1); }
function flip(d, idx, dir) { d.points[idx].dir = dir; if (Array.isArray(d.points_fr) && d.points_fr[idx] && typeof d.points_fr[idx] === "object") d.points_fr[idx].dir = dir; }

// ---------- answers from our own price data when the news is thin ----------
const SUBS = { sunoil: ["palmoil", "soyoil"], palmoil: ["soyoil", "sunoil"], soyoil: ["palmoil", "sunoil"], pet_fea: ["pet_cn"], pet_cn: ["pet_fea"] };
const valAgo = (q, days) => { const L = (q.long || []).filter(x => Array.isArray(x)); if (!L.length) return null; const t = new Date(L[L.length - 1][0]); t.setDate(t.getDate() - days); const k = L.filter(x => String(x[0]).slice(0, 10) <= t.toISOString().slice(0, 10)).pop(); return k ? +k[1] : null; };
const N = x => Math.round(Math.abs(x)).toLocaleString("en-US");
function substitution(m, dir) {
  for (const sid of SUBS[m.id] || []) {
    const q = mk(sid); if (!q || q.unit !== m.unit || !isFinite(q.value)) continue;
    const a1 = valAgo(m, 30), b1 = valAgo(q, 30); if (a1 == null || b1 == null) continue;
    const g1 = a1 - b1, g0 = m.value - q.value, mq = (q.value / b1 - 1) * 100, mm = (m.value / a1 - 1) * 100;
    if (dir === "down" && g1 > 0 && g0 < g1 * 0.75 && mq > mm) return {
      dir: "down", w: 60, data: true, src: [],
      text: `${m.name} had become ${N(g1)} ${m.unit} dearer than ${q.name} a month ago; the gap has since narrowed to ${N(g0)} (${m.name} ${mm.toFixed(1)}%, ${q.name} ${mq > 0 ? "+" : ""}${mq.toFixed(1)}%).`,
      how: `Refiners and food makers can switch between oils; when one is much dearer, they buy more of the cheaper one, so demand for the dear oil falls and its price moves back toward the others.`,
      fr: { text: `L'${m.id === "sunoil" ? "huile de tournesol" : m.name} était devenue ${N(g1)} ${m.unit} plus chère que ${q.name} il y a un mois ; l'écart s'est réduit à ${N(g0)}.`, how: "Les raffineurs et industriels peuvent passer d'une huile à l'autre : quand l'une est beaucoup plus chère, ils achètent davantage la moins chère, la demande pour la plus chère baisse et son prix se rapproche des autres." },
      ar: { text: `أصبح ${m.name} أغلى من ${q.name} بمقدار ${N(g1)} ${m.unit} قبل شهر؛ وتقلص الفارق منذ ذلك الحين إلى ${N(g0)}.`, how: "يمكن للمصافي والمصنّعين التحول بين الزيوت؛ فعندما يغلو أحدها كثيراً يشترون الأرخص، فيتراجع الطلب على الأغلى ويقترب سعره من الآخرين." } };
    if (dir === "up" && g1 < 0 && g0 > g1 * 0.75 && mq < mm) return {
      dir: "up", w: 60, data: true, src: [],
      text: `${m.name} had become ${N(g1)} ${m.unit} cheaper than ${q.name} a month ago; the gap has since narrowed to ${N(g0)} (${m.name} ${mm > 0 ? "+" : ""}${mm.toFixed(1)}%, ${q.name} ${mq > 0 ? "+" : ""}${mq.toFixed(1)}%).`,
      how: `When one oil is much cheaper, buyers who can switch move to it; that extra demand lifts its price back toward the others.`,
      fr: { text: `${m.name} était devenue ${N(g1)} ${m.unit} moins chère que ${q.name} il y a un mois ; l'écart s'est réduit à ${N(g0)}.`, how: "Quand une huile est nettement moins chère, les acheteurs qui le peuvent s'y reportent ; ce surcroît de demande fait remonter son prix vers celui des autres." },
      ar: { text: `أصبح ${m.name} أرخص من ${q.name} بمقدار ${N(g1)} ${m.unit} قبل شهر؛ وتقلص الفارق منذ ذلك الحين إلى ${N(g0)}.`, how: "عندما يكون زيت أرخص بكثير يتحول إليه المشترون القادرون على ذلك، فيرفع هذا الطلب الإضافي سعره نحو الآخرين." } };
  }
  return null;
}
function volOf(m) { const v = (m.hist || {}).vol_ann; if (isFinite(v) && v > 0) return v;
  const L = (m.long || []).filter(x => Array.isArray(x) && +x[1] > 0).slice(-120); if (L.length < 15) return null;
  const r = [], gaps = []; for (let i = 1; i < L.length; i++) { r.push(Math.log(L[i][1] / L[i - 1][1])); gaps.push((new Date(L[i][0]) - new Date(L[i - 1][0])) / 864e5); }
  const mu = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / (r.length - 1)), step = Math.max(1, gaps.reduce((a, b) => a + b, 0) / gaps.length * 252 / 365);
  return sd * Math.sqrt(252 / step) * 100; }
const HKEY = { 63: "m3", 21: "m1", 5: "w1" };
function horizonMove(d, m) { const t = String(d.move || ""), h = m.hist || {};
  if (/3 months|3 mois/i.test(t)) return [h.m3, 63]; if (/month|mois/i.test(t)) return [h.m1, 21]; if (/week|semaine/i.test(t)) return [h.w1, 5]; return [m.change_pct, 1]; }

function ruleAudit(m) {
  const d = m.drivers; if (!d) return 0; if (!Array.isArray(d.points)) d.points = [];
  let changed = 0;
  // English is the master: a cause written in French in the English list is swapped for its English version or removed
  const FR = t => (String(t).match(/\b(des|les|du|et|une|liée|lié|hausse|baisse|prix|soutenant|poussant|craintes|taux)\b/gi) || []).length >= 3;
  for (let k = d.points.length - 1; k >= 0; k--) if (FR(d.points[k].text)) { note(m.id, "cause written in French in the English text", "removed", d.points[k].text); drop(d, k); changed++; }
  for (let k = d.points.length - 1; k >= 0; k--) {
    const p = d.points[k], t = p.text || "";
    if (NONCAUSE.some(r => r.test(t))) { note(m.id, "not a cause (describes the price or its consequence)", "removed", t); drop(d, k); changed++; continue; }
    // a statement about another market that contradicts our own data
    let bad = false;
    for (const [pid, re] of Object.entries(PEERWORD)) {
      if (pid === m.id || (SAME[m.id] || []).includes(pid)) continue; const q = mk(pid); if (!q || !q.hist || !re.test(t)) continue;
      const m1 = q.hist.m1, m3 = q.hist.m3;
      const P = `(?:${re.source})\\s+(?:oil\\s+)?(?:prices?|markets?|futures|values?)`;
      const saysUp = new RegExp(`\\b(?:rising|higher|stronger|firmer|rallying)\\s+(?:\\w+\\s+)?${P}|${P}\\s+(?:rose|rising|rallied|climbed|gained|firmed)`, "i").test(t);
      const saysDown = new RegExp(`\\b(?:falling|lower|weaker|declining|slumping)\\s+(?:\\w+\\s+)?${P}|${P}\\s+(?:fell|falling|dropped|declined|slumped)`, "i").test(t);
      if ((saysUp && m1 < 0 && m3 < 0) || (saysDown && m1 > 0 && m3 > 0)) { note(m.id, `contradicts our data on ${q.name} (1 month ${m1}%, 3 months ${m3}%)`, "removed", t); bad = true; break; }
    }
    if (bad) { drop(d, k); changed++; continue; }
    // economic direction
    let want = null, why = "";
    const tc = t.replace(PRICE_VERB, " ");                     // the price's own move is not the cause
    if (EASED_RISK.test(t)) { /* a supply RISK that eased pushes prices down: the AI's label is usually right; leave it */ }
    else if (!DEMAND.test(tc) && SUPPLY_CUT.test(tc) && !SUPPLY_UP.test(tc)) { want = "up"; why = "less supply pushes the price up"; }
    else if (!DEMAND.test(tc) && SUPPLY_UP.test(tc) && !SUPPLY_CUT.test(tc)) { want = "down"; why = "more supply pushes the price down"; }
    if (m.id === "eurusd" || m.id === "usdxaf") {
      const usdUp = USD_UP.test(tc) && !USD_DOWN.test(tc), usdDown = USD_DOWN.test(tc) && !USD_UP.test(tc), eurUp = EUR_UP.test(tc);
      const eur = usdUp && !eurUp ? "down" : (usdDown || eurUp) && !usdUp ? "up" : null;   // direction for EUR/USD
      if (eur) { want = m.id === "eurusd" ? eur : (eur === "up" ? "down" : "up"); why = m.id === "eurusd" ? (eur === "down" ? "a stronger dollar pushes EUR/USD down" : "a weaker dollar or stronger euro pushes EUR/USD up") : (eur === "down" ? "a stronger dollar pushes USD/XAF up" : "a weaker dollar pushes USD/XAF down"); }
    }
    if (METALS.has(m.id)) { if (METAL_UP.test(tc) && !METAL_DOWN.test(tc)) { want = "up"; why = "weak data, lower rates or a weaker dollar support precious metals"; } else if (METAL_DOWN.test(tc) && !METAL_UP.test(tc)) { want = "down"; why = "higher rates or a stronger dollar weigh on precious metals"; } }
    if (want && p.dir && p.dir !== want) { note(m.id, `wrong direction: ${why}`, `relabelled ${p.dir} -> ${want}`, t); flip(d, k, want); changed++; }
    if (HEDGED.test(t)) { note(m.id, "not a confirmed cause (hedged or mixed wording)", "removed", t); drop(d, k); changed++; continue; }
    if ((p.dir === "up" && TXT_DOWN.test(t) && !TXT_UP.test(t)) || (p.dir === "down" && TXT_UP.test(t) && !TXT_DOWN.test(t))) { note(m.id, "the wording contradicts the direction (confusing for a reader)", "removed", t); drop(d, k); changed++; continue; }
    if (!p.how) note(m.id, "mechanism missing (how this moves the price is not explained)", "flagged", t);
  }
  // verification: a cause is used only if a tier-1 source or two different outlets report it; the rest is set aside, labelled
  const keepUnc = (d.unconfirmed || []).filter(u => u.at === NOW);
  for (let k = d.points.length - 1; k >= 0; k--) {
    const p = d.points[k], maxAge = { 63: 100, 21: 40, 5: 14, 1: 7 }[horizonMove(d, m)[1]] || 40;
    p.src = [...(p.src || [])].sort((x, y) => String(((d.heads || [])[y - 1] || {}).date || "").localeCompare(String(((d.heads || [])[x - 1] || {}).date || "")));   // newest source first
    const hs = (p.src || []).map(n => (d.heads || [])[n - 1]).filter(Boolean), fresh = hs.filter(h => !h.date || (Date.now() - new Date(h.date)) / 864e5 <= maxAge);
    const srcs = fresh.map(h => h.source), vs = verdict(srcs), vAll = verdict(hs.map(h => h.source));
    if (!p.data && !vs.ok && vAll.ok) {   // well sourced but older than the move: background, not a cause of this move
      d.context = [...(d.context || []), { text: p.text, src: p.src, verify: { level: vAll.level, by: vAll.by } }].slice(-3);
      note(m.id, `sources are older than the move (over ${maxAge} days)`, "moved to background", p.text); drop(d, k); changed++; continue; }
    const dataOk = p.data === true && /\d/.test(p.text || "") && (p.feed || /premium|gap|spread|cheaper|dearer|expensive|discount|relative|than/i.test(p.text || ""));
    const v = vs.ok ? vs : dataOk ? { ok: true, level: "data", by: ["price data"] } : vs;
    p.verify = { level: v.level, by: v.by };
    if (!v.ok) {
      const tr = lg => { const X = d.i18n && d.i18n[lg]; return X ? { text: (X.points || [])[k] || "", how: (X.hows || [])[k] || "" } : null; };
      keepUnc.push({ at: NOW, dir: p.dir, text: p.text, how: p.how || "", src: p.src, by: v.by, fr: Array.isArray(d.points_fr) && d.points_fr[k] ? { text: d.points_fr[k].text, how: d.points_fr[k].how || "" } : tr("fr"), ar: tr("ar") });
      note(m.id, `not verified: only ${v.by.length ? v.by.join(", ") : "no source"} (needs a tier-1 source or two different outlets)`, "set aside as unconfirmed", p.text);
      drop(d, k); changed++;
    }
  }
  d.unconfirmed = keepUnc;
  if (Array.isArray(d.context)) d.context = d.context.filter(c => { const v = verdict((c.src || []).map(n => ((d.heads || [])[n - 1] || {}).source)); c.verify = { level: v.level, by: v.by }; if (!v.ok) note(m.id, "background not verified", "removed", c.text); return v.ok; });
  // PET follows its feedstocks: the change in the raw-material cost of a tonne (0.859 PTA + 0.335 MEG, China futures) is a
  // measured cause, shown as price data. Only when both feedstock markets have a figure for the same period.
  if (/^pet_(cn|fea)$/.test(m.id)) {
    const [pct, days] = horizonMove(d, m), key = HKEY[days], ta = mk("pta_cn"), eg = mk("meg_cn");
    const tp = ta && ta.hist && ta.hist[key], ep = eg && eg.hist && eg.hist[key];
    if (key && isFinite(pct) && isFinite(tp) && isFinite(ep) && ta.local && eg.local && !d.points.some(p => p.feed)) {
      const c1 = ta.local.value * 0.859 + eg.local.value * 0.335, c0 = ta.local.value / (1 + tp / 100) * 0.859 + eg.local.value / (1 + ep / 100) * 0.335;
      const dc = c1 - c0, dcp = (c1 / c0 - 1) * 100, per = { 5: "week", 21: "month", 63: "three months" }[days];
      if (Math.abs(dcp) >= 0.5) {
        const dir = dc > 0 ? "up" : "down", sg = v => (v > 0 ? "+" : "") + v.toFixed(1) + "%";
        const text = `Feedstock costs ${dc > 0 ? "rose" : "fell"} over the ${per}: PTA futures ${sg(tp)} and MEG futures ${sg(ep)} in China, ${dc > 0 ? "adding" : "taking"} about ${Math.abs(Math.round(dc))} RMB to the raw-material cost of a tonne of PET (${sg(dcp)}).`;
        const how = `PTA and MEG are about 85–90% of the cost of making PET, so producers move their bottle-grade offers with them; ${dc > 0 ? "dearer feedstock pushes PET up" : "cheaper feedstock lets PET makers cut prices"}.`;
        const fr = { text: `Les coûts des matières premières ont ${dc > 0 ? "augmenté" : "baissé"} sur la période : contrats PTA ${sg(tp)} et MEG ${sg(ep)} en Chine, soit environ ${Math.abs(Math.round(dc))} RMB ${dc > 0 ? "de plus" : "de moins"} par tonne de PET (${sg(dcp)}).`, how: `Le PTA et le MEG représentent 85 à 90 % du coût du PET : les producteurs alignent leurs prix sur eux.` };
        const ar = { text: `${dc > 0 ? "ارتفعت" : "انخفضت"} كلفة المواد الخام: عقود PTA ${sg(tp)} وMEG ${sg(ep)} في الصين، أي نحو ${Math.abs(Math.round(dc))} يوان للطن من PET (${sg(dcp)}).`, how: `يمثل PTA وMEG نحو 85–90% من كلفة إنتاج PET، فيحرّك المنتجون أسعارهم معهما.` };
        const k = d.points.length;
        d.points.push({ dir, w: 40, data: true, feed: true, src: [], text, how, verify: { level: "data", by: ["Zhengzhou & Dalian futures"] } });
        if (Array.isArray(d.points_fr)) d.points_fr[k] = { dir, w: 40, data: true, src: [], ...fr };
        for (const [lg, X0] of [["fr", fr], ["ar", ar]]) { const X = d.i18n && d.i18n[lg]; if (X) { (X.points = X.points || [])[k] = X0.text; (X.hows = X.hows || [])[k] = X0.how; } }
        note(m.id, "feedstock cost change measured from PTA and MEG futures", "added as price data", text); changed++;
        if (dir === moveDir(d, m)) { d.unexplained = false; delete d.noise; }
      }
    }
  }
  // the news is thin: answer from our own price data, labelled as such
  { const dirM = moveDir(d, m);
    if ((dirM === "up" || dirM === "down") && !d.points.some(p => p.dir === dirM)) {
      const sp = null;   // a narrowing price gap is evidence, not a cause: shown as price data, never as the reason
      if (sp && !d.points.some(p => p.data)) {
        const k = d.points.length; d.points.push({ dir: sp.dir, w: sp.w, data: true, src: [], text: sp.text, how: sp.how, verify: { level: "data", by: ["price data"] } });
        if (Array.isArray(d.points_fr)) d.points_fr[k] = { dir: sp.dir, w: sp.w, data: true, src: [], text: sp.fr.text, how: sp.fr.how };
        for (const lg of ["fr", "ar"]) { const X = d.i18n && d.i18n[lg]; if (X) { (X.points = X.points || [])[k] = sp[lg].text; (X.hows = X.hows || [])[k] = sp[lg].how; } }
        note(m.id, "no news cause for the move: explained from our price data (relative price vs a substitute)", "added", sp.text); changed++; d.unexplained = false;
      }
      // a small move inside the usual range needs no news cause: say so
      const [pct, days] = horizonMove(d, m), vol = volOf(m);
      if (!d.points.some(p => p.dir === dirM) && isFinite(pct) && (isFinite(vol) && vol > 0 || Math.abs(pct) < 2)) {
        const band = isFinite(vol) && vol > 0 ? vol * Math.sqrt(days / 252) : 2;
        if (Math.abs(pct) < band) { d.noise = { pct: +pct.toFixed(2), band: +band.toFixed(1) };
          d.en = `A normal fluctuation: ${pct > 0 ? "+" : ""}${pct.toFixed(1)}% is inside this market's usual range of about ±${band.toFixed(1)}% over this period, so no specific event is needed to explain it.`;
          if (!(isFinite(vol) && vol > 0)) { d.en = `A small move (${pct > 0 ? "+" : ""}${pct.toFixed(1)}%): no market-moving news was reported for this period.`; d.fr = `Un mouvement limité (${pct > 0 ? "+" : ""}${pct.toFixed(1)} %) : aucune information de nature à faire bouger le marché n'a été publiée sur la période.`; }
          d.fr = `Une fluctuation normale : ${pct > 0 ? "+" : ""}${pct.toFixed(1)} % reste dans la fourchette habituelle de ce marché (environ ±${band.toFixed(1)} % sur cette période) ; aucun événement particulier n'est nécessaire pour l'expliquer.`;
          if (d.i18n && d.i18n.fr) d.i18n.fr.en = d.fr; if (d.i18n && d.i18n.ar) d.i18n.ar.en = !(isFinite(vol) && vol > 0) ? `حركة محدودة (${pct.toFixed(1)}%): لم تُنشر أخبار مؤثرة في السوق خلال هذه الفترة.` : `تذبذب طبيعي: ${pct.toFixed(1)}% ضمن النطاق المعتاد لهذه السوق (نحو ±${band.toFixed(1)}% خلال هذه الفترة)، فلا حاجة لحدث محدد لتفسيره.`;
          d.unexplained = false; note(m.id, "move inside the usual range", "explained as a normal fluctuation", d.en); changed++; }
      }
      // part of a wider move: a closely linked market moved the same way over the same period
      const [pct0, days0] = horizonMove(d, m), key = HKEY[days0];
      if (!d.points.some(p => p.dir === dirM) && !d.noise && key && isFinite(pct0)) {
        for (const c of (d.corr_data || []).filter(c => Math.abs(c.r) >= 0.6)) {
          const q = mk(c.peer); const qp = q && q.hist && q.hist[key]; if (!isFinite(qp) || Math.sign(qp) !== Math.sign(pct0) || Math.abs(qp) < 2 || c.r < 0) continue;
          const qd = q.drivers || {}, qc = (qd.points || []).find(p => p.dir === dirM && p.verify && p.verify.level !== "data");
          const per = { 63: "3 months", 21: "a month", 5: "a week" }[days0], perF = { 63: "3 mois", 21: "un mois", 5: "une semaine" }[days0];
          const text = `Part of a wider move: ${q.name} ${qp < 0 ? "fell" : "rose"} ${Math.abs(qp).toFixed(1)}% over ${per} too; the two move together (correlation ${c.r}).` + (qc ? ` Main verified driver: ${qc.text.replace(/\.$/, "")} (${(qc.verify.by || []).join(", ")}).` : "");
          const how = `${m.name} and ${q.name} react to the same forces (interest rates, the dollar, investor flows), so when investors sell or buy one as a group, the other follows, often by more.`;
          const k = d.points.length; d.points.push({ dir: dirM, w: 60, data: true, src: [], text, how, verify: { level: "data", by: ["price data"] } });
          if (Array.isArray(d.points_fr)) d.points_fr[k] = { dir: dirM, w: 60, data: true, src: [], text: `Mouvement d'ensemble : ${q.name} a ${qp < 0 ? "baissé" : "monté"} de ${Math.abs(qp).toFixed(1)} % sur ${perF} également ; les deux évoluent ensemble (corrélation ${c.r}).`, how: `${m.name} et ${q.name} réagissent aux mêmes facteurs (taux, dollar, flux des investisseurs) : quand les investisseurs vendent ou achètent l'un, l'autre suit, souvent plus fortement.` };
          for (const lg of ["fr", "ar"]) { const X = d.i18n && d.i18n[lg]; if (X) { (X.points = X.points || [])[k] = lg === "fr" ? d.points_fr?.[k]?.text || text : `حركة جماعية: ${q.name} ${qp < 0 ? "انخفض" : "ارتفع"} ${Math.abs(qp).toFixed(1)}% خلال الفترة نفسها؛ والسوقان تتحركان معاً (ارتباط ${c.r}).`; (X.hows = X.hows || [])[k] = lg === "fr" ? d.points_fr?.[k]?.how || how : `تتأثر السوقان بالعوامل نفسها (الفائدة والدولار وتدفقات المستثمرين)، فعندما يبيع المستثمرون إحداهما أو يشترونها تتبعها الأخرى، غالباً بقوة أكبر.`; } }
          note(m.id, "no news cause: part of a wider move in a closely linked market", "added", text); changed++; d.unexplained = false; break;
        }
      }
    }
  }
  // shares always add up to 100% of the pressure after removals
  { const tw = d.points.reduce((a, p) => a + (+p.w > 0 ? +p.w : 0), 0); if (tw > 0 && tw !== 100) { d.points.forEach(p => { p.w = Math.round((+p.w > 0 ? +p.w : 0) / tw * 100); }); } }
  // the causes must add up to the move that actually happened
  const dir = moveDir(d, m);
  if (dir === "up" || dir === "down") {
    const opp = dir === "up" ? "down" : "up";
    const same = d.points.filter(p => p.dir === dir), other = d.points.filter(p => p.dir === opp);
    const ws = same.reduce((a, p) => a + (+p.w || 0), 0), wo = other.reduce((a, p) => a + (+p.w || 0), 0);
    if (!d.points.length && !d.noise) { note(m.id, "no cause confirmed by reliable sources", "flagged", d.move); d.unexplained = true; changed++; }
    else if (!same.length && d.points.length) { note(m.id, `no sourced cause explains the ${dir === "up" ? "rise" : "fall"}`, "flagged", d.move); d.unexplained = true; changed++; }
    else if (wo >= ws && wo > 0) {
      const f = 40 / wo, g = 60 / ws;   // the side that won keeps the larger share; the order inside each side is kept
      d.points.forEach(p => { p.w = Math.round((p.dir === dir ? +p.w * g : +p.w * f)); });
      note(m.id, `causes pulling against the ${dir === "up" ? "rise" : "fall"} outweighed those behind it`, "re-weighted 60/40", d.move); changed++;
    }
    d.points.sort((a, b) => (b.dir === dir) - (a.dir === dir) || b.w - a.w);
  }
  { const dirM = moveDir(d, m);
    if ((dirM === "up" || dirM === "down") && /\b(steady|stable|unchanged|flat|held|holding)\b/i.test(d.en || "") && !/\b(fell|rose|drop|declin|gain|lower|higher|up|down)\b/i.test(d.en || "")) {
      note(m.id, "summary says steady while the price moved", "replaced", d.en); d.en = ""; d.fr = ""; for (const lg of ["fr", "ar"]) if (d.i18n && d.i18n[lg]) d.i18n[lg].en = ""; changed++; }
    const cs = (d.corr_src || []).map(n => ((d.heads || [])[n - 1] || {}).source).filter(Boolean);
    if (d.corr && cs.length && !verdict(cs).ok && Array.isArray(d.corr_data) && d.corr_data.length) {
      const lab = r => Math.abs(r) >= 0.6 ? "closely" : Math.abs(r) >= 0.3 ? "partly" : "largely independently of";
      d.corr = "Over 90 days it moves " + d.corr_data.map(c => `${lab(c.r) === "largely independently of" ? "largely independently of" : lab(c.r) + " with"} ${c.name} (${c.r})`).join(", ") + ".";
      d.corr_fr = ""; d.corr_src = []; for (const lg of ["fr", "ar"]) if (d.i18n && d.i18n[lg]) delete d.i18n[lg].corr;
      note(m.id, "correlation explanation rested on an unverified source", "replaced by the computed figures", d.corr); changed++; }
  }
  // no verified cause: the analyst view (labelled) or the verified price data answers instead
  if (!d.points.length || !d.points.some(p => p.dir === moveDir(d, m))) {
    if (d.analysis && /lacks? (a )?(direct|clear|specific|sourced)|no (direct|clear|specific|sourced) (news )?(trigger|catalyst|cause)|without a (clear|direct) (trigger|catalyst)/i.test(d.analysis)) { note(m.id, "the analyst view only says there is no trigger", "not used", d.analysis); d.analysis = ""; }
    if (d.analysis && !d.noise) { d.en = d.analysis; d.fr = d.analysis_fr || d.fr; d.analyst = true; for (const lg of ["fr", "ar"]) if (d.i18n && d.i18n[lg] && d.i18n[lg].analysis) d.i18n[lg].en = d.i18n[lg].analysis; }
  }
  // the one-line summary must agree with the audited causes
  const top = d.points.find(p => p.dir === dir) || (dir !== "up" && dir !== "down" ? d.points[0] : null);
  if (changed && !top && d.unexplained && !d.analyst && !d.noise) {
    d.en = `No cause of this ${dir === "up" ? "rise" : dir === "down" ? "fall" : "move"} is confirmed by reliable sources yet (a tier-1 source or two independent outlets).`;
    d.fr = `Aucune cause de cette ${dir === "up" ? "hausse" : dir === "down" ? "baisse" : "évolution"} n'est encore confirmée par des sources fiables (une source de premier rang ou deux médias indépendants).`;
    for (const lg of ["fr", "ar"]) if (d.i18n && d.i18n[lg]) d.i18n[lg].en = lg === "fr" ? d.fr : `لا يوجد حتى الآن سبب مؤكد لهذا ${dir === "up" ? "الارتفاع" : "الانخفاض"} من مصادر موثوقة (مصدر من الدرجة الأولى أو وسيلتان مستقلتان).`;
    note(m.id, "summary replaced: no reliable cause for the move", "updated", d.move);
  }
  if (changed && top) {
    const i = d.points.indexOf(top);
    d.en = top.text; if (Array.isArray(d.points_fr) && d.points_fr[i]) d.fr = d.points_fr[i].text || d.fr;
    for (const lg of ["fr", "ar"]) if (d.i18n && d.i18n[lg] && d.i18n[lg].points && d.i18n[lg].points[i]) d.i18n[lg].en = d.i18n[lg].points[i];
    note(m.id, "summary rewritten from the audited main cause", "updated", top.text);
  }
  // recommendations: claims checked against price history; advice checked against the outlook
  const o = d.outlook || {}, R = o.reco || {}, h = { ...(m.hist || {}) };
  if (!h.hi52 && Array.isArray(m.long) && m.long.length >= 200) { const v = m.long.map(x => +x[1]).filter(Number.isFinite); h.hi52 = Math.max(...v); h.lo52 = Math.min(...v); }
  for (const role of ["procurement", "finance"]) {
    let r = R[role]; if (!r) continue;
    if (/multi[- ]year highs?|record highs?|all[- ]time highs?/i.test(r) && (!h.hi52 || m.value < 0.9 * h.hi52)) { r = r.replace(/[,;]?\s*[^,;.]*\b(multi[- ]year|record|all[- ]time) highs?\b[^,;.]*/i, "").trim(); note(m.id, `${role} advice claimed a high that the price history does not show (or cannot verify)`, "claim removed", R[role]); }
    if (/multi[- ]year lows?|record lows?/i.test(r) && (!h.lo52 || m.value > 1.1 * h.lo52)) { r = r.replace(/[,;]?\s*[^,;.]*\b(multi[- ]year|record) lows?\b[^,;.]*/i, "").trim(); note(m.id, `${role} advice claimed a low that the price history does not show (or cannot verify)`, "claim removed", R[role]); }
    const md = o.medium && o.medium.dir;
    if ((md === "up" && /\b(trend(ing)? lower|prices? (falling|softening|easing)|softening|wait for (lower|dips))\b/i.test(r)) || (md === "down" && /\b(trend(ing)? higher|prices? (rising|firming)|before (prices|it) (rise|climb))\b/i.test(r)))
      note(m.id, `${role} advice does not match the 3-month outlook (${md})`, "flagged", r);
    // advice must not rest on an FX move that is not happening
    { const e = mk("eurusd"), em = e && e.hist ? e.hist.m1 : null;
      const bad = em < -1 ? /[^.;,]*\b(eur(?:o)? strength|strong(?:er)? euro|euro gains?|weak(?:er)? dollar|dollar weakness)\b[^.;]*/i : em > 1 ? /[^.;,]*\b(dollar strength|strong(?:er)? dollar|weak(?:er)? euro|euro weakness)\b[^.;]*/i : null;
      if (bad && bad.test(r)) { note(m.id, `${role} advice relies on an FX move that is not happening (EUR/USD ${em}% in a month)`, "clause removed", r); r = r.replace(bad, "").replace(/;\s*;/g, ";").replace(/\s*[;,]\s*\.?$/, "").replace(/^[;,\s]+/, "").trim(); if (r && !/[.!]$/.test(r)) r += "."; } }
    if (r !== R[role]) { for (const lg of ["fr", "ar"]) { const X = d.i18n && d.i18n[lg]; if (X && X.reco && X.reco[role]) delete X.reco[role]; if (X && X.outlook && X.outlook.reco && X.outlook.reco[role]) delete X.outlook.reco[role]; } if (o.reco_fr && o.reco_fr[role]) delete o.reco_fr[role]; }
    if (r !== R[role]) R[role] = r.replace(/^[,;\s]+/, "").replace(/\s+([.,;])/g, "$1");
  }
  return changed;
}

// ---------- independent AI reviewer ----------
async function llm(prompt) {
  const CS = process.env.ANTHROPIC_API_KEY ? [] : [process.env.GEMINI_API_KEY && { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: process.env.GEMINI_API_KEY, models: [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"] },
    process.env.GROQ_API_KEY && { url: "https://api.groq.com/openai/v1/chat/completions", key: process.env.GROQ_API_KEY, models: [process.env.GROQ_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "meta-llama/llama-4-maverick-17b-128e-instruct", "meta-llama/llama-4-scout-17b-16e-instruct", "moonshotai/kimi-k2-instruct-0905", "llama-3.1-8b-instant"] }].filter(Boolean);   // Gemini first, Groq if Gemini is out of quota
  if (process.env.ANTHROPIC_API_KEY) {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(120e3), headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 3000, messages: [{ role: "user", content: prompt }] }) });
    if (!r.ok) throw new Error("Anthropic " + r.status); return (await r.json()).content?.map(c => c.text || "").join("");
  }
  if (!CS.length) throw new Error("no AI key");
  let last = "";
  for (const C of CS) for (const model of C.models.filter(Boolean)) {
    try { const r = await fetch(C.url, { method: "POST", signal: AbortSignal.timeout(120e3), headers: { authorization: "Bearer " + C.key, "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 3000, messages: [{ role: "user", content: prompt }] }) });
      if (r.ok) { const t = (await r.json()).choices?.[0]?.message?.content || ""; if (t) return t; } last = model + " " + r.status; } catch (e) { last = model + " " + e.message; }
  }
  throw new Error(last);
}
async function aiAudit(list) {
  const items = [];
  for (const m of list) { const d = m.drivers; (d.points || []).forEach((p, k) => items.push({ ref: `${m.id}#${k}`, market: m.name, move: d.move, dir: p.dir, cause: p.text, sources: (p.src || []).map(n => ((d.heads || [])[n - 1] || {}).title).filter(Boolean) })); }
  if (!items.length) return 0;
  const prompt = `You are the internal auditor of a CFO's market briefing. A wrong direction can cost money. Check each cause independently.
Quotes: EUR/USD = dollars per euro (a stronger dollar pushes it DOWN); USD/XAF = CFA francs per dollar (a stronger dollar pushes it UP; XAF is pegged to the euro).
For each item give "verdict": "up" or "down" = the way this cause pushes THIS market's price by plain economics, whatever the wording of the text says (less supply = up; more supply, weak demand, cheaper substitutes = down; for gold and silver weak data, lower rates or a weaker dollar = up, higher yields or a stronger dollar = down), or "drop" if it is not a cause (a description of the price or a consequence of it) or its sources do not support it.
Be strict but do not invent problems. Return ONLY JSON: {"items": [{"ref": "...", "verdict": "up|down|drop", "why": "max 15 words"}]}
ITEMS:
${JSON.stringify(items)}`;
  const t = await llm(prompt);
  const J = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  let n = 0;
  const byId = {};
  for (const v of J.items || []) { const [id, k] = String(v.ref).split("#"); (byId[id] = byId[id] || []).push({ k: +k, ...v }); }
  for (const [id, vs] of Object.entries(byId)) {
    const m = mk(id); if (!m || !m.drivers) continue; const d = m.drivers;
    for (const v of vs.sort((a, b) => b.k - a.k)) {
      const p = d.points[v.k]; if (!p) continue;
      if (v.verdict === "drop") { note(id, "AI reviewer: " + v.why, "removed", p.text); drop(d, v.k); n++; }
      else if ((v.verdict === "up" || v.verdict === "down") && p.dir && v.verdict !== p.dir) { note(id, "AI reviewer: " + v.why, `relabelled ${p.dir} -> ${v.verdict}`, p.text); flip(d, v.k, v.verdict); n++; }
    }
  }
  return n;
}

// ---------- the analyst desk: researched, sourced explanations written twice a day take priority ----------
let DESK = {}; if (!process.env.BD_AUDIT_FILE) try { DESK = JSON.parse(await fs.readFile(path.join(ROOT, "data", "analyst.json"), "utf8")); } catch {}
for (const [id, A] of Object.entries(DESK)) {
  const m = mk(id); if (!m || !m.drivers || !A || !Array.isArray(A.points) || !A.points.length) continue;
  const d = m.drivers, age = (Date.now() - new Date(A.at)) / 36e5;
  const dirNow = moveDir(d, m), dirA = /^\s*up/i.test(A.move || "") ? "up" : /^\s*down/i.test(A.move || "") ? "down" : null;
  if (age > 36 || (dirA && dirNow !== "flat" && dirA !== dirNow)) continue;   // stale or about a different move: the automatic analysis stands
  const heads = []; const srcOf = list => (list || []).map(h => { heads.push({ title: h.title, source: h.source, url: h.url, date: h.date }); return heads.length; });
  d.points = A.points.map(p => ({ dir: p.dir, w: p.w, text: p.text, how: p.how || "", src: srcOf(p.sources), desk: true }));
  d.heads = heads; d.points_fr = A.points.map((p, k) => ({ dir: p.dir, w: p.w, src: d.points[k].src, text: (p.fr && p.fr.text) || p.text, how: (p.fr && p.fr.how) || p.how || "" }));
  d.i18n = d.i18n || {};
  for (const lg of ["fr", "ar"]) { d.i18n[lg] = { ...(d.i18n[lg] || {}), points: A.points.map(p => (p[lg] && p[lg].text) || p.text), hows: A.points.map(p => (p[lg] && p[lg].how) || p.how || "") }; }
  if (A.move) d.move = A.move; d.en = A.en || d.en; d.fr = A.fr || d.fr; if (A.fr) d.i18n.fr.en = A.fr; if (A.ar) d.i18n.ar.en = A.ar;
  if (Array.isArray(A.context)) d.context = A.context.map(c => ({ text: c.text, src: srcOf(c.sources) }));
  if (A.reco) { d.outlook = d.outlook || {}; d.outlook.reco = { ...(d.outlook.reco || {}), ...A.reco }; }
  d.desk = A.at; delete d.unexplained; delete d.noise; delete d.analyst; d.unconfirmed = [];
  console.log(`audit ${id}: analyst desk explanation applied (${A.at})`);
}

// USD/XAF is EUR/USD turned upside down (XAF fixed at 655.957 per euro): its explanation is always the mirror of EUR/USD's
function mirrorXaf() {
  const x = mk("usdxaf"), e = mk("eurusd"); if (!x || !e || !x.drivers || !e.drivers) return;
  const d = x.drivers, ed = e.drivers, [ecH, days] = horizonMove(ed, e), key = HKEY[days];
  const ec = isFinite(ecH) ? ecH : e.change_pct, c = key && x.hist && isFinite(x.hist[key]) ? x.hist[key] : -ec;
  const per = { 63: "over 3 months", 21: "over a month", 5: "over a week" }[days] || "today", perF = { 63: "sur 3 mois", 21: "sur un mois", 5: "sur une semaine" }[days] || "aujourd'hui";
  d.move = `${c >= 0 ? "Up" : "Down"} ${Math.abs(c).toFixed(1)}% ${per}, to ${x.value.toFixed(1)} XAF per USD (mirror of EUR/USD)`;
  const pts = (ed.points || []).map(p => ({ ...p, dir: p.dir === "up" ? "down" : "up", how: (p.how ? p.how + " " : "") + "The CFA franc is fixed to the euro, so this moves USD/XAF the opposite way.", src: [...(p.src || [])] }));
  d.points = pts; d.heads = ed.heads || []; d.points_fr = []; delete d.noise; delete d.unexplained; d.unconfirmed = [];
  const dir = c < 0 ? "down" : c > 0 ? "up" : "flat";
  d.en = `The CFA franc is fixed to the euro (655.957 XAF per euro), so USD/XAF moves exactly opposite to EUR/USD: ${per} the euro ${ec >= 0 ? "rose" : "fell"} ${Math.abs(ec).toFixed(1)}% against the dollar, so one dollar buys ${Math.abs(c).toFixed(1)}% ${dir === "down" ? "fewer" : "more"} francs.` + (ed.en ? ` Behind the euro's move: ${ed.en.replace(/\.$/, "")}.` : "");
  d.fr = `Le franc CFA est arrimé à l'euro (655,957 XAF pour 1 euro) : l'USD/XAF évolue exactement à l'inverse de l'EUR/USD ; ${perF}, l'euro a ${ec >= 0 ? "progressé" : "reculé"} de ${Math.abs(ec).toFixed(1)} % face au dollar, donc un dollar achète ${Math.abs(c).toFixed(1)} % de francs en ${dir === "down" ? "moins" : "plus"}.`;
  d.i18n = { fr: { ...((d.i18n || {}).fr || {}), en: d.fr, points: [], hows: [] }, ar: { ...((d.i18n || {}).ar || {}), en: `الفرنك الأفريقي مربوط باليورو (655.957 فرنكاً لليورو)، لذا يتحرك الدولار/الفرنك عكس اليورو/الدولار تماماً: ${ec >= 0 ? "ارتفع" : "انخفض"} اليورو ${Math.abs(ec).toFixed(1)}% أمام الدولار، فصار الدولار يشتري فرنكات ${dir === "down" ? "أقل" : "أكثر"} بنسبة ${Math.abs(c).toFixed(1)}%.`, points: [], hows: [] } };
  console.log("audit usdxaf: mirrored from EUR/USD (fixed peg)");
}

// ---------- run ----------
const list = (B.markets || []).filter(m => m.drivers && Array.isArray(m.drivers.points));
let fixed = 0;
for (const m of list) fixed += ruleAudit(m);
let mode = "rules";
if (!process.argv.includes("--rules-only")) {
  try { const n = await aiAudit(list); mode = "rules+ai"; if (n) { fixed += n; for (const m of list) fixed += ruleAudit(m); } }   // re-run the rules after AI changes so weights and summaries stay consistent
  catch (e) { console.log("audit: AI reviewer unavailable (" + e.message.slice(0, 80) + "), rules only"); }
}
mirrorXaf();
for (const m of list) m.drivers.audit = { at: NOW, mode, issues: findings.filter(f => f.id === m.id).length };
B.audit = { at: NOW, mode, checked: list.reduce((a, m) => a + m.drivers.points.length, 0), findings: findings.length };
await fs.writeFile(FILE, JSON.stringify(B, null, 1));
if (!process.env.BD_AUDIT_FILE) {
let H = []; try { H = JSON.parse(await fs.readFile(path.join(ROOT, "data", "audit.json"), "utf8")).runs || []; } catch {}
H = [{ at: NOW, mode, findings }, ...H].slice(0, 60);
await fs.writeFile(path.join(ROOT, "data", "audit.json"), JSON.stringify({ runs: H }, null, 1));
}
console.log(`audit: ${B.audit.checked} causes checked, ${findings.length} findings, mode ${mode}`);
