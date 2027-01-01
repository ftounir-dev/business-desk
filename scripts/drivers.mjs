// Business Desk — what is moving each market, and where it may go.
// For every item in Markets (live prices and reference rates): fresh headlines (Google News, last days),
// then AI in small batches: (1) the main triggers, from those headlines only; (2) a plain explanation and a
// 2-week / 3-month outlook, as an independent analyst using the price history.
// Runs as its own step after the build, refreshes every 6 hours (or after a big move), keeps the last result otherwise.
import fs from "node:fs/promises";
import path from "node:path";
import { execSync } from "node:child_process";
import { tierOf, TOP_SITES, verdict } from "./sources.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const FILE = path.join(ROOT, "data", "brief.json");
const T0 = Date.now(), BUDGET = 14 * 60e3, left = () => BUDGET - (Date.now() - T0);
const log = (x) => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] drivers: ${x}`);

const B = JSON.parse(await fs.readFile(FILE, "utf8"));
let P = {}; try { P = JSON.parse(execSync("git show HEAD:data/brief.json", { cwd: ROOT, maxBuffer: 64e6 }).toString()); } catch {}

// [search, note for the analyst, language, country]
const DQ = {
  usdxaf: ["dollar euro exchange rate", "XAF is pegged to the euro (655.957 XAF per EUR), so USD/XAF moves inversely to EUR/USD"],
  eurusd: ["EUR/USD euro dollar"], brent: ["oil prices Brent OPEC"], wti: ["oil prices WTI crude"],
  gold: ["gold price"], silver: ["silver price"], cocoa: ["cocoa prices"],
  palmoil: ["palm oil prices"], sunoil: ["sunflower oil prices"], soyoil: ["soybean oil prices"],
  pta_cn: ["PTA futures China purified terephthalic acid prices", "PTA is the main raw material of PET (0.859 t per t of PET)"], meg_cn: ["MEG ethylene glycol prices China futures", "MEG is the second raw material of PET (0.335 t per t of PET)"], px_cn: ["paraxylene PX prices Asia", "Paraxylene is the feedstock of PTA, made from crude oil"],
  pet_cn: ["PET resin prices China OR paraxylene OR \"polyester chips\""], pet_fea: ["PET resin prices Asia OR \"bottle grade PET\""], pet_eu: ["PET resin prices Europe"],
  sugar: ["sugar prices raw sugar futures", "ICE No.11 raw sugar, converted to USD per tonne; the main sweetener cost for soft drinks and juices"],
  wheat: ["wheat prices futures"], maize: ["corn prices futures maize", "maize also drives glucose syrup and HFCS costs"],
  coffee: ["coffee prices arabica futures"], ojuice: ["orange juice futures prices FCOJ", "frozen concentrated orange juice, a benchmark for juice concentrate costs"],
  natgas: ["natural gas prices Henry Hub"], diesel: ["diesel prices heating oil futures ULSD", "NY Harbor ULSD, the benchmark for diesel and gasoil; drives trucking and generator costs"],
  alu: ["aluminium prices LME OR aluminum price", "aluminium is the raw material of beverage cans"], copper: ["copper prices"],
  usdcny: ["yuan dollar exchange rate PBOC", "a weaker yuan (higher USD/CNY) makes Chinese goods cheaper in dollars"],
  gbpusd: ["pound sterling dollar exchange rate Bank of England"], usdngn: ["naira dollar exchange rate CBN Nigeria", "Nigeria is CEMAC's large neighbour; naira swings move cross-border trade and smuggling flows"],
  "s:beac": ["BEAC taux directeur OR \"politique monétaire\" BEAC", "BEAC policy rate (TIAO), set by the BEAC Monetary Policy Committee", "fr", "CM"],
  "s:beac_timp": ["BEAC marché monétaire OR liquidité banques CEMAC", "CEMAC interbank rate, follows BEAC liquidity operations", "fr", "CM"],
  "s:beac_fpm": ["BEAC facilité de prêt marginal OR taux BEAC", "BEAC marginal lending facility rate", "fr", "CM"],
  "s:pet_cn": ["PET resin prices China"], "s:pet_eu": ["PET resin prices Europe"], "s:pet_af": ["PET resin prices Africa"],
  "s:rpet_eu_fgp": ["recycled PET rPET prices Europe"], "s:rpet_eu_flake": ["rPET flake prices Europe recycling"]
};
const item = (b, id) => id.startsWith("s:") ? (b.static_rates || []).find(r => r.id === id.slice(2)) : (b.markets || []).find(m => m.id === id);
const ids = Object.keys(DQ).filter(id => item(B, id));
const prev = Object.fromEntries(ids.map(id => [id, item(P, id) && item(P, id).drivers]).filter(([, d]) => d));

const force = process.argv.includes("--force");
const stale = force || ids.some(id => { const p = prev[id], m = item(B, id); const md = /^\s*up/i.test(p && p.move || "") ? "up" : /^\s*down/i.test(p && p.move || "") ? "down" : null; return !p || p.srcv !== 6 || (md && !(p.points || []).some(x => x.dir === md && x.verify && x.verify.level !== "data") && (!p.grounded || Date.now() - new Date(p.grounded) > 6 * 36e5)) || !p.outlook || p.points === undefined || p.corr_data === undefined || !p.i18n || !p.i18n.ar || (p.points.length && (!p.points[0].src || p.points[0].w === undefined || !p.points[0].how)) || (p.outlook.short && p.outlook.short.base === undefined) || !p.outlook.reco || /XAF depreciat|depreciation of the XAF|weaker XAF/i.test(JSON.stringify(p.outlook.reco)) || Date.now() - new Date(p.at || 0) > 6 * 36e5 || (p.chg != null && Math.abs((m.change_pct || 0) - p.chg) > 1); });
if (!stale) { for (const id of ids) item(B, id).drivers = prev[id]; await fs.writeFile(FILE, JSON.stringify(B, null, 1)); log("still fresh, kept"); process.exit(0); }

// ---- Headlines ----
const tag = (b, t) => { const m = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/<[^>]+>/g, "").trim() : ""; };
async function heads(q, hl = "en-US", gl = "US", days = 3) {
  try {
    const r = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:" + days + "d")}&hl=${hl}&gl=${gl}&ceid=${gl}:${hl.split("-")[0]}`, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
    const x = await r.text();
    return [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]).map(b => { const source = tag(b, "source"); let title = tag(b, "title"); if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
      return { title, source: source || "Google News", url: tag(b, "link"), date: new Date(tag(b, "pubDate") || Date.now()).toISOString() }; }).filter(h => h.title).slice(0, 6);
  } catch { return []; }
}
const H = {};
await Promise.all(ids.map(async id => { const [q, , hl, gl] = DQ[id];
  // the most reliable outlets first (wires, price agencies, official bodies), then the wider press
  const top = id.startsWith("s:") ? [] : await heads(q.replace(/ OR .*$/, "") + " " + TOP_SITES, "en-US", "US", 14);
  const a = await heads(q, hl, gl, id.startsWith("s:") ? 30 : 3), b = id.startsWith("s:") ? [] : await heads(q, hl, gl, 30), seen = new Set();
  H[id] = [...top, ...a, ...b].filter(h => { const k = h.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((x, y) => tierOf(x.source) - tierOf(y.source)).slice(0, 12); }));
// ---- Correlations from the daily price log (real numbers, not opinion) ----
let HJ = {}; try { HJ = JSON.parse(await fs.readFile(path.join(path.dirname(FILE), "history.json"), "utf8")); } catch {}
const seriesOf = id => { const m = item(B, id) || {}; const map = new Map(); for (const p of [...(m.long || []), ...(HJ[id] || [])]) map.set(String(p[0]).slice(0, 10), +p[1]); return map; };
function corr(a, b, days = 90) {
  const A = seriesOf(a), Bm = seriesOf(b), d = [...A.keys()].filter(k => Bm.has(k)).sort().slice(-(days + 1));
  if (d.length < 30) return null;
  const ra = [], rb = []; for (let i = 1; i < d.length; i++) { ra.push(Math.log(A.get(d[i]) / A.get(d[i - 1]))); rb.push(Math.log(Bm.get(d[i]) / Bm.get(d[i - 1]))); }
  const mean = x => x.reduce((s, v) => s + v, 0) / x.length, ma = mean(ra), mb = mean(rb);
  let c = 0, va = 0, vb = 0; for (let i = 0; i < ra.length; i++) { c += (ra[i] - ma) * (rb[i] - mb); va += (ra[i] - ma) ** 2; vb += (rb[i] - mb) ** 2; }
  const r = c / Math.sqrt(va * vb); if (!isFinite(r)) return null;
  const chg = (S, k0, k1) => (S.get(k1) / S.get(k0) - 1) * 100, k30 = d[Math.max(0, d.length - 22)], kl = d[d.length - 1];
  return { r: +r.toFixed(2), n: ra.length, m1a: +chg(A, k30, kl).toFixed(1), m1b: +chg(Bm, k30, kl).toFixed(1) };
}
const PEERS = { sugar: ["maize", "brent"], wheat: ["maize"], maize: ["wheat", "soyoil"], coffee: ["cocoa"], ojuice: ["sugar"], natgas: ["brent"], diesel: ["brent", "wti"], alu: ["copper", "brent"], copper: ["alu"], usdcny: ["eurusd"], gbpusd: ["eurusd"], usdngn: ["brent"], sunoil: ["palmoil", "soyoil", "brent"], palmoil: ["soyoil", "sunoil", "brent"], soyoil: ["palmoil", "sunoil", "brent"], brent: ["wti", "eurusd"], wti: ["brent"],
  gold: ["eurusd", "silver"], silver: ["gold"], eurusd: ["gold", "brent"], usdxaf: ["eurusd"], cocoa: ["eurusd"], pet_cn: ["brent"], pet_fea: ["brent", "pet_cn"], pet_eu: ["brent", "eurusd"] };
const CORR = {}; for (const id of ids) { const L = (PEERS[id] || []).filter(x => item(B, x)).map(x => { const c = corr(id, x); return c && { peer: x, name: item(B, x).name, ...c }; }).filter(Boolean); if (L.length) CORR[id] = L; }
const corrText = id => (CORR[id] || []).map(c => `${c.name}: correlation of daily moves ${c.r} over ${c.n} days; last month this item ${c.m1a > 0 ? "+" : ""}${c.m1a}% vs ${c.m1b > 0 ? "+" : ""}${c.m1b}%`).join("\n");

// ---- AI ----
async function llm(prompt, maxTokens) {
  if (process.env.ANTHROPIC_API_KEY) {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(Math.min(150e3, left())),
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }) });
    if (!r.ok) throw new Error("Anthropic " + r.status);
    return (await r.json()).content?.map(c => c.text || "").join("");
  }
  // Gemini first, then Groq (when its key is set) if Gemini is out of quota
  const CS = [process.env.GEMINI_API_KEY && { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: process.env.GEMINI_API_KEY, models: [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"] },
    process.env.GROQ_API_KEY && { url: "https://api.groq.com/openai/v1/chat/completions", key: process.env.GROQ_API_KEY, models: [process.env.GROQ_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "meta-llama/llama-4-maverick-17b-128e-instruct", "meta-llama/llama-4-scout-17b-16e-instruct", "moonshotai/kimi-k2-instruct-0905", "llama-3.1-8b-instant"] }].filter(Boolean);
  if (!CS.length) throw new Error("no AI key");
  let last = "";
  for (let round = 0; round < 3; round++) for (const C of CS) for (const model of C.models.filter(Boolean)) {
    if (left() < 25e3) throw new Error("time budget used up");
    if (DEAD.has(model)) continue;   // a model that does not exist, or is out of quota for the day, is not asked again in this run
    try {
      const r = await fetch(C.url, { method: "POST", signal: AbortSignal.timeout(Math.min(150e3, left())), headers: { authorization: "Bearer " + C.key, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }], ...(C.models[1] === "gemini-flash-latest" && !/2\.0/.test(model) ? { reasoning_effort: "low" } : {}) }) });
      if (r.ok) { const t = (await r.json()).choices?.[0]?.message?.content || ""; if (t) return t; }
      const body = r.ok ? "" : await r.text().catch(() => "");
      last = model + " " + r.status;
      if (r.status === 404 || r.status === 400 && /does not exist|not found|decommission/i.test(body) || r.status === 429 && /quota|per day|RPD|TPD/i.test(body)) { DEAD.add(model); log(`ai: ${model} skipped for this run (${r.status}${/quota|per day/i.test(body) ? ", daily quota" : ""})`); continue; }
      if (r.status === 429) { const m = body.match(/try again in ([\d.]+)(m?s)/i), ra = +r.headers.get("retry-after"); const w = Math.min(30e3, ra ? ra * 1e3 : m ? +m[1] * (m[2] === "ms" ? 1 : 1e3) : 8e3); await new Promise(res => setTimeout(res, w)); }
    } catch (e) { last = model + " " + e.message; }
    await new Promise(res => setTimeout(res, 4000 * (round + 1)));
  }
  throw new Error(last);
}
const DEAD = new Set();
// JSON that may be cut short: keep every complete "<id>": {...} entry
function loose(t) {
  const s = t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
  try { return JSON.parse(s); } catch {}
  const out = {};
  for (const m of s.matchAll(/"([a-z_:0-9]+)"\s*:\s*\{/g)) {
    let depth = 0, i = m.index + m[0].length - 1, inStr = false;
    for (; i < s.length; i++) { const c = s[i]; if (inStr) { if (c === "\\") i++; else if (c === '"') inStr = false; } else if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}") { depth--; if (!depth) break; } }
    try { const v = JSON.parse(s.slice(m.index + m[0].length - 1, i + 1)); if (!(m[1] in out) && ids.includes(m[1])) out[m[1]] = v; } catch {}
  }
  return out;
}
const fmtItem = (id) => { const m = item(B, id); return `${m.name}: ${m.value ?? ((m.low ?? "") + "-" + (m.high ?? ""))} ${m.unit || ""}${id.startsWith("s:") ? " (reference rate)" : `, day ${(m.change_pct || 0) > 0 ? "+" : ""}${(m.change_pct || 0).toFixed(2)}%`} (${m.period || m.date || ""})`; };
// Moves over several horizons, with the level they started from, so the "why" covers weeks, not just the last day
const movesOf = (id) => {
  const m = item(B, id), h = m.hist || {}, v = m.value; if (!isFinite(v)) return "";
  const from = (pct) => pct == null ? "" : ` (from about ${(v / (1 + pct / 100)).toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 3 : 0 })})`;
  const parts = [["1 week", h.w1], ["1 month", h.m1], ["3 months", h.m3], ["1 year", h.y1]].filter(([, x]) => x != null).map(([k, x]) => `${k} ${x > 0 ? "+" : ""}${x}%${from(x)}`);
  if (h.hi3m != null) parts.push(`3-month high ${h.hi3m.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 3 : 0 })} (${h.hi3m_date}), low ${h.lo3m.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 3 : 0 })} (${h.lo3m_date})`);
  return parts.length ? "Moves: " + parts.join(" · ") : "";
};
// ---- Verified price data: how this item's price moved against its substitutes (our own daily prices, not opinion) ----
const SUBS = { sunoil: ["palmoil", "soyoil"], palmoil: ["soyoil", "sunoil"], soyoil: ["palmoil", "sunoil"], brent: ["wti"], wti: ["brent"],  pet_fea: ["pet_cn"], pet_cn: ["pet_fea"] };
const valAgo = (id, days) => { const S = seriesOf(id), keys = [...S.keys()].sort(); if (!keys.length) return null; const t = new Date(keys[keys.length - 1]); t.setDate(t.getDate() - days); const k = keys.filter(x => x <= t.toISOString().slice(0, 10)).pop(); return k ? S.get(k) : null; };
const fmtN = x => Math.round(x).toLocaleString("en-US");
// ---- Fact check of AI text: every figure it writes must come from what it was given (the verified causes, our price data,
// the computed costs, the source headlines or articles). A rounded figure counts if it is within 1% of a given one.
function numsOf(t) { return (String(t || "").match(/\d{1,3}(?:[,\u202f\u00a0 ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g) || []).map(n => { n = n.replace(/[\u202f\u00a0 ]/g, ""); if (/^\d+,\d{1,2}$/.test(n)) n = n.replace(",", "."); n = n.replace(/,(?=\d{3}\b)/g, ""); return n.replace(/^(\d+)\.0+$/, "$1"); }); }
function unsupportedNums(t, src) {
  t = String(t || "").replace(/\b\d{1,3}\s?(hours?|h|days?|weeks?|months?|years?|heures?|jours?|semaines?|mois|ans?)\b|\b24\/7\b|\bG(7|20)\b|\bQ[1-4]\b/gi, " ");
  const have = numsOf(src).map(parseFloat).filter(isFinite);
  return [...new Set(numsOf(t))].filter(n => { const v = parseFloat(n); if (!isFinite(v) || (v < 10 && !/\./.test(n))) return false;   // small whole numbers are often words
    if (v >= 1990 && v <= 2035 && !/\./.test(n)) return false;   // years
    return !have.some(h => h === v || (Math.abs(v) >= 1 && Math.abs(h - v) / Math.abs(v) <= (Math.abs(v) >= 100 ? 0.01 : 0.005))); });
}
// The cost in francs CFA, computed (never estimated by the AI): XAF is fixed to the euro (655.957), so a dollar price in XAF
// moves with the price AND with the dollar. Gives the XAF price now and a month / three months ago, and how much of the change came from each.
function xafFacts(id) {
  const m = item(B, id), fx = item(B, "usdxaf"); if (!m || !fx || !isFinite(m.value) || !isFinite(fx.value) || !/^USD\//.test(m.unit || "") || id === "usdxaf") return "";
  const h = m.hist || {}, fh = fx.hist || {}, unit = (m.unit || "").replace(/^USD\//, ""), r = v => Math.round(v).toLocaleString("en-US");
  const now = m.value * fx.value, line = [`Cost in francs CFA (computed): 1 ${unit} costs ${r(now)} XAF today (${m.value} USD at ${fx.value.toFixed(1)} XAF per USD).`];
  for (const [k, lb] of [["m1", "a month ago"], ["m3", "three months ago"]]) { const p = h[k], f = fh[k]; if (!isFinite(p) || !isFinite(f)) continue;
    const then = now / (1 + p / 100) / (1 + f / 100), ch = (now / then - 1) * 100;
    line.push(`${lb}: ${r(then)} XAF, so ${ch >= 0 ? "+" : ""}${ch.toFixed(1)}% in XAF = price ${p >= 0 ? "+" : ""}${p.toFixed(1)}% in USD and the dollar ${f >= 0 ? "+" : ""}${f.toFixed(1)}% against the XAF.`); }
  return line.join(" ");
}
function dataFacts(id) {
  const m = item(B, id); if (!m || !isFinite(m.value)) return "";
  const out = [];
  for (const sid of SUBS[id] || []) { const q = item(B, sid); if (!q || !isFinite(q.value) || q.unit !== m.unit) continue;
    const now = m.value - q.value, a1 = valAgo(id, 30), b1 = valAgo(sid, 30), a3 = valAgo(id, 91), b3 = valAgo(sid, 91);
    const g1 = a1 != null && b1 != null ? a1 - b1 : null, g3 = a3 != null && b3 != null ? a3 - b3 : null;
    out.push(`${m.name} vs ${q.name}: gap now ${now >= 0 ? "+" : ""}${fmtN(now)} ${m.unit}` + (g1 != null ? `, a month ago ${g1 >= 0 ? "+" : ""}${fmtN(g1)}` : "") + (g3 != null ? `, 3 months ago ${g3 >= 0 ? "+" : ""}${fmtN(g3)}` : "")); }
  return out.join("\n");
}
const chunks = []; for (let i = 0; i < ids.length; i += 5) chunks.push(ids.slice(i, i + 5));

const WHY = {};
async function whyFor(ch, deep) {
  try {
    const t = await llm(`${deep ? "SECOND, DEEPER LOOK: the first pass found no well-sourced cause for the DIRECTION of these moves (e.g. why the price FELL). Use the wider set of headlines and the verified price data; find the real, sourced reasons.\n" : ""}You are a legendary market strategist (think the clarity of Warren Buffett's letters and the market sense of a top commodities and FX trader) explaining price moves to a busy CFO in Brazzaville who buys PET resin, sugar and edible oils, pays suppliers in USD/EUR and earns in XAF (pegged to the euro).
Explain each move directly and professionally, in simple words, as cause and effect, and always one level deeper: never stop at a label like "weak demand", "supply concerns" or "risk sentiment"; say what is behind it (who is buying or selling less, which policy, weather, data or event), as far as the numbered headlines allow. Look at the whole picture: if the price moved a lot over the past weeks or month (more than about 3%), explain that bigger move first, then the day. Use ONLY the headlines given for each item as evidence for the causes; you may add well-known market mechanics to connect them (e.g. "a stronger dollar makes dollar-priced oil dearer for other buyers, so demand and prices ease"). Never invent events or numbers. If the headlines do not explain it, say "No clear news trigger in the sources" and do not guess, not certain.
Reference rates (ids starting with s:) change rarely: say what sets them and whether anything in the headlines could move them.
${ch.map(id => `\n[${id}] ${fmtItem(id)}${movesOf(id) ? "\n" + movesOf(id) : ""}${DQ[id][1] ? "\nNote: " + DQ[id][1] : ""}\n${corrText(id) ? "Correlation with related markets (computed from daily prices):\n" + corrText(id) + "\n" : ""}${dataFacts(id) ? "VERIFIED PRICE DATA (our own daily prices):\n" + dataFacts(id) + "\n" : ""}Headlines (numbered sources):\n${(H[id] || []).map((h, k) => `[${k + 1}] ${h.title} (${h.source}, ${h.date.slice(0, 10)}, reliability tier ${tierOf(h.source)})`).join("\n") || "- none"}`).join("\n")}

RELIABILITY (an internal auditor checks every line and removes failures): a cause is something that HAPPENED and moved the price, never a description of the price itself ("prices fell despite…") or a consequence of it ("lower prices led miners to…"); never state that another market rose or fell unless the correlation figures above show it; never claim a "multi-year" or "record" high or low; for gold and silver, weak economic data, lower rates or a weaker dollar push UP, higher yields or a stronger dollar push DOWN.
DIRECTION: "dir" is the way that cause pushes THIS price, by plain economics, not the way the price moved: less supply (lower output, crushing or exports cut by war, attacks, drought, strikes or bans) pushes prices UP; more supply, weak demand, cheaper substitutes and lost buyers push them DOWN. If the price fell while a cause pushes up, keep it "up", say in its text that it was outweighed, and make sure the "down" causes explain the fall.
WEIGHT: give each cause "w", your estimate of its share of the move in percent (all causes together = 100), from how directly and how strongly the sources tie it to the price; the biggest first.
PRICE DATA: a cause may also rest on the VERIFIED PRICE DATA (e.g. sunflower oil had become far dearer than palm oil, so buyers switched and the gap closed): then set "data": true, quote the numbers from that data in the text, and src may be empty.\nVERIFICATION: a cause is only published if it is backed by one tier-1 source (official body, exchange, wire, price agency) or by two DIFFERENT outlets; so list in "src" EVERY headline that reports it, and prefer causes reported by tier-1 outlets. Tier-3 sources alone are never enough.
STRICT SOURCING: every cause in "points" must be stated or directly implied by one or more of the numbered headlines, and lists them in "src". Prefer causes confirmed by two different outlets. Never write a cause that no headline supports; if the headlines do not explain the move, write fewer points and say so in "en". Never speculate.
CORRELATION: when correlation figures are given, add "corr": one plain sentence that explains how this item moves with its related markets, using the numbers (e.g. "Moves closely with palm oil (0.72) but last month fell 6.6% while palm rose 3.1%: the link broke because ..." only with a sourced reason, citing it in "corr_src").

Return ONLY JSON with these keys: ${ch.join(", ")}. Each:
{"move": "the move that matters, max 12 words, with numbers, e.g. Down 6.5% in a month, from ~1,500 to 1,402",
 "move_fr": "same in French",
 "en": "one short sentence in plain words: the main reason, no percentages",
 "fr": "same in French",
 "corr": "one sentence or empty", "corr_fr": "same in French", "corr_src": [numbers],
 "points": [{"dir": "up|down", "w": 50, "src": [1, 3], "text": "one cause, max 24 words, always going to the root: what happened AND why it happened (e.g. not just 'weak demand' but 'weak demand because Indian buyers cut imports after a duty rise'); no words like 'weighing on' or 'supported' that could contradict dir", "how": "one plain sentence (max 30 words) for a non-trader: the MECHANISM from this event to THIS price - who now buys or sells more or less, and what that does to the price (e.g. 'India is the biggest buyer; when it switches to Argentine oil, Black Sea sellers lose orders and cut prices to find other buyers.')"}, ... 3 or 4 causes, the biggest first],
 "context": [{"src": [2, 4], "text": "max 2 BACKGROUND trends from the headlines that a buyer must know even if they did not move the price today (trade shifts between suppliers, government policy, crops, duties), each saying WHAT is changing, WHY, and what it means for buyers, max 40 words"}],
 "analysis": "ONLY when no cause is backed by tier-1 sources, two outlets or the price data: your expert reading of the move in 2 sentences, built on the price data, correlations and how this market works; say plainly what drives it and what to check. Else empty.", "analysis_fr": "same in French",
 "points_fr": [same in French],
 "tags": ["2-3 very short driver labels"], "tags_fr": ["same in French"]}`, 5500);
    Object.assign(WHY, loose(t));
  } catch (e) { log("why: " + e.message.slice(0, 120)); }
}
for (const ch of chunks) await whyFor(ch);
function build(id) {
  const m = item(B, id), a = WHY[id], p = prev[id];
  m.drivers = a && a.en ? { at: new Date().toISOString(), chg: m.change_pct ?? null, move: String(a.move || "").trim(), move_fr: String(a.move_fr || "").trim(), points: Array.isArray(a.points) ? a.points.slice(0, 4).filter(x => x && x.text) : [], points_fr: Array.isArray(a.points_fr) ? a.points_fr.slice(0, 4).filter(x => x && x.text) : [], en: String(a.en).trim(), fr: String(a.fr || "").trim(), tags: (a.tags || []).slice(0, 3).map(String), tags_fr: (a.tags_fr || []).slice(0, 3).map(String) }
    : p && Date.now() - new Date(p.at || 0) < 36 * 36e5 ? { ...p } : { at: new Date().toISOString(), chg: m.change_pct ?? null, en: "", fr: "", tags: [], tags_fr: [] };
  if (a && a.en) { const keep = x => Array.isArray(x) ? x.map(Number).filter(k => k >= 1 && k <= (H[id] || []).length) : [];
    m.drivers.points = (m.drivers.points || []).map(x => ({ ...x, src: keep(x.src) })).filter(x => x.src.length || (x.data === true && /\d/.test(x.text || "")));   // a cause without a source is dropped
    // sanity check: a supply cut never pushes a price down (unless the text names a demand or price reason)
    const SUPPLY_CUT = /\b(fell|fall|drop|declin|reduc|cut|lower|smaller|shortage|disrupt|halt|ban|attack|war|drought|frost|strike|outage)\w*\b.*\b(export|output|production|crush|harvest|crop|supply|shipment)|\b(export|output|production|crush|harvest|crop|supply|shipment)\w*\b.*\b(fell|fall|drop|declin|reduc|cut|lower|halt|disrupt)/i;
    const DEMAND = /demand|buyer|import|cheap|glut|surplus|record|bumper|competit|substitut|replac|stock build|inventor/i;
    m.drivers.points.forEach((x, k) => { if (x.dir === "down" && SUPPLY_CUT.test(x.text) && !DEMAND.test(x.text)) { x.dir = "up"; if (m.drivers.points_fr && m.drivers.points_fr[k]) m.drivers.points_fr[k].dir = "up"; log(`why ${id}: supply cut relabelled as pushing up`); } });
    const tw = m.drivers.points.reduce((t, x) => t + (+x.w > 0 ? +x.w : 0), 0);
    if (tw > 0) m.drivers.points.forEach((x, k) => { x.w = Math.round((+x.w > 0 ? +x.w : 0) / tw * 100); if (m.drivers.points_fr[k]) m.drivers.points_fr[k].w = x.w; });
    m.drivers.points_fr = (m.drivers.points_fr || []).map(x => ({ ...x, src: keep(x.src) })).filter(x => x.src.length || x.data === true);
    m.drivers.corr = String(a.corr || "").trim(); m.drivers.corr_fr = String(a.corr_fr || "").trim(); m.drivers.corr_src = keep(a.corr_src); }
  m.drivers.corr_data = CORR[id] || []; if (a && a.en) { m.drivers.analysis = String(a.analysis || "").trim(); m.drivers.analysis_fr = String(a.analysis_fr || "").trim(); m.drivers.data_facts = dataFacts(id); }
  m.drivers.heads = (H[id] || []).map(h => ({ title: h.title, source: h.source, url: h.url, date: h.date })); if (a && Array.isArray(a.context)) m.drivers.context = a.context.slice(0, 2).filter(c => c && c.text).map(c => ({ text: String(c.text), src: (Array.isArray(c.src) ? c.src : []).map(Number).filter(k => k >= 1 && k <= (H[id] || []).length) })).filter(c => c.src.length); if (a && a.en) m.drivers.srcv = 6;
  if (!m.drivers.heads.length && p && p.heads) m.drivers.heads = p.heads;
  // never swap a verified explanation for a weaker one: keep the previous verified causes for the same move (up to 7 days)
  if (a && a.en && p && Array.isArray(p.points)) {
    const md = /^\s*up/i.test(m.drivers.move) ? "up" : /^\s*down/i.test(m.drivers.move) ? "down" : null, pmd = /^\s*up/i.test(p.move || "") ? "up" : /^\s*down/i.test(p.move || "") ? "down" : null;
    const newOk = (m.drivers.points || []).some(x => x.dir === md && verdict((x.src || []).map(n => ((m.drivers.heads || [])[n - 1] || {}).source)).ok);
    const prevOk = (p.points || []).some(x => x.dir === md && x.verify && x.verify.level !== "data");
    if (md && md === pmd && !newOk && prevOk && Date.now() - new Date(p.carried_at || p.at || 0) < 7 * 864e5) {
      Object.assign(m.drivers, { points: p.points, points_fr: p.points_fr || [], heads: p.heads || [], en: p.en, fr: p.fr, i18n: p.i18n, carried_at: p.carried_at || p.at });
      log(`${id}: kept the previous verified explanation (the new one was weaker)`);
    }
  }
}
for (const id of ids) build(id);

// ---- Deep research: a move with no verified cause gets more searches (top outlets over 30 days, trade terms) and a second analysis ----
const DEEP = { sunoil: ["sunflower oil prices fall", "sunflower oil Argentina stocks", "vegetable oil prices crude oil", "sunflower oil Black Sea prices", "sunflower oil India imports"], palmoil: ["palm oil Malaysia futures", "palm oil Indonesia exports"], soyoil: ["soyoil futures CBOT", "soybean oil biofuel"],
  cocoa: ["cocoa futures", "cocoa Ivory Coast arrivals"], gold: ["gold prices Reuters", "gold Fed rates"], silver: ["silver prices"], brent: ["oil prices OPEC supply"], wti: ["US crude inventories EIA"], eurusd: ["euro dollar ECB Fed"],
  pet_cn: ["polyester PET China prices paraxylene"], pet_fea: ["PET bottle resin Asia export prices"], pet_eu: ["PET resin Europe prices"] };
const moveDirOf = id => { const d = item(B, id).drivers || {}, t = String(d.move || ""); return /^\s*up/i.test(t) ? "up" : /^\s*down/i.test(t) ? "down" : null; };
const unverified = id => { const d = item(B, id).drivers || {}, md = moveDirOf(id); return !(d.points || []).some(p => (!md || p.dir === md) && verdict((p.src || []).map(n => ((H[id] || [])[n - 1] || {}).source)).ok); };   // no verified cause IN THE DIRECTION of the move
const deepIds = ids.filter(id => !id.startsWith("s:") && WHY[id] && unverified(id) && DEEP[id]);
if (deepIds.length && left() > 150e3) {
  log("deep research for " + deepIds.join(", "));
  await Promise.all(deepIds.map(async id => { const extra = []; for (const q of DEEP[id]) { extra.push(...await heads(q + " " + TOP_SITES, "en-US", "US", 30), ...await heads(q, "en-US", "US", 14)); }
    const seen = new Set((H[id] || []).map(h => h.title.toLowerCase().slice(0, 60)));
    H[id] = [...(H[id] || []), ...extra.filter(h => { const k = h.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })].sort((x, y) => tierOf(x.source) - tierOf(y.source)).slice(0, 20); }));
  for (const ch of deepIds.reduce((a, id, i) => (i % 4 ? a[a.length - 1].push(id) : a.push([id]), a), [])) await whyFor(ch, true);
  for (const id of deepIds) build(id);
}
// ---- Grounded research (Google Search through Gemini): for moves still without a verified cause in their direction ----
const VAGUE = /\b(remained|held|stayed)\b[^.]{0,20}\b(steady|stable|firm|unchanged)\b/i;
const weak = id => { const d = item(B, id).drivers || {}, md = moveDirOf(id); if (!md) return false;
  return !(d.points || []).some(p => p.dir === md && !VAGUE.test(p.text || "") && verdict((p.src || []).map(n => (((d.heads || [])[n - 1]) || {}).source)).ok); };
async function grounded(id) {
  const key = process.env.GEMINI_API_KEY; if (!key) return null;
  const m = item(B, id), d = m.drivers || {};
  const prompt = `Today is ${new Date().toISOString().slice(0, 10)}. Use Google Search to find the REAL, reported reasons for this price move, as a senior commodities analyst would explain it to a CFO who buys this product.
Market: ${m.name} (${m.unit}). Move: ${d.move || movesOf(id)}.
${dataFacts(id) ? "Our verified price data:\n" + dataFacts(id) + "\n" : ""}Rules: use only reports from the last 6 weeks; prefer Reuters, Bloomberg, Fastmarkets, Argus, S&P Global, ICIS, Oils & Fats International, USDA, FAO, UkrAgroConsult; each cause must say WHAT happened, WHY, and HOW it moves this price (less supply = up; more supply, weak demand, cheaper substitutes, falling crude for biofuel-linked oils = down); give causes for BOTH directions if they exist; never describe the price itself as a cause.
Return ONLY JSON: {"points": [{"dir": "up|down", "w": 50, "text": "max 26 words", "how": "max 30 words, the mechanism", "sites": ["domain names of the reports you used, e.g. fastmarkets.com"]}], "en": "one sentence: the main reason"}`;
  for (const model of ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"]) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, { method: "POST", signal: AbortSignal.timeout(Math.min(90e3, left())), headers: { "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ google_search: {} }] }) });
      if (!r.ok) { log(`grounded ${id} ${model}: HTTP ${r.status}`); continue; }
      const J = await r.json(), c = (J.candidates || [])[0] || {}, txt = (c.content?.parts || []).map(x => x.text || "").join("");
      const chunks = (c.groundingMetadata?.groundingChunks || []).map(x => x.web).filter(Boolean);
      const out = loose(txt); if (!out || !Array.isArray(out.points) || !chunks.length) { log(`grounded ${id}: no sourced answer`); continue; }
      return { out, chunks };
    } catch (e) { log(`grounded ${id}: ${e.message.slice(0, 80)}`); }
  }
  return null;
}
const gIds = ids.filter(id => !id.startsWith("s:") && WHY[id]).sort((a, b) => weak(b) - weak(a));   // every market gets a grounded look (weakest explanations first), time and quota permitting
if (gIds.length && left() > 90e3) {
  log("grounded research for " + gIds.join(", "));
  for (const id of gIds) {
    if (left() < 330e3) break;   // keep time for the explanations, the outlook and the translations
    const g = await grounded(id); if (!g) continue;
    const d = item(B, id).drivers, base = (d.heads || []).length;
    // the search results become numbered sources; a cause keeps only sites that the search really returned
    const dom = u => String(u || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
    const heads = g.chunks.map(w => ({ title: w.title || dom(w.uri), source: (w.title || dom(w.uri)).replace(/^www\./, ""), url: w.uri, date: new Date().toISOString() }));
    d.heads = [...(d.heads || []), ...heads];
    const pts = g.out.points.filter(p => p && p.text && /^(up|down)$/.test(p.dir)).map(p => {
      const src = (p.sites || []).flatMap(s0 => heads.map((h, i) => dom(h.source).includes(dom(s0).split(".")[0]) || dom(s0).includes(dom(h.source).split(".")[0]) ? base + i + 1 : null)).filter(Boolean);
      return { dir: p.dir, w: +p.w || 50, text: String(p.text), how: String(p.how || ""), src: [...new Set(src)], grounded: true };
    }).filter(p => p.src.length);
    if (pts.length) { d.points = pts.slice(0, 5); d.points_fr = []; if (g.out.en) d.en = String(g.out.en); d.grounded = new Date().toISOString(); delete d.i18n; log(`grounded ${id}: ${pts.length} sourced causes`); }
  }
}

// ---- "Explain" (the ✨ button in Markets): the move told as a story a CFO can follow — what happened, the chain of causes,
// what it means for a Brazzaville drinks and snacks maker, what to watch. Built ONLY from the verified causes and their
// sources above; refreshed when the causes change or after 36 hours, a few markets per run.
const sigOf = d => (d.points || []).map(p => p.text).join("|").slice(0, 3000);
for (const id of ids) { const d = item(B, id).drivers, p = prev[id]; if (d && !d.explain && p && p.explain && (p.explain.v !== 5 || p.explain.sig === sigOf(d) || Date.now() - new Date(p.explain.at) < 12 * 36e5)) d.explain = p.explain; }
const exIds = ids.filter(id => { const d = item(B, id).drivers; return d && (d.points || []).length && (!d.explain || d.explain.v !== 5 || (d.explain.sig !== sigOf(d) && Date.now() - new Date(d.explain.at) > 6 * 36e5) || Date.now() - new Date(d.explain.at) > 36 * 36e5); })
  .sort((a, b) => { const P = ["sunoil", "palmoil", "soyoil", "sugar", "pet_cn", "brent", "eurusd", "usdxaf"], pa = P.indexOf(a), pb = P.indexOf(b);   // the company's key costs first, then the biggest moves
    return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || Math.abs((item(B, b).hist || {}).m1 || 0) - Math.abs((item(B, a).hist || {}).m1 || 0); }).slice(0, 12);   // up to 12 a run (one call each), time permitting
for (const ch of exIds.map(id => [id])) {   // one market per call: two at once in three languages was often cut short
  if (left() < 330e3) break;   // leave time for the outlook and the translations
  try {
    const facts = ch.map(id => { const m = item(B, id), d = m.drivers || {};
      return `\n[${id}] ${m.name} (${m.unit}), now ${m.value}. ${d.move || movesOf(id)}
${dataFacts(id) ? "Verified price data: " + dataFacts(id) : ""}
${xafFacts(id)}
Verified causes: ${(d.points || []).map(p => `(${p.dir}) ${p.text}${p.how ? " — how: " + p.how : ""} [sources ${(p.src || []).join(",")}]`).join(" | ")}
${d.analysis ? "Analysis: " + d.analysis : ""}
Sources: ${(d.heads || []).slice(0, 24).map((h, i) => `[${i + 1}] ${h.title} (${h.source})`).join(" | ")}
${d.outlook ? "Outlook: 2 weeks " + (d.outlook.short?.dir || "") + " — " + (d.outlook.short?.why || "") + "; 3 months " + (d.outlook.medium?.dir || "") + " — " + (d.outlook.medium?.why || "") : ""}`; }).join("\n");
    const t = await llm(`You explain market moves to a CFO in Central Africa (Brazzaville, CEMAC) whose sector covers drinks, snacks and condiments such as mayonnaise and ketchup; never name any company and never write "the company", "your company", "we" or "us": always speak of the businesses that use or depend on this item; he pays suppliers in USD and EUR and earns in XAF (fixed to the euro at 655.957). He presses an "Explain" button because he wants to understand EXACTLY how and why the market moved, like a senior analyst talking him through it (e.g. "Indian refiners shifted from sunflower to palm oil because palm became cheaper after the import-duty change; India is the largest buyer, so sunflower demand fell...").
STRICT RULES: use ONLY the verified causes, data and sources given; never add a fact, number, date or name that is not in them; if a link in the chain is not in the sources, say it is not confirmed. Plain words, short sentences, explain any jargon (e.g. "refiners: the companies that turn crude oil seeds into cooking oil"). Name who the actors are and where.
For each item write:
- "title": one line, the move and its main reason;
- "what": 2 sentences, what happened to the price and over what period;
- "why": 3 to 5 steps of the cause-and-effect chain, each one sentence, in order (step 1 leads to step 2...), each with its source numbers, "who" (the actor or place in 1-3 words, e.g. "Indian refiners", "Argentina", "Black Sea sellers") and "dir" ("down" if this step pushes the price down, "up" if it pushes it up);
- "key": 2 or 3 key figures taken word for word from the sources, each {"label": "India sunflower imports, Nov", "value": "−48.7%"} (short label, value with its unit);
- "users": the kinds of businesses that use this item directly, max 8 words (e.g. "Mayonnaise, sauce and snack makers; food frying");
- "link": "direct" if it is a direct input for drinks, snacks or condiment makers, otherwise "indirect";
- "means": 2-3 sentences on what the move means for the businesses that use or depend on it (name them: e.g. mayonnaise and sauce makers, snack makers, drinks bottlers, bakeries, transport...), especially those in Central Africa who sell in francs CFA: whether it is a direct input or only an indirect signal (sugar for drinks and ketchup, PET for bottles, edible oils — sunflower, soybean, palm — for mayonnaise and snacks, tomato paste, vinegar, CO2, diesel, packaging...), and the effect on their costs, buying and budgets. When "Cost in francs CFA (computed)" is given, the first sentence must state those figures exactly: what one unit costs in XAF today, the change in XAF over the month, and how much of it came from the price and how much from the dollar (write the figures exactly as given, e.g. "A tonne now costs 838,712 XAF, 7.7% less than a month ago: the price fell 10.6% in dollars, but the stronger dollar (+2.9%) took back part of the saving."). Be concrete: no vague lines such as "pay in USD or EUR", "purchasing power remains tied to the peg" or "if logistics remain stable"; this item is priced in the currency of its unit, so name that currency only;
- "watch": 2-3 short signposts.
Give the same in French ("fr", CEMAC/SYSCOHADA financial French) and Modern Standard Arabic ("ar"), fully translated, numbers and names unchanged.
${facts}
Return ONLY JSON: {"<id>": {"en": {"title": "", "what": "", "key": [{"label": "", "value": ""}], "why": [{"who": "", "dir": "down", "text": "", "src": [1]}], "users": "", "link": "indirect", "means": "", "watch": [""]}, "fr": {...same...}, "ar": {...same...}}}`, 9000);
    const J = loose(t);
    if (ch.length === 1 && J && !J[ch[0]]) { const ks = Object.keys(J).filter(k => J[k] && J[k].en); if (ks.length === 1) J[ch[0]] = J[ks[0]]; else if (J.en) J[ch[0]] = { en: J.en, fr: J.fr, ar: J.ar }; }
    for (const id of ch) { const x = J[id], d = item(B, id).drivers, n = (d.heads || []).length;
      const ok = o => o && o.title && o.what && Array.isArray(o.why) && o.why.length >= 2;
      if (!ok(x && x.en)) { log(`explain ${id}: no usable answer (${!t ? "empty reply" : !J || typeof J !== "object" ? "reply is not JSON, " + String(t).length + " chars" : !x ? "item missing, keys: " + Object.keys(J).slice(0, 4).join(",") : "missing " + ["title", "what", "why"].filter(k => !(x.en || {})[k] || (k === "why" && !((x.en || {}).why || []).length >= 2)).join("/")})`); continue; }
      const fix = o => ok(o) ? { ...o, why: o.why.map(w => ({ text: String(w.text || w), who: String(w.who || "").slice(0, 40), dir: /up/i.test(w.dir) ? "up" : /down/i.test(w.dir) ? "down" : "", src: (Array.isArray(w.src) ? w.src : []).map(Number).filter(k => k >= 1 && k <= n) })), key: (Array.isArray(o.key) ? o.key : []).filter(k => k && k.label && k.value).slice(0, 3).map(k => ({ label: String(k.label).slice(0, 60), value: String(k.value).slice(0, 24) })), link: /^direct/i.test(o.link) ? "direct" : "indirect", users: String(o.users || "").slice(0, 80), watch: (o.watch || []).slice(0, 3).map(String) } : null;
      // fact check: figures must come from the facts given to the AI
      { const fx = /^usd|eur|gbp|cny|xaf/.test(id) ? " 655.957 " + xafFacts("usdxaf") + " " + dataFacts("usdxaf") + " " + (item(B, "usdxaf").value || "") + " " + JSON.stringify(item(B, "usdxaf").hist || {}) + " " + JSON.stringify((item(B, "usdxaf").long || []).slice(-70)) : "";
        const given = facts + fx + " " + xafFacts(id) + " " + dataFacts(id) + " " + (item(B, id).value || "") + " " + JSON.stringify(item(B, id).hist || {}) + " " + JSON.stringify((item(B, id).long || []).slice(-70));
        const said = [x.en.title, x.en.what, x.en.means, ...(x.en.why || []).map(w => w.text || w), ...(x.en.key || []).map(k => k.value)].join(" ");
        const un = unsupportedNums(said, given); if (un.length) { log(`explain ${id}: refused by the fact check (figures not in the sources: ${un.slice(0, 5).join(", ")})`); continue; } }
      // quality gate: a text that names a company, talks to "you", is vague about currencies or hedges with "not reported" is refused, not shown
      const DUMB = /\bITE\b|the company\b|your (company|business|beverages|snacks|imports|products|juice)|l'entreprise\b|(notre|votre) entreprise|vos (boissons|importations|produits|en-cas|fournisseurs)|\b(US )?dollars? or euros?\b|\bUSD or EUR\b|purchasing power remains|if (shipping|logistics)[^.]{0,40}remain stable|not (been )?reported|financial advice/i;
      const bad = [x.en.title, x.en.what, x.en.means, ...(x.en.watch || []), ...(x.en.why || []).map(w => w.text || w)].filter(t => DUMB.test(String(t || "")));
      if (bad.length) { log(`explain ${id}: refused by the quality gate («${String(bad[0]).slice(0, 80)}»)`); continue; }
      d.explain = { en: fix(x.en), fr: fix(x.fr), ar: fix(x.ar), sig: sigOf(d), v: 5, at: new Date().toISOString() }; log(`explain ${id}: written`); }
  } catch (e) { log("explain: " + e.message.slice(0, 120)); }
}

// ---- "Behind the move": one level deeper than the chain of causes. Not "why sunflower oil fell" but WHY its causes happened:
// why Indian demand fell, why refiners shifted to palm oil (price gap, import duties, crops, stocks, freight, policy...).
// Researched with Google Search (Gemini); when Gemini is out of quota, read from the source articles themselves (any AI).
// Every answer keeps the links it came from. Key costs first, 2 markets per run, refreshed when the explanation changes or after a day.
const topPts = d => [...(d.points || [])].map((p, i) => ({ ...p, i })).sort((a, b) => (+b.w || 0) - (+a.w || 0)).slice(0, 4);
const ptSig = d => topPts(d).map(p => p.text).join("|").slice(0, 2000);
// v2: one answer per news item (the top 4 by weight), shown inside that item's card
const rtIds = ids.filter(id => { const d = item(B, id).drivers || {}; if (!topPts(d).length) return false;
  const p = prev[id] && prev[id].roots; if (!d.roots && p && p.v >= 2) d.roots = p;
  return !d.roots || d.roots.v !== 3 || d.roots.sig !== ptSig(d) || Date.now() - new Date(d.roots.at) > 24 * 36e5; })
  .sort((a, b) => { const P = ["sunoil", "palmoil", "soyoil", "sugar", "pet_cn", "brent", "eurusd", "usdxaf"], pa = P.indexOf(a), pb = P.indexOf(b); return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb); }).slice(0, 2);
const dom = u => String(u || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
const rootsAsk = (m, d) => `Market: ${m.name} (${m.unit}). ${d.move || ""}
The news items that moved this price, already verified (number, weight = share of all the pressure on the price, direction):
${topPts(d).map((p, k) => `${k + 1}. [${p.w || "?"}%, pushes ${p.dir}] ${p.text}${p.how ? " (how: " + p.how + ")" : ""}`).join("\n")}
The CFO of a Brazzaville drinks, snacks and condiments (mayonnaise, ketchup) maker wants to understand EACH of these news items: for each one, answer "why did that happen?", one level deeper than the news itself (e.g. the news "India's sunflower oil imports fell 48.7% as refiners switched to palm oil" -> why did refiners switch? palm became the cheapest oil after a price correction, the September duty cut, Black Sea supply troubles...). Name the actors (who, where), give figures and dates when the sources give them, explain any jargon in a few words; 3 to 5 short, plain sentences.
Then go ONE MORE LEVEL down in "next": take the main economic reason of your answer and ask "and why is that?" (e.g. "Why does India go for the cheapest oil?"), answered in 2 to 4 sentences. Ask only about market reasons (prices, policy, crops, stocks, demand, costs), never about why a war, attack or disaster happened. If the sources cannot answer it, leave "next" out entirely rather than writing that it is not reported.
Never guess: if the sources do not say, write that it is not reported.`;
const rootsJson = `Return ONLY JSON, one item per news item, in the same order: {"items": [{"point": 1, "q": "the question, max 14 words", "a": "the answer", "sites": ["domain names of the sources used"], "next": {"q": "the follow-up question, max 14 words", "a": "its answer", "sites": [""]}}], "fr": [{"q": "", "a": "", "next": {"q": "", "a": ""}}], "ar": [{"q": "", "a": "", "next": {"q": "", "a": ""}}]} with "fr" in financial French and "ar" in Modern Standard Arabic, same items in the same order, fully translated, numbers and names unchanged.`;
async function rootsGrounded(m, d) {
  const key = process.env.GEMINI_API_KEY; if (!key) return null;
  for (const model of ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"]) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, { method: "POST", signal: AbortSignal.timeout(Math.min(90e3, left())), headers: { "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: `Today is ${new Date().toISOString().slice(0, 10)}. Use Google Search; prefer Reuters, Bloomberg, Fastmarkets, Argus, S&P Global, ICIS, USDA, FAO, government and trade-body reports from the last 8 weeks.\n` + rootsAsk(m, d) + "\n" + rootsJson }] }], tools: [{ google_search: {} }] }) });
      if (!r.ok) { log(`behind ${m.id} ${model}: HTTP ${r.status}`); continue; }
      const J = await r.json(), c = (J.candidates || [])[0] || {}, txt = (c.content?.parts || []).map(x => x.text || "").join("");
      const chunks = (c.groundingMetadata?.groundingChunks || []).map(x => x.web).filter(Boolean);
      const out = loose(txt); if (out && Array.isArray(out.items) && chunks.length) return { out, links: chunks.map(w => ({ title: w.title || dom(w.uri), url: w.uri })) };
    } catch (err) { log(`behind ${m.id}: ${err.message.slice(0, 80)}`); }
  }
  return null;
}
async function rootsFromArticles(m, d) {
  // the articles behind the causes, read in full (as far as the site allows): the AI may use only their text
  const heads = d.heads || [], nums = [...new Set(topPts(d).flatMap(p => p.src || []))].filter(n => heads[n - 1] && heads[n - 1].url).slice(0, 5);
  const docs = [];
  for (const n of nums) { if (left() < 200e3) break; const h = heads[n - 1];
    try { const r = await fetch(h.url, { signal: AbortSignal.timeout(12e3), headers: { "user-agent": "Mozilla/5.0 (BusinessDesk research)", accept: "text/html" }, redirect: "follow" }); if (!r.ok) continue;
      const html = (await r.text()).slice(0, 600e3), body = (html.match(/<article[\s\S]*?<\/article>/i) || [html])[0];
      const text = body.replace(/<(script|style|nav|header|footer|aside)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#\d+;|&\w+;/g, " ").replace(/\s+/g, " ").trim();
      if (text.length > 600) docs.push({ title: h.title, url: h.url, site: dom(h.url), text: text.slice(0, 3500) }); } catch {}
  }
  // the source articles alone rarely say WHY: search the news for each item and read a few more reports (summaries always, full text when the site allows)
  const tagX = (b, n) => ((b.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)<\/${n}>`)) || [])[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, " ").trim();
  const seen = new Set(docs.map(x => x.url));
  for (const p of topPts(d)) {
    if (left() < 220e3 || docs.length >= 9) break;
    const q = String(p.text).replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}%.\- ]/gu, " ").split(/\s+/).filter(w => w.length > 2).slice(0, 9).join(" ") + " why";
    try { const r = await fetch(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&mkt=en-US`, { signal: AbortSignal.timeout(10e3), headers: { "user-agent": "Mozilla/5.0 (BusinessDesk research)" } }); if (!r.ok) continue;
      const items = [...(await r.text()).matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 4).map(m => m[1]);
      for (const b of items) { let url = tagX(b, "link"); const u0 = url.match(/[?&]url=([^&]+)/); if (u0) url = decodeURIComponent(u0[1]); if (!/^https?:/.test(url) || seen.has(url)) continue; seen.add(url);
        const title = tagX(b, "title"), desc = tagX(b, "description"); let text = desc;
        try { const r2 = await fetch(url, { signal: AbortSignal.timeout(10e3), headers: { "user-agent": "Mozilla/5.0 (BusinessDesk research)", accept: "text/html" }, redirect: "follow" });
          if (r2.ok) { const html = (await r2.text()).slice(0, 600e3), body = (html.match(/<article[\s\S]*?<\/article>/i) || [html])[0];
            const full = body.replace(/<(script|style|nav|header|footer|aside)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#\d+;|&\w+;/g, " ").replace(/\s+/g, " ").trim();
            if (full.length > 600) text = full.slice(0, 3000); } } catch {}
        if (text && text.length > 80) docs.push({ title, url, site: dom(url), text });
        if (docs.length >= 9) break; }
    } catch {}
  }
  if (!docs.length) { log(`behind ${m.id}: no article could be read`); return null; }
  const t = await llm(`Use ONLY the article texts below; never add a fact, number, date or name that is not in them.\n` + rootsAsk(m, d) + "\n\n" + docs.map((x, i) => `[${x.site}] ${x.title}\n${x.text}`).join("\n\n") + "\n\n" + rootsJson, 5000);
  const out = loose(t); if (!out || !Array.isArray(out.items)) { log(`behind ${m.id}: ${docs.length} articles read, but the answer was not usable (${String(t || "").length} chars)`); return null; }
  { const given = docs.map(x => x.title + " " + x.text).join(" ") + " " + topPts(d).map(p => p.text + " " + (p.how || "")).join(" ");
    out.items = out.items.filter(x => { const un = unsupportedNums((x.a || "") + " " + ((x.next && x.next.a) || ""), given); if (un.length) { log(`behind ${m.id}: answer dropped by the fact check («${String(x.q || "").slice(0, 50)}»: ${un.slice(0, 4).join(", ")} not in the articles)`); return false; } return true; }); }
  return { out, links: docs.map(x => ({ title: x.title, url: x.url })) };
}
for (const id of rtIds) {
  if (left() < 300e3) break;   // the outlook and the translations come first
  const m = item(B, id), d = m.drivers, tp = topPts(d);
  let g = await rootsGrounded(m, d), via = "search";
  if (!g) { g = await rootsFromArticles(m, d).catch(err => (log(`behind ${id}: ${err.message.slice(0, 80)}`), null)); via = "articles"; }
  if (!g) { log(`behind ${id}: no sourced answer`); continue; }
  const pick = (sites) => { const S = (sites || []).map(dom); const L2 = g.links.filter(l => S.some(s => s && (dom(l.url).includes(s.split(".")[0]) || dom(l.title).includes(s.split(".")[0])))); return (L2.length ? L2 : []).slice(0, 4); };
  const EMPTY = /not (?:been )?reported|no (?:further )?(?:reason|detail|explanation)|do(?:es)? not (?:say|give|explain|state)|ne (?:précisent|disent|sont) pas|non précisé|غير مذكور|لم تذكر/i;
  const nx = (n, srcFallback) => n && n.q && n.a && !EMPTY.test(n.a) ? { q: String(n.q).slice(0, 140), a: String(n.a).slice(0, 700), src: pick(n.sites).length ? pick(n.sites) : srcFallback } : null;
  // each answer is tied to its news item: "pt" is the item's own text, so the app can put them in the same card
  if (via === "search") g.out.items = g.out.items.filter(x => { const ok = (x.sites || []).some(st => tierOf(st) <= 2 || /\.(gov|gouv)\b|reuters|bloomberg|fastmarkets|argus|spglobal|icis|usda|fao\.org/i.test(st)); if (!ok) log(`behind ${m.id}: answer dropped, no trusted source («${String(x.q || "").slice(0, 50)}»)`); return ok; });
  const items = g.out.items.filter(x => x && x.q && x.a).slice(0, 4).map((x, k) => { const src = pick(x.sites), P = tp[(+x.point || k + 1) - 1] || tp[k]; return { pt: P ? P.text : "", q: String(x.q).slice(0, 140), a: String(x.a).slice(0, 900), src, next: nx(x.next, src) }; }).filter(x => x.pt && (x.src.length || via === "articles"));
  if (via === "articles") items.forEach(x => { if (!x.src.length) x.src = g.links.slice(0, 3); if (x.next && !x.next.src.length) x.next.src = x.src; });
  if (!items.length) { log(`behind ${id}: answers without sources dropped`); continue; }
  const tr = arr => Array.isArray(arr) && arr.length === g.out.items.length ? arr : null, fr = tr(g.out.fr), ar = tr(g.out.ar);
  const keep = g.out.items.map((x, i) => items.some(y => y.q === String(x.q).slice(0, 140)) ? i : -1).filter(i => i >= 0);
  const loc = arr => arr ? keep.map((i, k) => ({ pt: items[k].pt, q: String(arr[i]?.q || items[k].q).slice(0, 160), a: String(arr[i]?.a || items[k].a).slice(0, 1000), src: items[k].src,
    next: items[k].next ? { q: String(arr[i]?.next?.q || items[k].next.q).slice(0, 160), a: String(arr[i]?.next?.a || items[k].next.a).slice(0, 800), src: items[k].next.src } : null })) : null;
  d.roots = { en: items, fr: loc(fr), ar: loc(ar), via, sig: ptSig(d), v: 3, at: new Date().toISOString() };
  log(`behind ${id}: ${items.length} answers (${via})`);
}

const OUT = {};
for (const ch of chunks) {
  try {
    const facts = ch.map(id => { const m = item(B, id), h = m.hist || {};
      return `\n[${id}] ${fmtItem(id)}
${movesOf(id)}
History: ${m.hist && m.hist.ma50 != null ? `1w ${h.w1}% · 1m ${h.m1}% · 3m ${h.m3}% · 6m ${h.m6}% · 1y ${h.y1}%${h.y2 != null ? " · 2y " + h.y2 + "%" : ""} · 52-week range ${h.lo52} (${h.lo52_date}) to ${h.hi52} (${h.hi52_date}) · MA20 ${h.ma20} · MA50 ${h.ma50} · MA200 ${h.ma200} · annualised volatility ${h.vol_ann}%` : (m.series && m.series.length > 2 ? "recent closes: " + m.series.slice(-10).map(p => p[1]).join(", ") : "no history in the feed")}
${(() => { const vol = h.vol_ann; if (!vol || !isFinite(m.value)) return ""; const b = (days) => { const sd = vol / 100 * Math.sqrt(days / 252), f = (x) => x.toLocaleString("en-US", { maximumFractionDigits: m.value < 10 ? 3 : 0 }); return `±${(sd * 100).toFixed(1)}% (${f(m.value * (1 - sd))}-${f(m.value * (1 + sd))})`; }; return `Statistical 1-sigma bands from volatility: 2 weeks ${b(10)}, 3 months ${b(63)}\n`; })()}${DQ[id][1] ? "Note: " + DQ[id][1] + "\n" : ""}Today's drivers: ${m.drivers.en || "none found"}
Headlines: ${(H[id] || []).slice(0, 4).map(x => x.title).join(" | ") || "none"}`; }).join("\n");
    const t = await llm(`You are an independent markets analyst with the judgement of a seasoned CFO and commodity/FX trader. Your reader is a CFO in Brazzaville (Republic of Congo) whose sector covers drinks, snacks and condiments such as mayonnaise and ketchup; write for the businesses that buy or use each item, never naming any company: he pays suppliers in USD and EUR, earns in XAF (fixed to the euro at 655.957, so the XAF never 'depreciates' on its own: USD/XAF moves only because EUR/USD moves, and EUR costs in XAF never change; say 'stronger dollar' or 'weaker euro', never 'XAF depreciation'), buys PET resin, sugar, edible oils (sunflower, soybean, palm: direct inputs for mayonnaise and snacks) and tomato paste, and watches Brent as a guide to freight and energy costs.
For each item, using the history figures, today's drivers and headlines, and what you know of how this market behaves (seasonality, cycles, central-bank and OPEC patterns, mean reversion after extremes, momentum when price is above or below its 50- and 200-day averages, typical volatility), write:
- an outlook for the next 2 weeks and the next 3 months: direction (up, down or sideways), a base case (the single most likely level), a likely range in the item's own unit where the price should be about two times in three, your confidence (low, medium or high), and the reason that decides it. Size the range from the statistical bands given (shift it toward your expected direction, keep it no wider than the band unless the news justifies it; tighter when confidence is high). Where no band is given, use what you know of the market's usual volatility;
- 2-3 signposts that would change the view;
- a recommendation he can pass on: one line for the procurement team (what to buy, when, how much cover, at what level, e.g. "Buy 6-8 weeks of cover now; add on dips below 1,380") and one line for finance and management (FX, budget, pricing or cash decisions, e.g. "Keep the Q1 budget at 1,420 USD/t; no price increase needed").
Be honest about uncertainty and never invent news. If history is missing, base the outlook on fundamentals and lower your confidence.
${facts}

Return ONLY JSON with these keys: ${ch.join(", ")}. Each: {"short": {"dir": "up|down|sideways", "base": "single number", "range": "low-high, e.g. 1.060-1.075", "conf": "low|medium|high", "why": "max 25 words"}, "medium": {"dir": "...", "base": "...", "range": "...", "conf": "...", "why": "max 25 words"}, "watch": ["...", "..."], "reco": {"procurement": "max 22 words", "finance": "max 22 words"}}`, 6000);
    Object.assign(OUT, loose(t));
  } catch (e) { log("outlook: " + e.message.slice(0, 120)); }
}
for (const id of ids) { const m = item(B, id), o = OUT[id]; if (o && (o.short || o.medium)) m.drivers.outlook = { ...o, at: new Date().toISOString() }; else if (prev[id] && prev[id].outlook) m.drivers.outlook = prev[id].outlook; }

// ---- French and Arabic: one translation pass over everything written in English (English stays the master) ----
const enOfD = d0 => { const d = d0 || {}, o = d.outlook || {};
  return { move: d.move || "", en: d.en || "", points: (d.points || []).map(x => x.text), analysis: d.analysis || "", context: (d.context || []).map(x => x.text), hows: (d.points || []).map(x => x.how || ""), corr: d.corr || "", tags: d.tags || [],
    short_base: o.short?.base || "", short_why: o.short?.why || "", medium_base: o.medium?.base || "", medium_why: o.medium?.why || "",
    watch: o.watch || [], reco_procurement: o.reco?.procurement || "", reco_finance: o.reco?.finance || "", action: o.action || "" }; };
const enOf = id => enOfD(item(B, id).drivers);
for (const ch of chunks) {
  if (left() < 60e3) break;
  try {
    const src = Object.fromEntries(ch.map(id => [id, enOf(id)]));
    const t = await llm(`Translate this market commentary for a CFO in Central Africa into French and into Modern Standard Arabic. Keep every number, unit, ticker and name exactly; professional financial wording (French: SYSCOHADA/CEMAC finance usage; Arabic: standard financial press usage). Same structure, same array lengths.
Return ONLY JSON: {"<id>": {"fr": {...same keys...}, "ar": {...same keys...}}, ...}
${JSON.stringify(src)}`, 7000);
    const J = loose(t);
    for (const id of ch) if (J[id] && (J[id].fr || J[id].ar)) item(B, id).drivers.i18n = { fr: J[id].fr || null, ar: J[id].ar || null, at: new Date().toISOString() };
  } catch (e) { log("i18n: " + e.message.slice(0, 120)); }
}
for (const id of ids) { const d = item(B, id).drivers; if (d && !d.i18n && prev[id] && prev[id].i18n && prev[id].at === d.at) d.i18n = prev[id].i18n; }
// a market not re-translated this run keeps every earlier translation whose English is unchanged, so French and Arabic never fall back to English
for (const id of ids) { const d = item(B, id).drivers, p = prev[id]; if (!d || !p || !p.i18n) continue;
  const E = enOfD(d), P = enOfD(p), same = k => JSON.stringify(E[k]) === JSON.stringify(P[k]);
  d.i18n = d.i18n || {};
  for (const lg of ["fr", "ar"]) { const old = p.i18n[lg]; if (!old) continue; const cur = d.i18n[lg] || {};
    for (const k of Object.keys(E)) if ((cur[k] == null || cur[k] === "" || (Array.isArray(cur[k]) && !cur[k].length)) && old[k] != null && same(k)) cur[k] = old[k];
    d.i18n[lg] = cur; } }

await fs.writeFile(FILE, JSON.stringify(B, null, 1));
log(`${ids.length} items · why ${Object.keys(WHY).length} · outlook ${Object.keys(OUT).length}`);
