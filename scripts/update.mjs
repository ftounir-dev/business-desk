// Business Desk: builds data/brief.json from live prices, news and an optional AI summary.
// Runs on GitHub Actions (Node 20+). No npm packages needed.
// Env: ANTHROPIC_API_KEY, or free GEMINI_API_KEY / GROQ_API_KEY, or (OPENAI_API_KEY + OPENAI_MODEL). Optional: ANTHROPIC_MODEL. MOCK_DIR for offline tests.
import fs from "node:fs/promises";
import path from "node:path";
import { verdict as srcVerdict, tierOf, isJunkSource } from "./sources.mjs";
import { summaryFits, CG_SOFT, NONSENSE } from "./rules.mjs";
import { TOP_WORTHY, PERSONAL_TRADES, JUNK_SOURCES, JUNK, FLUFF, staleYear, BOILER, assetHeadlineOk, sectionOk, isRepCongo, isDRC, readScore, sameStory, actorSwap, SECTION, dedupeTitles, dedupeGroup, LOCAL_ABROAD } from "./rules.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, "config.json"), "utf8"));
const MOCK = process.env.MOCK_DIR;
const UA = "Mozilla/5.0 (BusinessDesk; +https://github.com)";
const log = [];
const T0 = Date.now(), AI_BUDGET_MS = 11 * 60e3;   // AI calls stop after 11 min; the rules-based versions take over so the run always finishes
{ const push = log.push.bind(log); log.push = (...a) => { console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s]`, ...a); return push(...a); }; }   // live progress in the run log

async function get(url, kind = "json") {
  if (MOCK) {
    const key = url.replace(/[^a-z0-9]+/gi, "_").slice(0, 120);
    const f = path.join(MOCK, key + (kind === "json" ? ".json" : ".xml"));
    const t = await fs.readFile(f, "utf8");
    return kind === "json" ? JSON.parse(t) : t;
  }
  // Retry politely when a source rate-limits us (429) or hiccups (5xx)
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": kind === "json" ? "application/json" : "application/rss+xml,text/xml" } });
    if (r.ok) return kind === "json" ? r.json() : r.text();
    if (attempt < 2 && (r.status === 429 || r.status >= 500)) { await new Promise(res => setTimeout(res, 5000 * (attempt + 1))); continue; }
    throw new Error(`${r.status} ${url}`);
  }
}

/* ---------- Prices (Yahoo Finance chart endpoint, daily closes, last month) ---------- */
// Wrapper: optional conversion to USD per tonne (palm oil quoted in MYR, soybean oil in US cents per pound)
async function price(m) {
  const q = await price0(m);
  let f = 1;
  if (m.per_lb_cents && /¢|USd/i.test(q.unit || "")) f = 22.0462;                       // US¢/lb → USD/t
  if (m.mult) f = m.mult;                                                                  // e.g. US¢/bushel → USD/t (optional catalogue markets)
  if (m.fx_to_usd && /MYR/i.test(q.unit || "")) { const fx = await price0({ id: "fx", ticker: m.fx_to_usd }); f = 1 / fx.value; }   // MYR → USD
  if (f === 1) return q;
  const c = v => v == null ? v : v * f;
  const h = q.hist ? { ...q.hist } : q.hist; if (h) for (const k of ["hi52", "lo52", "ma20", "ma50", "ma200"]) if (h[k] != null) h[k] = c(h[k]);
  return { ...q, value: c(q.value), prev: c(q.prev), unit: m.unit_out || "USD/t", dp: m.dp_out ?? 0, series: (q.series || []).map(([d, v]) => [d, c(v)]), long: q.long ? q.long.map(([d, v]) => [d, +c(v).toPrecision(6)]) : q.long, hist: h };
}
// Long history in a few numbers, for the outlook: changes over 1w/1m/3m/6m/1y, 1-year range, moving averages, volatility
function histStats(series) {
  const v = series.map(p => p[1]), n = v.length, last = v[n - 1];
  const ch = (d) => n > d ? +((last / v[n - 1 - d] - 1) * 100).toFixed(1) : null;
  const ma = (d) => n >= d ? +(v.slice(-d).reduce((a, b) => a + b, 0) / d).toPrecision(6) : null;
  const y = v.slice(-252), r = []; for (let i = Math.max(1, n - 60); i < n; i++) r.push(Math.log(v[i] / v[i - 1]));
  const sd = r.length > 5 ? Math.sqrt(r.reduce((a, b) => a + b * b, 0) / r.length - (r.reduce((a, b) => a + b, 0) / r.length) ** 2) : null;
  const yr = series.slice(-252);
  return { w1: ch(5), m1: ch(21), m3: ch(63), m6: ch(126), y1: ch(252), hi52: Math.max(...y), lo52: Math.min(...y), hi52_date: yr[y.indexOf(Math.max(...y))]?.[0], lo52_date: yr[y.indexOf(Math.min(...y))]?.[0],
    ma20: ma(20), ma50: ma(50), ma200: ma(200), vol_ann: sd ? +(sd * Math.sqrt(252) * 100).toFixed(1) : null, y2: n > 400 ? +((last / v[0] - 1) * 100).toFixed(1) : null, since: series[0][0] };
}
async function price0(m) {
  if (m.sina) return sinaPrice(m);
  if (m.intratec) return intratecPrice(m);
  if (m.chemportal) return chemportalPrice(m);
  if (m.bizaq) return bizaqPrice(m);
  if (m.te) { try { const q = await tePrice(m);
      // Trading Economics gives today's price; when its history is short, take the year of daily closes from Yahoo (same contract),
      // scaled to today's price, so the chart has 1M, 3M, 6M and 1Y like the other markets
      if (m.ticker && !(q.long && q.long.length > 120)) { try {
        // Yahoo sometimes answers with a single day: try the other Yahoo host with explicit dates, then Stooq (daily CSV of the same futures)
        const yser = j => { const res = j?.chart?.result?.[0]; return (res?.timestamp || []).map((t, i) => [new Date(t * 1000).toISOString().slice(0, 10), res.indicators?.quote?.[0]?.close?.[i]]).filter(p => typeof p[1] === "number"); };
        const p2 = Math.floor(Date.now() / 1000), p1 = p2 - 2 * 366 * 864e2;
        let ser = [], via = "Yahoo " + m.ticker;
        for (const u of [`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(m.ticker)}?range=2y&interval=1d`, `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(m.ticker)}?period1=${p1}&period2=${p2}&interval=1d`]) {
          try { ser = yser(await get(u)); } catch {} if (ser.length > 120) break; }
        if (ser.length <= 120 && m.stooq) { try { const csv = await get(`https://stooq.com/q/d/l/?s=${encodeURIComponent(m.stooq)}&i=d`, "text");
            const S = String(csv).trim().split("\n").slice(1).map(l => l.split(",")).filter(c => /^\d{4}-\d\d-\d\d$/.test(c[0]) && isFinite(+c[4])).map(c => [c[0], +c[4]]);
            if (S.length > ser.length) { ser = S.slice(-520); via = "Stooq " + m.stooq; } } catch (e) { log.push(`history ${m.id}: Stooq ${e.message}`); } }
        const k = ser.length ? q.value / ser[ser.length - 1][1] : 0;
        if (ser.length > 120 && k > .8 && k < 1.25) { const S = ser.map(([d, v]) => [d, +(v * k).toPrecision(6)]); q.long = S.slice(-260); q.hist = { ...histStats(S), ...(q.hist || {}) }; log.push(`history ${m.id}: ${S.length} days from ${via}`); }
        else log.push(`history ${m.id}: ${via} not used (${ser.length} days, last ${ser.length ? ser[ser.length - 1][1] : "-"} vs ${q.value}, ratio ${k ? k.toFixed(2) : "-"})`);
      } catch (e) { log.push(`history ${m.id}: ${e.message}`); } }
      return q; } catch (e) { log.push(`te ${m.id}: ${e.message} (using fallback)`); } }
  if (m.fred) return fredPrice(m);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(m.ticker)}?range=2y&interval=1d`;
  const j = await get(url);
  const res = j?.chart?.result?.[0];
  if (!res) throw new Error("no data " + m.ticker);
  const ts = res.timestamp || [];
  const closes = res.indicators?.quote?.[0]?.close || [];
  const series = ts.map((t, i) => [new Date(t * 1000).toISOString().slice(0, 10), closes[i]])
                   .filter(p => typeof p[1] === "number");
  if (series.length < 2) throw new Error("short series " + m.ticker);
  const last = series[series.length - 1], prev = series[series.length - 2];
  return {
    id: m.id, group: m.group, name: m.name, unit: m.unit, dp: m.dp, cost: m.cost,
    value: last[1], prev: prev[1], date: last[0],
    change_pct: (last[1] / prev[1] - 1) * 100,
    series: series.slice(-22), long: series.slice(-260).map(p => [p[0], +(+p[1]).toPrecision(6)]), hist: histStats(series),
    source: "Yahoo Finance", url: `https://finance.yahoo.com/quote/${encodeURIComponent(m.ticker)}`
  };
}

/* Trading Economics commodity page, read like a browser: "<Name> rose to 1,533.10 USD/T on December 4, 2026, up 0.13% from the previous day" */
async function tePrice(m) {
  const url = `https://tradingeconomics.com/commodity/${m.te}`;
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const html = await r.text();
  const meta = (html.match(/<meta[^>]+(?:name|property)="(?:description|og:description)"[^>]+content="([^"]+)"/i) || html.match(/<meta[^>]+content="([^"]+)"[^>]+name="description"/i) || [])[1] || "";
  const txt = (meta + " " + html.replace(/<[^>]+>/g, " ")).replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const mm = txt.match(/(?:rose|fell|increased|decreased|climbed|dropped|was|traded|eased|jumped|declined|edged \w+) (?:to |at )?([\d,]+(?:\.\d+)?) ([A-Za-z]{3}\/[A-Za-z0-9 ]{1,12}?|USd\/Lbs|[A-Z]{3}\/T) on ([A-Z][a-z]+ \d{1,2},? \d{4})(?:, (up|down) ([\d.]+)%)?/);
  if (!mm) throw new Error("price sentence not found");
  const value = parseFloat(mm[1].replace(/,/g, "")), pct = mm[5] ? (mm[4] === "down" ? -1 : 1) * parseFloat(mm[5]) : null;
  if (!isFinite(value)) throw new Error("bad value");
  // Longer moves from the same page: "Over the past month (4 weeks), X has fallen 6.5%, ... 12% higher than a year ago"
  const DN = /fall|fell|lost|drop|decreas|declin|eas|slid|sank|lower|down/i;
  const mo = txt.match(/past (?:month|4 weeks|four weeks)[^.]{0,80}?\b(risen|gained|climbed|increased|rose|added|advanced|fallen|lost|dropped|decreased|declined|fell|eased|slid|sank)\b(?: by)? ([\d.]+)%/i);
  const yr = txt.match(/([\d.]+)% (higher|lower) than (?:a year ago|the same time last year)/i) || txt.match(/\b(up|down) ([\d.]+)%[^.]{0,40}(?:year ago|last year)/i);
  const hist = {};
  if (mo) hist.m1 = +((DN.test(mo[1]) ? -1 : 1) * parseFloat(mo[2])).toFixed(1);
  if (yr) hist.y1 = /^(up|down)$/i.test(yr[1]) ? +((yr[1].toLowerCase() === "down" ? -1 : 1) * parseFloat(yr[2])).toFixed(1) : +((yr[2].toLowerCase() === "lower" ? -1 : 1) * parseFloat(yr[1])).toFixed(1);
  return { id: m.id, group: m.group, name: m.te_name || m.name, unit: m.te_unit || mm[2].replace(/\/T$/, "/t"), dp: m.te_dp ?? m.dp, cost: m.cost,
    value, prev: pct != null ? value / (1 + pct / 100) : null, change_pct: pct, date: new Date(mm[3]).toISOString().slice(0, 10),
    series: [], hist: Object.keys(hist).length ? hist : undefined, source: "Trading Economics", url };
}

/* Chemportal weekly polymer report: PET bottle grade rows (price range min–max, weekly change), one read per run */
let chemportalRows = null;
async function chemportalPrice(m) {
  chemportalRows = chemportalRows || fetch("https://www.chemportal.com.tr/markets/polymers.html", { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" }, signal: AbortSignal.timeout(20000) })
    .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
    .then(h => h.split(/<tr[\s>]/i).slice(1).map(tr => tr.split(/<\/t[dh]>/i).map(c => c.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean)));
  const rows = await chemportalRows;
  const row = rows.find(r => /PET bottle grade/i.test(r[0] || "") && (r[1] || "").toLowerCase().includes(m.chemportal.toLowerCase()));
  if (!row) throw new Error("no row for " + m.chemportal);
  const unit = row.find(c => /^(USD|EUR)\/MT$/i.test(c)) || "USD/MT", date = row.find(c => /^\d{4}-\d{2}-\d{2}$/.test(c));
  const rng = row.find(c => /^\d[\d,.]*\s*[–-]\s*\d[\d,.]*$/.test(c)); if (!rng) throw new Error("no price for " + m.chemportal);
  const [lo, hi] = rng.split(/[–-]/).map(x => parseFloat(x.replace(/,/g, "")));
  const ch = row.find((c, i) => i > row.indexOf(rng) && /^[+-]?\d+(\.\d+)?\s*\/\s*[+-]?\d+(\.\d+)?$/.test(c));
  const dch = ch ? ch.split("/").map(x => parseFloat(x)).reduce((a, b) => a + b) / 2 : null;
  let f = 1; if (/^EUR/i.test(unit)) { const fx = await price0({ id: "fx", ticker: "EURUSD=X" }); f = fx.value; }
  const mid = (lo + hi) / 2;
  return { id: m.id, group: m.group, name: m.name, unit: "USD/t · weekly", dp: 0, cost: m.cost, value: mid * f, prev: dch != null ? (mid - dch) * f : null,
    change_pct: dch != null && mid - dch ? (dch / (mid - dch)) * 100 : null, date, low: lo * f, high: hi * f, series: [],
    source: "Chemportal weekly polymer report", url: "https://www.chemportal.com.tr/markets/polymers.html" };
}

/* businessanalytiq monthly PET index by region ("Middle East:US$0.85/KG, 1.2% up") */
let bizaqPage = null;
async function bizaqPrice(m) {
  bizaqPage = bizaqPage || fetch("https://businessanalytiq.com/procurementanalytics/index/pet-price-index/", { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" }, signal: AbortSignal.timeout(20000) })
    .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }).then(h => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " "));
  const txt = await bizaqPage;
  const mm = txt.match(new RegExp(`${m.bizaq}\\s*:\\s*US\\$([\\d.]+)\\s*/\\s*KG,\\s*(-?[\\d.]+)%\\s*(up|down)`, "i"));
  if (!mm) throw new Error("no figure for " + m.bizaq);
  const per = (txt.match(/price ([A-Z][a-z]+ \d{4}) and outlook/) || [])[1];
  const value = parseFloat(mm[1]) * 1000, pct = (mm[3].toLowerCase() === "down" ? -1 : 1) * Math.abs(parseFloat(mm[2]));
  const d = per ? new Date(per + " 15") : new Date();
  return { id: m.id, group: m.group, name: m.name, unit: "USD/t · monthly", dp: 0, cost: m.cost, value, prev: value / (1 + pct / 100), change_pct: pct,
    date: d.toISOString().slice(0, 10), period: per ? d.toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : undefined, series: [],
    source: "businessanalytiq PET index", url: "https://businessanalytiq.com/procurementanalytics/index/pet-price-index/" };
}

/* Intratec free monthly PET assessments by region (one page read per run, shared by all regions) */
let intratecPage = null;
async function intratecPrice(m) {
  intratecPage = intratecPage || fetch("https://www.intratec.us/solutions/primary-commodity-prices/commodity/polyethylene-terephthalate-prices",
    { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" }, signal: AbortSignal.timeout(20000) })
    .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }).then(h => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " "));
  const txt = await intratecPage;
  const re = new RegExp(`price of PET \\(${m.intratec}\\) (?:increased|decreased|remained|was stable|fell|rose)[^0-9]*? during ([A-Z][a-z]+ \\d{4}) (?:to |at )?([\\d,]+) USD per metric ton`);
  const mm = txt.match(re);
  if (!mm) throw new Error("no figure for " + m.intratec);
  const after = txt.slice(mm.index + mm[0].length, mm.index + mm[0].length + 160);
  const pm = after.match(/^[^.]*?(rise|increase|decrease|drop|decline|fall) of ([\d.]+)% compared to the previous month/);
  const value = parseFloat(mm[2].replace(/,/g, "")), pct = pm ? (/(decrease|drop|decline|fall)/.test(pm[1]) ? -1 : 1) * parseFloat(pm[2]) : null;
  mm[2] = mm[1];
  const d = new Date(mm[2] + " 15");
  return { id: m.id, group: m.group, name: m.name, unit: "USD/t · monthly", dp: 0, cost: m.cost, historical: true,
    value, prev: pct != null ? value / (1 + pct / 100) : null, change_pct: pct, date: d.toISOString().slice(0, 10),
    period: d.toLocaleDateString("en-GB", { month: "short", year: "numeric" }), series: [], source: "Intratec (free monthly figure)",
    url: "https://www.intratec.us/solutions/primary-commodity-prices/commodity/polyethylene-terephthalate-prices" };
}

/* China futures quote (Sina Finance public feed), e.g. nf_PR0 = Zhengzhou bottle-grade PET chips, main contract, RMB/t.
   Shown in USD/t without China's 13% VAT, closer to an export price. */
async function sinaPrice(m) {
  const r = await fetch(`https://hq.sinajs.cn/list=${m.sina}`, { headers: { "Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const raw = new TextDecoder("gb18030").decode(await r.arrayBuffer());
  const f = (raw.match(/="([^"]*)"/) || [])[1]?.split(",") || [];
  const last = parseFloat(f[8]), prevSettle = parseFloat(f[10]) || parseFloat(f[5]), day = f[17] || new Date().toISOString().slice(0, 10);
  if (!isFinite(last) || last <= 0) throw new Error("no quote for " + m.sina);
  const fx = await price0({ id: "fx", ticker: "CNY=X" });
  const usd = v => v / (m.vat || 1) / fx.value;
  // daily closes of the main contract (Sina's public K-line feed): gives the 1W/1M/3M changes and the chart from day one
  let series = [], long, hist;
  try {
    const k = await fetch(`https://stock2.finance.sina.com.cn/futures/api/json.php/IndexService.getInnerFuturesDailyKLine?symbol=${m.code || "PR0"}`, { headers: { "Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
    let rows = []; try { rows = k.ok ? JSON.parse(await k.text()) : []; } catch {}
    if (!Array.isArray(rows) || rows.length < 30) {   // second public endpoint (JSONP, rows as {d,o,h,l,c})
      const k2 = await fetch(`https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_${m.code || "PR0"}=/InnerFuturesNewService.getDailyKLine?symbol=${m.code || "PR0"}`, { headers: { "Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
      const tx = k2.ok ? await k2.text() : "", mm = tx.match(/\[[\s\S]*\]/); try { rows = mm ? JSON.parse(mm[0]) : []; } catch { rows = []; } }
    const S = (Array.isArray(rows) ? rows : []).map(r => Array.isArray(r) ? [String(r[0]).slice(0, 10), parseFloat(r[4])] : [String(r.d || r.date || "").slice(0, 10), parseFloat(r.c ?? r.close)]).filter(p => /^\d{4}-\d\d-\d\d$/.test(p[0]) && isFinite(p[1]) && p[1] > 0);
    log.push(`history ${m.id}: ${S.length} days from Sina ${m.code || "PR0"}`);
    if (S.length >= 30) {
      if (S[S.length - 1][0] < day) S.push([day, last]); else S[S.length - 1][1] = last;
      const U = S.map(([d, v]) => [d, +usd(v).toFixed(1)]);       // at today's CNY rate, so the % changes are the market's own
      series = U.slice(-22); long = U.slice(-260); hist = histStats(U);
    }
  } catch {}
  return { id: m.id, group: m.group, name: m.name, unit: "USD/t", dp: 0, cost: m.cost,
    value: usd(last), prev: isFinite(prevSettle) ? usd(prevSettle) : null, change_pct: isFinite(prevSettle) ? (last / prevSettle - 1) * 100 : null,
    date: day, series, ...(long ? { long, hist } : {}), local: { value: last, unit: "RMB/t", prev: isFinite(prevSettle) ? prevSettle : null }, source: (m.exch || "Zhengzhou Commodity Exchange") + " via Sina Finance", url: `https://finance.sina.com.cn/futures/quotes/${m.code || "PR0"}.shtml` };
}

/* Monthly world prices (IMF primary commodity prices, published on FRED) — for markets with no free daily quote */
async function fredPrice(m) {
  const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${m.fred}`, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${r.status} FRED ${m.fred}`);
  const series = (await r.text()).trim().split(/\r?\n/).slice(1).map(l => l.split(",")).map(([d, v]) => [d, parseFloat(v)]).filter(p => isFinite(p[1]));
  if (series.length < 2) throw new Error("short series " + m.fred);
  const last = series[series.length - 1], prev = series[series.length - 2];
  return {
    id: m.id, group: m.group, name: m.name, unit: m.unit, dp: m.dp, cost: m.cost, monthly: true,
    value: last[1], prev: prev[1], date: last[0],
    change_pct: (last[1] / prev[1] - 1) * 100,
    series: series.slice(-12),
    source: "IMF via FRED (monthly average)", url: `https://fred.stlouisfed.org/series/${m.fred}`
  };
}

/* ---------- News (Google News RSS search) ---------- */
function decode(s) {
  return s.replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
}
// Tidy a headline: drop source tags, shouting prefixes and stray spacing
function cleanTitle(t, source) {
  t = String(t || "").replace(/\s+/g, " ").trim();
  if (source) for (const sep of [" - ", " | ", " – ", " — "]) if (t.toLowerCase().endsWith((sep + source).toLowerCase())) t = t.slice(0, -(sep.length + source.length));
  t = t.replace(/\s[|–—-]\s[^|–—-]{2,30}\.(com|fr|net|org|info|cg|cm|ci|sn|africa)$/i, "");
  t = t.replace(/^(EXCLUSIVE|EXCLUSIF|BREAKING|URGENT|VIDEO|VIDÉO|PHOTOS?|LIVE|DIRECT|UPDATE \d+|ANALYSIS|ANALYSE|INTERVIEW|ENTRETIEN|OPINION|TRIBUNE)\s*[:\-–|]\s*/i, "");
  t = t.replace(/^\((VIDEO|VIDÉO|PHOTOS?|AUDIO)\)\s*/i, "").replace(/\s+([,.])/g, "$1");
  if (t === t.toUpperCase() && /[A-Z]{4}/.test(t)) t = t.charAt(0) + t.slice(1).toLowerCase();   // ALL CAPS headline
  return t.trim();
}
function cleanDesc(d, title) {
  d = decode(String(d || "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(BOILER, " ").replace(/&[lr]squo;/g, "’").trim();
  d = d.replace(/^By [A-Z][\w.'-]+(?: [A-Z][\w.'-]+){0,3}\s+(?=[A-Z]{2,})/, "").replace(/^[A-ZÀ-Ý][A-ZÀ-Ý .,'’-]{1,40}(?:,\s*\w{3,9}\.?\s*\d{1,2})?\s*\([^)]{2,30}\)\s*[-–—]\s*/, "");
  if (!d || d.length < 40) return null;
  const tw = title.toLowerCase().slice(0, 40);
  if (d.toLowerCase().startsWith(tw)) return null;                         // just repeats the headline
  if (/cookie|subscribe|abonnez|javascript|sign up|newsletter|all rights reserved/i.test(d)) return null;
  if (d.length > 230) d = d.slice(0, 230).replace(/\s+\S*$/, "") + "…";
  return d;
}
let GN_FAILS = 0;   // Google News refusals (503) in this run
async function newsQuery(cat, q) {
  // Google News sometimes refuses for a while; after 4 refusals, or past 10 minutes, skip it so the run always finishes (earlier stories are reused)
  if (GN_FAILS >= 4 || Date.now() - T0 > 10 * 60e3) throw new Error("skipped: Google News busy or time budget reached");
  if (typeof q === "string") q = { q, hl: "en", gl: "US" };   // a plain text query: English, US edition
  q = { hl: "en", gl: "US", ...q };
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q.q + " when:" + ((cfg.news.find(x => x.cat === cat) || {}).max_age_days || cfg.news_max_age_days) + "d")}&hl=${q.hl}&gl=${q.gl}&ceid=${q.gl}:${q.hl}`;
  let xml;
  try { xml = await get(url, "xml"); GN_FAILS = 0; } catch (e) { if (/\b(429|503)\b/.test(e.message)) GN_FAILS++; throw e; }
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]).map(b => {
    let title = tag(b, "title");
    const source = tag(b, "source");
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
    title = cleanTitle(title, source);
    return { cat, lang: q.hl, title, source: source || "Google News", url: tag(b, "link"), date: new Date(tag(b, "pubDate") || Date.now()).toISOString() };
  }).filter(x => x.title && x.url);
}
/* ---------- Official & regulatory sources: Ministry of Finance, tax administration, BEAC, COBAC, Les Dépêches de Brazzaville ---------- */
const OFFICIAL_FEEDS = [
  { name: "Ministère des Finances", cat: "congo", urls: ["https://www.finances.gouv.cg/feed/", "https://finances.gouv.cg/feed/", "https://www.finances.gouv.cg/rss.xml"] },
  { name: "Impôts (DGID)", cat: "congo", urls: ["https://www.impots.cg/feed/", "https://impots.gouv.cg/feed/"] },
  { name: "BEAC", cat: "cemac", urls: ["https://www.beac.int/feed/"] },
  { name: "Les Dépêches de Brazzaville", cat: "congo", urls: ["https://www.adiac-congo.com/rss.xml", "https://www.adiac-congo.com/feed"] },
];
const OFFICIAL_Q = [
  { cat: "congo", q: "ministère des finances Congo Brazzaville circulaire OR note OR communiqué", hl: "fr", gl: "CG" },
  { cat: "congo", q: "impôts Congo Brazzaville NIU OR DGID OR fiscalité", hl: "fr", gl: "CG" },
  { cat: "congo", q: "douanes Congo Brazzaville OR \"loi de finances\" Congo", hl: "fr", gl: "CG" },
  { cat: "congo", q: "site:adiac-congo.com économie OR finances OR impôts", hl: "fr", gl: "CG" },
  { cat: "cemac", q: "BEAC communiqué OR décision OR \"comité de politique monétaire\"", hl: "fr", gl: "CM" },
  { cat: "cemac", q: "COBAC règlement OR banques CEMAC", hl: "fr", gl: "CM" },
];
const ECON_OFF = /financ|budget|impôt|impot|fiscal|NIU|douane|taxe|tva|loi de finances|banque|bancaire|monétaire|crédit|dette|trésor|BEAC|COBAC|CEMAC|économ|entreprise|investiss|marché public|circulaire|décret|arrêté|règlement|réforme/i;
const OFFICIAL_MEMO = {};   // the official feeds are read once per run, then shared by the Congo and Official sections
function officialNews(cat) { return OFFICIAL_MEMO[cat] ||= officialNews0(cat); }
async function officialNews0(cat) {
  const out = [];
  for (const f of OFFICIAL_FEEDS.filter(f => f.cat === cat)) {
    let ok = false;
    for (const u of f.urls) {
      try {
        const xml = await get(u, "xml"); const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
        if (!items.length) continue;
        for (const b of items.slice(0, 15)) { const title = cleanTitle(tag(b, "title"), f.name), date = new Date(tag(b, "pubDate") || Date.now()).toISOString();
          if (title && ECON_OFF.test(title + " " + tag(b, "description"))) out.push({ cat, lang: "fr", title, source: f.name, url: tag(b, "link"), date, official: true }); }
        ok = true; log.push(`official ${f.name}: ${items.length} items from ${u}`); break;
      } catch (e) { /* try the next address */ }
    }
    if (!ok) log.push(`official ${f.name}: no readable feed`);
  }
  for (const q of OFFICIAL_Q.filter(q => q.cat === cat)) {
    try { const got = await newsQuery(cat, { ...q, q: q.q }); out.push(...got.filter(h => ECON_OFF.test(h.title)).map(h => ({ ...h, official: /adiac|dépêches|gouv|beac|cobac|ministère|finances|impôts/i.test(h.source + " " + h.title) }))); }
    catch (e) { log.push(`official query: ${e.message}`); }
  }
  return out;
}
/* ---------- Importance score: keeps the big stories, drops the filler ---------- */
const SRC_TOP = /\b(reuters|bloomberg|financial times|ft\.com|the economist|wall street journal|wsj|associated press|ap news|afp|bbc|cnbc|nikkei|le monde|les echos|jeune afrique|agence ecofin|ecofin|rfi|the africa report|african business|business insider africa|semafor|la tribune|france 24|tv5monde|imf|banque mondiale|world bank|beac|bceao|sika finance|financial afrik|investir au cameroun|ecomatin|la nouvelle tribune|forbes afrique|capital finance)\b/i;
const SRC_LOW = /\b(blog|wordpress|medium|tv\b|web tv|radio|news24\.cd|benin web)\b/i;
const KEY_UP = /\b(beac|cemac|cémac|réserves?|reserves|souverain\w*|sovereign|bancaires?|bourse|brvm|stock|fonds|funds?|rachat|takeover|bceao|uemoa|imf|fmi|world bank|banque mondiale|afdb|bad|bdeac|eurobonds?|bonds?|obligat\w*|debt|dette|budget|loi de finances|inflation|interest rates?|taux|central bank|banque centrale|fed|ecb|bce|gdp|pib|growth|croissance|recession|récession|oil|pétrole|brent|opec|opep|gas|gaz|dollar|euro|fcfa|cfa|devise|currency|exchange rate|tariffs?|droits de douane|sanctions|default|défaut|downgrade|rating|notation|moody'?s|fitch|s&p|banks?|banques?|bank\w*|treasury|trésor|liquidity|liquidité|investment|investissement|ipo|merger|fusion|acquisition|election|élection|coup|government|gouvernement|minist\w*|president|président|strike|grève|shortage|pénurie|prices?|prix)\b/i;
const KEY_DOWN = /\b(football|soccer|basket\w*|can 20\d\d|ligue 1|match|sport\w*|concert|music|musique|festival|film|cinéma|miss|beauty|beauté|celebrity|célébrit\w*|horoscope|recipe|recette|fashion|mode|wedding|mariage|anniversary|anniversaire|célèbrent|celebrates?|award|prix d'excellence|gala|coconut|noix de coco|church|église|pilgrim\w*|obituary|nécrologie|lottery|loto|play-by-play|stock price, news, quote|quote and history|starts new role|nudge word|price prediction|divorce\w*|ex-wife|ex-husband|ex-épouse|scandale people|gossip|people|royal family|famille royale|actor|actress|acteur|actrice|singer|chanteu\w*|influencer|influenceu\w*|tiktok star)\b/i;
const FOLLOW_RE = (cfg.follow || []).length ? new RegExp("\\b(" + cfg.follow.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "i") : null;
function importance(h) {
  let s = 1;
  if (FOLLOW_RE && FOLLOW_RE.test(h.title)) s += 1;                 // topics Rayan follows
  if (SRC_TOP.test(h.source)) s += 1.5; else if (SRC_LOW.test(h.source)) s -= 0.5;
  const up = (h.title.match(new RegExp(KEY_UP.source, "gi")) || []).length;
  s += Math.min(2, up * 0.7);
  if (KEY_DOWN.test(h.title)) s -= 2;
  if (cut(h.title)) s -= 0.3;
  const ageH = (Date.now() - new Date(h.date)) / 36e5;
  s -= Math.min(1.5, Math.max(0, ageH - 12) / 24);       // fresher is better, gently
  return Math.round(Math.max(0, Math.min(5, s)) * 10) / 10;
}
// Les Dépêches de Brazzaville (adiac-congo.com) is Rayan's reference for Congo: its whole feed is read (sport and culture aside)
// and its stories lead the Congo section.
let ADIAC_MEMO = null;
const isAdiac = h => /adiac-congo|d[ée]p[êe]ches de brazzaville/i.test((h.source || "") + " " + (h.url || ""));
function adiacNews() { return ADIAC_MEMO ||= (async () => {
  const out = [];
  for (const u of ["https://www.adiac-congo.com/rss.xml", "https://www.adiac-congo.com/feed"]) {
    try {
      const xml = await get(u, "xml"); const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
      if (!items.length) continue;
      for (const b of items.slice(0, 30)) { const title = cleanTitle(tag(b, "title"), "Les Dépêches de Brazzaville"), date = new Date(tag(b, "pubDate") || Date.now()).toISOString();
        if (title && !KEY_DOWN.test(title) && !/^edition[_ ]/i.test(title) && !/\bsupplement\b/i.test(title)) out.push({ cat: "congo", lang: "fr", title, source: "Les Dépêches de Brazzaville", url: tag(b, "link"), date, adiac: true }); }
      log.push(`adiac feed: ${items.length} items, ${out.length} articles`); break;
    } catch (e) { /* try the next address */ }
  }
  // The feed mostly lists the PDF editions, so the article links are read from the site's pages (newest id first)
  const seenU = new Set(out.map(h => h.url)), page = [];
  for (const u of ["https://www.adiac-congo.com/", "https://www.adiac-congo.com/rubrique/economie", "https://www.adiac-congo.com/rubrique/politique", "https://www.adiac-congo.com/rubrique/societe"]) {
    try {
      const html = await get(u, "text"); let n = 0;
      for (const m of html.matchAll(/<a[^>]+href="((?:https:\/\/www\.adiac-congo\.com)?\/content\/[a-z0-9-]+-(\d{5,7}))"[^>]*>([^<]{25,220})<\/a>/gi)) {
        const url = m[1].startsWith("http") ? m[1] : "https://www.adiac-congo.com" + m[1];
        const title = m[3].replace(/&#0?39;|&rsquo;/g, "’").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
        if (seenU.has(url) || title.split(" ").length < 5 || KEY_DOWN.test(title) || /^(edition|suppl[ée]ment)/i.test(title)) continue;
        seenU.add(url); page.push({ id: +m[2], h: { cat: "congo", lang: "fr", title, source: "Les Dépêches de Brazzaville", url, date: new Date().toISOString(), adiac: true } }); n++;
      }
      log.push(`adiac page ${u.replace("https://www.adiac-congo.com", "") || "/"}: ${n} articles`);
    } catch (e) { log.push(`adiac page ${u}: ${e.message}`); }
  }
  out.push(...page.sort((a, b) => b.id - a.id).slice(0, 25).map(x => x.h));
  return out;
})(); }
// Publishers' own feeds: stories arrive with their summary and photo (Google News links cannot be opened by the update)
async function feedNews(n, url) {
  const xml = await get(url, "xml"), maxH = ((n.max_age_days || cfg.news_max_age_days) * 24) + 6;
  return [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/g)].map(m => m[0]).map(b => {
    const title = cleanTitle(decode(tag(b, "title")).replace(/<[^>]+>/g, "").trim(), "");
    const link = tag(b, "link") || ((b.match(/<link[^>]+href=["']([^"']+)["']/i) || [])[1]) || "";
    const date = new Date(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date") || Date.now());
    const img = ((b.match(/<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/i) || b.match(/<enclosure[^>]+url=["']([^"']+\.(?:jpe?g|png|webp)[^"']*)["']/i) || b.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1]) || null;
    const desc = cleanDesc(tag(b, "description") || tag(b, "summary") || tag(b, "content"), title);
    let source = ""; try { source = ({ "www.france24.com": "France 24", "www.rfi.fr": "RFI", "feeds.bbci.co.uk": "BBC", "www.bbc.co.uk": "BBC", "www.aljazeera.com": "Al Jazeera", "www.financialafrik.com": "Financial Afrik", "www.jeuneafrique.com": "Jeune Afrique", "theconversation.com": "The Conversation", "feeds.hbr.org": "Harvard Business Review", "hbr.org": "Harvard Business Review", "www.lesechos.fr": "Les Echos", "services.lesechos.fr": "Les Echos", "www.iasplus.com": "IAS Plus", "www.lorientlejour.com": "L'Orient-Le Jour", "today.lorientlejour.com": "L'Orient Today", "www.agenceecofin.com": "Agence Ecofin", "www.ifrs.org": "IFRS Foundation" })[new URL(link || url).host] || new URL(link || url).host.replace(/^www\./, ""); } catch {}
    return { cat: n.cat, lang: n.feed_lang && n.feed_lang[url] || (/\/fr\/|lesechos|jeuneafrique|financialafrik|lorientlejour\.com\/rss|agenceecofin/.test(url) ? "fr" : "en"), title, source, url: link, date: date.toISOString(), ...(img && /^https:/.test(img) ? { img } : {}), ...(desc ? { desc } : {}) };
  }).filter(x => x.title && x.url && (Date.now() - new Date(x.date)) / 36e5 <= maxH && !isNaN(new Date(x.date)));
}
async function news(n) {
  const all = [];
  for (const f of n.feeds || []) { try { const got = await feedNews(n, f); all.push(...got); log.push(`feed ${n.cat}: ${got.length} from ${f.replace(/^https?:\/\//, "").slice(0, 50)}`); } catch (e) { log.push(`feed ${n.cat} ${f.slice(0, 50)}: ${e.message.slice(0, 60)}`); } }
  for (const q of n.queries) {
    try { all.push(...await newsQuery(n.cat, q)); } catch (e) { log.push(`news ${n.cat} (${q.hl}): ${e.message}`); }
  }
  if (n.cat === "congo") { try { all.push(...await adiacNews()); } catch (e) { log.push("adiac: " + e.message); } }
  if (n.cat === "congo" || n.cat === "official") { for (const oc of ["congo", "cemac"]) { try { all.push(...(await officialNews(oc)).map(h => ({ ...h, cat: n.cat }))); } catch (e) { log.push("official: " + e.message); } } }
  const strict = !!SECTION[n.cat];
  const fresh = all.filter(h => (["congo", "official", "lebanon"].includes(n.cat) || !LOCAL_ABROAD.test(h.title || "")) && !JUNK.test(h.title || "") && !PERSONAL_TRADES.test(h.title || "") && !(["congo", "official"].includes(n.cat) && CG_SOFT.test(h.title || "")) && !NONSENSE.test(h.title || "") && !JUNK_SOURCES.test(String(h.source || "").trim()) && !FLUFF.test(h.title || "") && !staleYear(h.title || "") && !/https?:\/\//i.test(h.title || "") && !/^facebook$|^instagram$|^x\.com$|^tiktok$/i.test(String(h.source || "").trim()) && !isJunkSource(h.source) && !/\+\w+\+/.test(h.title || "") && !/\bundefined\b/i.test(h.title || "") && String(h.title || "").trim().split(/\s+/).length >= 5 && (Date.now() - new Date(h.date)) / 36e5 <= (h.official ? 24 * 7 : ["lebanon", "bev", "cfo", "freight"].includes(n.cat) ? 96 : n.cat === "official" ? 24 * 7 : 48) && !isDRC(h.title + " " + (h.desc || "")));   // official notices stay a week   // nothing older than 48 hours; no DRC news
  const rel = strict ? fresh.filter(h => sectionOk(n.cat, h.title) || (n.cat === "congo" && isAdiac(h)) || (h.official && /Ministère des Finances|Impôts|BEAC|Dépêches/.test(h.source) && sectionOk(n.cat, "Congo " + h.title))) : fresh;   // v37: on-topic only; an official Congolese source counts as Congo news even when its title omits "Congo" (Beverages & packaging, CFO & treasury)
  if (strict) log.push(`${n.cat}: ${rel.length}/${all.length} on topic`);
  if (strict && !rel.length) log.push(`${n.cat} sample: ${all.slice(0, 3).map(h => Math.round((Date.now() - new Date(h.date)) / 36e5) + "h " + (h.title || "").slice(0, 60)).join(" | ")}`);
  if (n.cat === "congo") log.push(`official: ${all.filter(h => h.official).length} found, ${rel.filter(h => h.official).length} recent; e.g. ${all.filter(h => h.official).slice(0, 3).map(h => h.date.slice(0, 10) + " " + h.title.slice(0, 50)).join(" | ")}`);
  rel.forEach(h => h.score = h.official ? Math.min(5, Math.max(4, importance(h) + 2)) : importance(h));
  if (n.cat === "congo") rel.forEach(h => { if (isAdiac(h) && !h.official) h.score = Math.min(5, Math.max(3, h.score + 1.5)); });   // Les Dépêches de Brazzaville first   // official and regulatory notices lead
  const keep = rel.filter(h => h.score >= 1.5);                 // drop the filler when there is enough real news
  const pool = strict ? (keep.length >= 3 ? keep : rel) : keep.length >= 3 ? keep : rel.filter(h => h.score >= 1);   // filler (score under 1) never pads a section   // strict sections: fewer stories rather than off-topic ones
  const sorted = pool.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
  const off = sorted.filter(h => h.official).slice(0, 3);          // up to 3 official notices always make the section
  const adi = n.cat === "congo" ? sorted.filter(h => !off.includes(h) && isAdiac(h)).slice(0, 10) : [];   // Congo: up to 5 stories of Les Dépêches de Brazzaville lead...
  const others = sorted.filter(h => !off.includes(h) && !adi.includes(h) && !(n.cat === "congo" && isAdiac(h)));   // ...and the other Congolese and regional sources follow, up to 8
  if (n.cat === "congo") log.push(`congo mix: ${all.length} found (${all.filter(isAdiac).length} Dépêches), ${fresh.length} recent, ${rel.length} on topic, ${pool.length} kept → ${off.length} official + ${adi.length} Dépêches + ${Math.min(others.length, cfg.news_per_category)} others`);
  return [...off, ...adi, ...others.slice(0, cfg.news_per_category * 5)];   // extra candidates: the section is cut to size after the no-repeat filter
}

/* ---------- Summary: AI if a key is set, rules otherwise ---------- */
const SIXTY_PICK = { congo: 4, worldwide: 2, lebanon: 2, cfo: 1, bev: 1, tech: 1 }; // the edition: weighted to what Rayan reads first (Congo & CEMAC, the international economy, Lebanon)
// A headline Google News cut short ends with "…" or a dangling small word ("…lever près de")
function cut(t) { return /(\u2026|\.\.\.)\s*$/.test(t) || /\s(de|du|des|la|le|les|l'|d'|à|au|aux|et|en|pour|près|sur|par|avec|dans|un|une|of|the|to|a|an|and|for|in|on|with|at|by|from|as)$/i.test(t.trim()); }
function fullTitle(h, cand) {           // use a longer title from Bing or the article if it continues ours
  if (!cand || !cut(h.title)) return;
  const a = h.title.replace(/(\u2026|\.\.\.)\s*$/, "").trim().toLowerCase().slice(0, 40), c = decode(cand).replace(/\s+[-|–]\s+[^-|–]{2,40}$/, "").trim();
  if (c.toLowerCase().startsWith(a) && c.length > h.title.length && !cut(c)) h.title = c;
}
function rulesSummary(markets, fx, headlines) {
  // A short, fresh briefing: rank by importance, freshness, a real summary and a hard number
  const ageH = h => (Date.now() - new Date(h.date)) / 36e5;
  const rank = h => (h.score || 0) + (h.desc ? 1 : 0) + (ageH(h) < 24 ? 1 : ageH(h) > 48 ? -2 : 0) + (/\d/.test(h.title) ? 0.5 : 0) + (h.cat === "worldwide" ? 0.3 : 0);
  const pool = headlines.filter(h => h.cat in SIXTY_PICK && !cut(h.title)).sort((a, b) => rank(b) - rank(a));
  const pick = [], per = {};
  const take = (max, n) => { for (const h of pool) { if (pick.length >= n) break; if (pick.includes(h) || (per[h.cat] || 0) >= max) continue; pick.push(h); per[h.cat] = (per[h.cat] || 0) + 1; } };
  take(1, Object.keys(SIXTY_PICK).length);                    // one per section first: the top 3 come from here
  take(3, Object.values(SIXTY_PICK).reduce((a, b) => a + b, 0));   // then the rest, at most 3 per section
  const out = { en: [], fr: [] };
  pick.forEach((h, k) => {
    const lab = cfg.news.find(x => x.cat === h.cat) || { label_en: h.cat, label_fr: h.cat };
    const it = { level: k < 3 ? "high" : "", kind: (Date.now() - new Date(h.date)) / 36e5 > 72 ? "analysis" : "news", cat: h.cat, owner: lab.label_en, title: (h.t && h.t.en) || h.title, detail: (h.d && h.d.en) || "", source: h.source, date: h.date, impact: "", url: h.url, img: h.img || null };
    out.en.push(it); out.fr.push({ ...it, owner: lab.label_fr, title: (h.t && h.t.fr) || h.title, detail: (h.d && h.d.fr) || "" });
    (out.ar = out.ar || []).push({ ...it, owner: lab.label_ar || lab.label_en, title: (h.t && h.t.ar) || it.title, detail: (h.d && h.d.ar) || it.detail });
  });
  return out;
}

/* v34: one AI caller for every provider. Free options: Gemini (Google AI Studio) or Groq. */
function aiProvider() {
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.GROQ_API_KEY) return "groq";
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL) return "openai";
  return null;
}
// Gemini first; when it is out of quota (429) or down, Groq takes over if its key is set
async function llm(prompt, maxTokens = 3000) {
  const p0 = aiProvider(); if (!p0) return null;
  const ps = [p0]; if (p0 !== "groq" && process.env.GROQ_API_KEY) ps.push("groq");
  let err;
  for (const p of ps) { try { return await llmOne(p, prompt, maxTokens); } catch (e) { err = e; if (/time budget/.test(e.message)) break; if (ps.length > 1 && p !== ps[ps.length - 1]) log.push(`ai: ${p} failed (${e.message.slice(0, 80)}), trying ${ps[ps.indexOf(p) + 1]}`); } }
  throw err;
}
async function llmOne(p, prompt, maxTokens) {
  const left = () => AI_BUDGET_MS - (Date.now() - T0);
  if (left() < 20e3) throw new Error("AI time budget used up");
  if (p === "anthropic") {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(Math.min(120e3, left())),
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }) });
    if (!r.ok) throw new Error("Anthropic " + r.status + " " + (await r.text()).slice(0, 300));
    return (await r.json()).content?.map(c => c.text || "").join("");
  }
  const C = {
    gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: process.env.GEMINI_API_KEY, models: [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"] },
    groq: { url: "https://api.groq.com/openai/v1/chat/completions", key: process.env.GROQ_API_KEY, models: [process.env.GROQ_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "meta-llama/llama-4-maverick-17b-128e-instruct", "meta-llama/llama-4-scout-17b-16e-instruct", "moonshotai/kimi-k2-instruct-0905", "llama-3.1-8b-instant"] },
    openai: { url: "https://api.openai.com/v1/chat/completions", key: process.env.OPENAI_API_KEY, models: [process.env.OPENAI_MODEL] }
  }[p];
  let last = "";
  for (const model of C.models.filter(Boolean)) {
    for (const extra of p === "gemini" ? [{ reasoning_effort: "low" }, {}] : [{}]) {   // less "thinking" = faster answers
      let r;
      try {
        if (left() < 20e3) throw new Error("AI time budget used up");
        r = await fetch(C.url, { method: "POST", signal: AbortSignal.timeout(Math.min(150e3, left())),
          headers: { "authorization": "Bearer " + C.key, "content-type": "application/json" },
          body: JSON.stringify({ model, max_tokens: maxTokens, ...extra, messages: [{ role: "user", content: prompt }] }) });
      } catch (e) { last = `${model}: ${e.message}`; log.push("ai try " + last); break; }   // timeout: move on to the next model
      if (r.ok) { const t = (await r.json()).choices?.[0]?.message?.content; if (t) { log.push(`ai: ${p} ${model}`); return t; } last = model + " empty"; log.push("ai try " + last); break; }
      last = `${model} ${r.status} ${(await r.text()).slice(0, 160).replace(/\s+/g, " ")}`; log.push("ai try " + last);
      if (r.status === 401 || r.status === 403) throw new Error(p + " " + last);   // bad key
      if (r.status !== 400) break;   // 400 may be the reasoning option: retry once without it
    }
  }
  throw new Error(p + " " + last);
}
// News fact check: numbers in AI-written text that the article does not contain
const NEWS_AUDIT = { checked: 0, fixed: 0 };
function numsOf(t) { return (String(t || "").match(/\d{1,3}(?:[,\u202f\u00a0 ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g) || []).map(n => { n = n.replace(/[\u202f\u00a0 ]/g, ""); if (/^\d+,\d{1,2}$/.test(n)) n = n.replace(",", "."); n = n.replace(/,(?=\d{3}\b)/g, ""); return n.replace(/^(\d+)\.0+$/, "$1"); }); }
function unsupportedNums(t, src) {
  const have = new Set(numsOf(src).flatMap(n => [n, n.replace(/\./g, ""), String(parseFloat(n))]));
  return [...new Set(numsOf(t))].filter(n => { const v = parseFloat(n); if (!isFinite(v) || (v < 10 && !/\./.test(n))) return false;   // small whole numbers are often words in the article
    return !have.has(n) && !have.has(n.replace(/\./g, "")) && !have.has(String(v)); });
}
async function aiSummary(markets, fx, headlines) {
  const pool = headlines.map((h, i) => ({ i, cat: h.cat, title: (h.t && h.t.en) || h.title, description: String((h.d && h.d.en) || h.desc || "").slice(0, 400), source: h.source, date: h.date.slice(0, 10), hours_ago: Math.round((Date.now() - new Date(h.date)) / 36e5) }))
                        .filter(h => h.cat in SIXTY_PICK && h.hours_ago <= 48);
  if (!pool.length) return null;
  const labels = Object.fromEntries(cfg.news.map(n => [n.cat, { en: n.label_en, fr: n.label_fr }]));
  const prompt = `You edit "Overnight in 60 seconds", the top of a morning news brief read by Rayan, a finance executive in ${cfg.city}, Republic of Congo.

Rayan's interests, in order: (1) business and the economy in the Republic of Congo and CEMAC — public finance, taxes, customs, debt, BEAC/COBAC, banks, companies, investment, oil; (2) the international economy — central banks (Fed, ECB, BoE, PBoC), inflation, growth, trade and tariffs, oil and commodities, the dollar and the euro, IMF/World Bank, China, the euro zone and the US economy; (3) Lebanon — its economy, banks, government and security — and the Lebanese diaspora doing business in Africa; (4) FMCG, beverages and packaging, above all PET resin, preform and bottle prices and supply (he buys PET: include a PET price/supply story when one exists); (5) treasury, FX and rates; (6) technology and AI, only the big moves. In "bev" he wants only stories that can reach his business: global or African drink makers (Coca-Cola, Heineken, Castel, Diageo…), beverage and packaging markets, and input prices and supply (PET, sugar, aluminium, CO2); a small shop, bar, pub or craft brewery in another country is filler. Whenever a company or place is not world-famous, the detail says what it is and where (e.g. "Le Saint-Bock, a Montreal craft-beer pub"). He finds niche Wall Street / hedge-fund / bond-dealer stories, West African (UEMOA, Nigeria, Ghana, Côte d'Ivoire) items, and politics-only or protocol news (meetings, audiences, campaigns, sport) uninteresting.
From the headlines below, pick the 20 most important news stories of the last 48 hours for a video news feed: 7 from "congo" (Republic of Congo and CEMAC business and economy), 4 from "worldwide" (the international economy: central banks, inflation, growth, trade, oil and commodities, major economies), 3 from "lebanon" (Lebanon's most important news, or Lebanese diaspora business in Africa), 2 from "cfo" (treasury, FX, rates, BEAC, banking regulation), 2 from "bev" (beverages, FMCG, packaging, PET), 1 from "tech" (only a big AI or tech move) and 1 from "africa" (Central Africa first). Skip duplicates. Order them as a mixed feed following his interests: the most relevant story for him first, and never two stories from the same category in a row.
RELEVANCE TEST, for every pick whatever its section: you must be able to say in one sentence how it touches one of his interests (Congo/CEMAC, the world economy and markets, Lebanon, beverages/FMCG/packaging inputs, treasury and FX, big tech). A small company, shop, bar or local event in another country, local politics, crime or society news abroad fail the test: skip them even if a section is left short. Score every candidate's importance from 1 (filler) to 5 (market-moving); never pick a story scoring below 3 (sport, culture, ceremonies, anniversaries, PR, minor local items), even if a section then has fewer stories.
For each give: cat (worldwide|africa|congo|cfo|bev|tech|lebanon), score (3-5), level ("high" if score 5, else "med"), kind ("news" for a new development, "analysis" for commentary, explainers or data older than 48 hours), title (clear, max 14 words, rewritten from the headline), detail (REPORTED FACTS ONLY: one or two sentences that explain the development using the headline and its description — who did what, how much, and the context — without simply repeating the title; never invent facts or numbers), impact (INFERRED IMPLICATION: one short sentence on the likely consequence for markets, prices, rates, budgets or the region; keep the same actors as the story — investment funds are not banks, a government is not a company; leave "" if the facts do not support an implication), short (the title cut to a punchy 4-7 word headline, e.g. "Congo raises 18.2bn FCFA"), gist (the single most important extra fact in 5-8 words, no full stop, e.g. "misses 25bn target as banks hold back"; must not repeat the short headline), source_index (the headline's i). Every item must describe its own headline: never mix facts from two headlines.
Also write "takeaway": one line (max 22 words) that sums up the day for Rayan, mixing the biggest story with the key market move (oil, dollar, CFA), in English and French.
The first 9 items are his daily report, and the first 5 are his video: make the first 5 two Congo/CEMAC, one international economy, one Lebanon and one more Congo/CEMAC or international economy; make the first 9 at least 4 Congo/CEMAC, 2 international economy, 2 Lebanon (its most important news, or a Lebanese diaspora business story in Africa) and 1 FMCG/PET; strongly prefer consequential developments from the last 24-48 hours (hours_ago), and prefer stories with a hard number (rate, amount, %). If a section has nothing worth reading, give its place to another of his interests rather than filler.
Return JSON only: {"takeaway":{"en":"...","fr":"..."},"en":[8 items],"fr":[the same items in natural French]}.

MARKETS: ${JSON.stringify(markets.filter(m => ["usdxaf","brent","gold","eurusd"].includes(m.id)).map(m => ({ name: m.name, value: +m.value.toFixed(2), change_pct: +(m.change_pct || 0).toFixed(2) })))}

HEADLINES:
${JSON.stringify(pool)}`;

  const text = await llm(prompt, 6000);
  if (!text) return null;

  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (!Array.isArray(json.en) || json.en.length === 0) throw new Error("AI output missing en");
  if (!Array.isArray(json.fr) || json.fr.length !== json.en.length) { log.push("ai: French missing, using English for fr"); json.fr = json.en.map(x => ({ ...x })); }   // a lighter model sometimes skips the French; the stories matter more
  for (const lang of ["en", "fr"]) {
    json[lang] = json[lang].slice(0, 20).map(x => {
      const h = Number.isInteger(x.source_index) ? headlines[x.source_index] : null;
      const cat = (h && h.cat) || x.cat;
      const ageH = h ? (Date.now() - new Date(h.date)) / 36e5 : 0, clean = s => String(s || "").replace(/^\s*(?:impact(?: (?:pour|on) [^:]{0,30})?|implication|الأثر|التأثير|الأثر المتوقع)\s*[:：]\s*/i, "");
      return { level: x.level === "high" || x.score >= 5 ? "high" : "med", score: Number(x.score) || null, cat, source: h ? h.source : "", date: h ? h.date : null, img: h ? h.img || null : null, owner: (labels[cat] || {})[lang] || "", title: String(x.title || ""),
               kind: x.kind === "analysis" || ageH > 72 ? "analysis" : "news", detail: String(x.detail || ""), impact: clean(x.impact), gist: clean(x.gist).replace(/[.。]$/, "").slice(0, 70), short: clean(x.short).replace(/[.。]$/, "").slice(0, 60), url: h ? h.url : null, _h: h };
    });
  }
  // v37: every summary must belong to its own article, and no implication may swap the actors
  const keepIdx = json.en.map((x, k) => { const h = x._h; if (!h) return false;
    const src = [(h.t && h.t.en) || h.title, (h.d && h.d.en) || h.desc || ""].join(" ");
    if (!sameStory(x.title, src)) { log.push("ai: dropped mismatched summary " + x.title); return false; }
    if (actorSwap(src + " " + x.title + " " + x.detail, x.impact)) { log.push("ai: removed actor-swapping implication on " + x.title); x.impact = ""; if (json.fr[k]) json.fr[k].impact = ""; }
    if (x.detail.trim().toLowerCase() === x.title.trim().toLowerCase()) { x.detail = ((h.d && h.d.en) || h.desc || ""); }
    // fact check: every figure the AI writes must be in the article itself (title or description), or it is taken out
    const srcAll = src + " " + h.title + " " + (h.desc || "") + " " + ((h.d && h.d.fr) || "") + " " + ((h.t && h.t.fr) || "");
    const bad = t => unsupportedNums(t, srcAll);
    if (bad(x.title).length) { NEWS_AUDIT.fixed++; log.push(`fact-check: title figures ${bad(x.title).join(",")} not in the article → source title used (${h.source})`); x.title = (h.t && h.t.en) || h.title; if (json.fr[k]) json.fr[k].title = (h.t && h.t.fr) || h.title; }
    if (bad(x.detail).length) { NEWS_AUDIT.fixed++; log.push(`fact-check: detail figures ${bad(x.detail).join(",")} not in the article → article description used (${h.source})`); x.detail = (h.d && h.d.en) || h.desc || ""; if (json.fr[k]) json.fr[k].detail = (h.d && h.d.fr) || h.desc || ""; }
    if (bad(x.impact).length) { NEWS_AUDIT.fixed++; log.push(`fact-check: implication figures ${bad(x.impact).join(",")} not in the article → implication removed`); x.impact = ""; if (json.fr[k]) json.fr[k].impact = ""; }
    NEWS_AUDIT.checked++;
    return true; });
  for (const lang of ["en", "fr"]) json[lang] = json[lang].filter((x, k) => keepIdx[k]).map(({ _h, ...x }) => x);
  // drop what is not his news even if the AI picked it (a foreign company's executives' share sales, option strikes...)
  const offTopic = x => PERSONAL_TRADES.test(x.title || "") || JUNK_SOURCES.test(String(x.source || "").trim());
  { const keep = json.en.map(x => !offTopic(x)); if (keep.some(k => !k)) log.push("ai: dropped off-topic picks " + json.en.filter((x, k) => !keep[k]).map(x => x.title).join(" | "));
    for (const lang of ["en", "fr"]) json[lang] = json[lang].filter((x, k) => keep[k]); }
  // the first five follow his order of interests: at least two Congo/CEMAC and one Lebanon when there are such stories from the last 48 hours
  { const used = new Set(json.en.map(x => x.url)), fresh = h => (Date.now() - new Date(h.date)) / 36e5 <= 48;
    const cand = cat => headlines.filter(h => (cat === "congo" ? ["congo", "official"].includes(h.cat) : h.cat === cat) && fresh(h) && !used.has(h.url) && !offTopic(h) && TOP_WORTHY.test(((h.t && h.t.en) || "") + " " + h.title)).sort((a, b) => (b.score || 0) - (a.score || 0));   // economy, money, state, energy... never a charity or culture item
    const mk = (h, lang) => ({ level: "med", score: h.score || null, cat: h.cat, source: h.source, date: h.date, img: h.img || null, owner: (labels[h.cat] || {})[lang] || "", title: (h.t && h.t[lang]) || h.title, kind: "news", detail: (h.d && h.d[lang]) || h.desc || "", impact: "", gist: "", short: "", url: h.url });
    const need = [["congo", 2], ["lebanon", 1]];
    for (const [cat, n] of need) { const have = json.en.slice(0, 5).filter(x => cat === "congo" ? ["congo", "official"].includes(x.cat) : x.cat === cat).length;
      const add = cand(cat).slice(0, Math.max(0, n - have));
      add.forEach(h => { used.add(h.url); const at = Math.min(json.en.length, cat === "congo" ? 0 : 2); json.en.splice(at, 0, mk(h, "en")); json.fr.splice(at, 0, mk(h, "fr")); log.push(`briefing: added ${cat} story to the top five: ${h.title}`); }); } }
  if (json.en.length < 3) throw new Error("too few matching summaries");
  if (!json.takeaway || !json.takeaway.en) json.takeaway = null;
  return json;
}
function rulesTakeaway(markets, summary) {
  const M = id => markets.find(m => m.id === id), p = m => m && typeof m.change_pct === "number" ? (m.change_pct > 0 ? "+" : m.change_pct < 0 ? "−" : "") + Math.abs(m.change_pct).toFixed(1) + "%" : null;
  const b = M("brent"), u = M("usdxaf"), g = M("gold");
  const mk = [b && p(b) && "Brent " + p(b), u && p(u) && "USD/XAF " + p(u), g && p(g) && "gold " + p(g)].filter(Boolean).join(", ");
  const top = (summary.en || [])[0], topFr = (summary.fr || [])[0];
  return { en: (mk ? "Markets: " + mk + "." : "") + (top ? " Top story: " + top.title : ""), fr: (mk ? "Marchés : " + mk.replace("gold", "or").replace(/\./g, ",") + "." : "") + (topFr ? " À la une : " + topFr.title : "") };
}

/* ---------- Photos for Today's cards (Bing News thumbnail, upgraded to the article's own og:image when possible) ---------- */
const STOP = new Set("the a an of to in on for and or with at by from as is are be its de la le les des du et en au aux un une pour par sur dans à".split(" "));
const words = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").split(" ").filter(w => w.length > 2 && !STOP.has(w));
async function fetchText(url, ms = 7000) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "Accept-Language": "en,fr;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(r.status + " " + url);
  return (await r.text()).slice(0, 400000);
}
function ogImage(html, base) {
  const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]*>/i);
  const c = m && m[0].match(/content=["']([^"']+)["']/i);
  if (!c) return null;
  try { const u = new URL(decode(c[1]), base); return /^https:/.test(u.href) && !/logo|placeholder|default/i.test(u.pathname) ? u.href : null; } catch { return null; }
}
const why = {};
/* v33: real photos. Google News links are redirects: decode them to the publisher's page and read its cover photo (og:image). */
let GN = {}, photoDeadline = 0;
const bump = k => { why[k] = (why[k] || 0) + 1; };
async function gnDecode(u) {
  const id = (u.match(/\/articles\/([^?#]+)/) || [])[1]; if (!id) return null;
  let sg, ts, html = "";
  for (const base of ["https://news.google.com/articles/", "https://news.google.com/rss/articles/"]) {
    try { html = await fetchText(base + id + "?hl=en-US&gl=US&ceid=US:en", 8000); } catch (e) { continue; }
    sg = (html.match(/data-n-a-sg="([^"]+)"/) || [])[1]; ts = (html.match(/data-n-a-ts="([^"]+)"/) || [])[1];
    if (sg && ts) break;
  }
  if (!sg || !ts) { bump("gnsig"); if (!why.gnpage) why.gnpage = ((html.match(/<title>([^<]{0,60})/i) || [])[1] || html.slice(0, 60)).replace(/\s+/g, " "); return null; }
  const req = [[["Fbv4je", JSON.stringify(["garturlreq", [["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, Number(ts), sg]), null, "generic"]]];
  const r = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", { method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15" },
    body: "f.req=" + encodeURIComponent(JSON.stringify(req)) });
  const t = await r.text(), part = t.split("\n\n")[1]; if (!part) { bump("gnresp"); return null; }
  const inner = JSON.parse(JSON.parse(part)[0][2]); const art = inner && inner[1];
  return typeof art === "string" && /^https?:/.test(art) ? art : null;
}
async function publisherPhoto(h) {
  if (!/news\.google\.com\/rss\/articles\//.test(h.url || "")) return null;
  const art = await gnDecode(h.url); if (!art) return null;
  const html = await fetchText(art, 7000);
  const od = (html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]*>/i) || [""])[0].match(/content=["']([^"']+)/i);
  const dd = od && cleanDesc(od[1], h.title); if (dd && (!h.desc || dd.length > h.desc.length)) h.desc = dd;
  return ogImage(html, art);
}
async function photoFor(h) {
  const c = GN[h.url];
  if (c && c.img) { bump("cached"); return c.img.replace(/^http:\/\/www\.bing\.com/, "https://www.bing.com"); }
  if (!c || c.v !== 2 || Date.now() - c.at > 6 * 36e5) {
    if (Date.now() < photoDeadline) {
      try { const img = await publisherPhoto(h); if (img) { bump("publisher"); return img; } } catch (e) { bump("gnerr"); }
    }
  }
  let alt = null;
  const mkt = h.lang === "fr" ? "fr-FR" : "en-US", want = new Set(words(h.title)), all = h.title.split(" ");
  for (const q of [all.slice(0, 12).join(" "), [...want].slice(0, 5).join(" "), all.slice(0, 7).join(" ") + " " + h.source]) {
    let xml;
    try { xml = await fetchText(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&mkt=${mkt}`); }
    catch (e) { why[e.message.slice(0, 3)] = (why[e.message.slice(0, 3)] || 0) + 1; continue; }
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map(m => m[1]);
    if (!items.length) { why.empty = (why.empty || 0) + 1; continue; }
    for (const b of items) {
      const got = new Set(words(tag(b, "title"))); const hit = [...got].filter(w => want.has(w)).length;
      if (hit < 3 && hit / Math.max(1, Math.min(want.size, got.size)) < 0.5) continue;   // must be the same story
      const bsrc = tag(b, "News:Source").toLowerCase().replace(/[^a-z0-9]/g, ""), hsrc = (h.source || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/com$/, "");
      if (!bsrc || !hsrc || !(bsrc.includes(hsrc.slice(0, 8)) || hsrc.includes(bsrc.slice(0, 8)))) {   // another outlet's photo of the same story: keep only as a last resort
        why.othersrc = (why.othersrc || 0) + 1;
        const th = (b.match(/<News:Image>([\s\S]*?)<\/News:Image>/i) || [])[1];
        if (!alt && th && hit >= 4 && hit / Math.max(1, Math.min(want.size, got.size)) >= 0.6) alt = decode(th).replace(/^http:/, "https:") + "&w=900&h=1200&c=7&rs=1";
        continue; }
      fullTitle(h, tag(b, "title"));
      if (!h.desc) h.desc = cleanDesc(tag(b, "description"), h.title);
      const thumb = (b.match(/<News:Image>([\s\S]*?)<\/News:Image>/i) || [])[1];
      let article = null; try { article = new URL(decode(tag(b, "link"))).searchParams.get("url"); } catch {}
      if (article) { try { const html = await fetchText(article, 6000); const ot = (html.match(/<meta[^>]+property=["']og:title["'][^>]*>/i) || [""])[0].match(/content=["']([^"']+)/i); if (ot) fullTitle(h, ot[1]);
        const od = (html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]*>/i) || [""])[0].match(/content=["']([^"']+)/i);
        const dd = od && cleanDesc(od[1], h.title); if (dd && (!h.desc || dd.length > h.desc.length)) h.desc = dd;
        const og = ogImage(html, article); if (og) return og; } catch {} }
      if (thumb) return decode(thumb).replace(/^http:/, "https:") + "&w=900&h=1200&c=7&rs=1";
    }
    why.nomatch = (why.nomatch || 0) + 1;
  }
  if (alt) bump("sameStoryOtherOutlet");
  return alt;
}
// Official texts (decrees, orders, circulars) with no summary: read the signed text (PDF) and keep its main articles.
async function decreeDesc(html, base, h) {
  if (!(h.official || /gouv\.cg|journal officiel|minist[èe]re|pr[ée]sidence|beac|cobac|cemac/i.test((h.source || "") + " " + (h.url || "")))) return null;
  let pdf = /\.pdf(\?|$)/i.test(base) ? base : null;
  if (!pdf && html) { const m = [...html.matchAll(/href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)].map(x => x[1]); if (m.length) { try { pdf = new URL(m[0], base).href; } catch {} } }
  if (!pdf && html) { const m = html.match(/href=["']([^"']*(?:\/files\/|\/sites\/default\/|download|telecharg)[^"']*)["']/i); if (m) { try { pdf = new URL(m[1], base).href; } catch {} } }
  if (!pdf) { log.push(`decree: no signed text linked on the page (${h.title.slice(0, 40)})`); return null; }
  let pdfjs; try { pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"); } catch (e) { log.push("decree: PDF reader not available"); return null; }
  const r = await fetch(pdf, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) }); if (!r.ok) return null;
  const buf = new Uint8Array(await r.arrayBuffer()); if (buf.length > 12e6) return null;
  const doc = await pdfjs.getDocument({ data: buf, useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
  let t = ""; for (let i = 1; i <= Math.min(doc.numPages, 6); i++) { const c = await (await doc.getPage(i)).getTextContent(); t += c.items.map(x => x.str + (x.hasEOL ? "\n" : " ")).join("") + "\n"; }
  t = t.replace(/[ \t]+/g, " ");
  const arts = [...t.matchAll(/Article\s+(premier|1er|\d+)\s*(?:er)?\s*[:.\-–—]\s*([\s\S]+?)(?=\n?\s*Article\s+(?:premier|1er|\d+)\s*(?:er)?\s*[:.\-–—]|$)/gi)];
  const pts = [];
  for (const a of arts) { const n = /^(premier|1er)$/i.test(a[1]) ? "1" : a[1];
    let x = a[2].replace(/\s+/g, " ").trim(); if (/abrog|sera (enregistr|publi)|journal officiel|charg[ée]s?,? chacun en ce qui|ex[ée]cution du pr[ée]sent|entre en vigueur [àa] compter de la date de sa signature/i.test(x) && pts.length) continue;
    x = (x.match(/^[\s\S]{20,220}?[.;:](?=\s|$)/) || [x.slice(0, 200)])[0].replace(/[;:]$/, ".");
    pts.push(`Art. ${n}: ${x}`); if (pts.length >= 4) break; }
  if (!pts.length) { log.push(`decree: ${pdf.slice(-50)} has no readable articles (${t.length} chars${t.length < 200 ? ", probably a scanned image" : ""})`); return null; }
  log.push(`decree read: ${h.title.slice(0, 50)} (${pts.length} articles)`);
  return pts.join(" • ");
}
// the same story in Bing News: its description, when the titles match closely
async function bingDesc(h) {
  const mkt = h.lang === "fr" ? "fr-FR" : "en-US", want = new Set(words(h.title)); if (want.size < 3) return null;
  const xml = await fetchText(`https://www.bing.com/news/search?q=${encodeURIComponent(h.title.split(" ").slice(0, 12).join(" "))}&format=rss&mkt=${mkt}`, 6000);
  for (const m of [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8)) { const b = m[1], got = new Set(words(tag(b, "title")));
    const hit = [...got].filter(w => want.has(w)).length; if (hit < 3 || hit / Math.max(1, Math.min(want.size, got.size)) < 0.6) continue;
    const d = cleanDesc(tag(b, "description"), h.title); if (d && summaryFits(d, h.title)) return d.length > 260 ? d.slice(0, 257).replace(/\s+\S*$/, "") + "…" : d; }
  return null;
}
/* Summaries: a story with no description gets the article's own summary (its description tag, else its first real paragraph),
   kept only when it is about the headline. Cached per link, so each article is read once. */
async function addDescs(list) {
  const queue = [...list], end = Date.now() + 90e3; let n = 0, tried = 0;
  const firstPara = html => { for (const m of html.replace(/<(script|style|nav|header|footer|aside)[\s\S]*?<\/\1>/gi, " ").matchAll(/<p[^>]*>([\s\S]{60,900}?)<\/p>/gi)) {
    const t = decode(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(); if (t.length >= 80 && !/cookie|subscribe|abonn|newsletter|javascript|copyright|©|all rights/i.test(t)) return t; } return null; };
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length && Date.now() < end) { const h = queue.shift(); const c = GN[h.url] || {};
      if (c.desc !== undefined && (c.desc || (c.rv === 2 && Date.now() - (c.dat || 0) < 3 * 36e5))) { if (c.desc) { h.desc = c.desc; n++; } continue; }
      tried++;
      try { const art = /news\.google\.com\/rss\/articles\//.test(h.url || "") ? await gnDecode(h.url) : h.url; if (!art) continue;
        const html = await fetchText(art, 6000);
        const od = (html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description|twitter:description)["'][^>]*>/i) || [""])[0].match(/content=["']([^"']+)/i);
        let d = od && cleanDesc(od[1], h.title); if (!d) { const fp = firstPara(html); d = fp && cleanDesc(fp, h.title); }
        if (d && !summaryFits(d, h.title)) d = null;
        if (!d) { try { d = await decreeDesc(html, art, h); } catch (e) { log.push("decree: " + e.message.slice(0, 80)); } }
        if (!d) d = await bingDesc(h);
        if (d) { d = !d.includes(" • ") && d.length > 260 ? d.slice(0, 257).replace(/\s+\S*$/, "") + "…" : d.slice(0, 900); h.desc = d; n++; }
        GN[h.url] = { ...c, desc: d || "", dat: Date.now(), rv: 2, at: c.at || Date.now() };
      } catch (e) { try { const d = await bingDesc(h); if (d) { h.desc = d; n++; } GN[h.url] = { ...c, desc: d || "", dat: Date.now(), at: c.at || Date.now() }; } catch {} } } }));
  log.push(`summaries: ${n}/${list.length} (${tried} articles read)`);
}
async function addPhotos(list) {
  const queue = [...list]; let n = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) { const h = queue.shift(); try { const img = await photoFor(h); if (img) { h.img = img; n++; } if (h.url) GN[h.url] = { ...(GN[h.url] || {}), v: 2, img: img || null, at: img && GN[h.url] && GN[h.url].img === img ? GN[h.url].at : Date.now() }; } catch (e) {} }
  }));
  log.push(`photos: ${n}/${list.length} ${JSON.stringify(why)}`);
}

/* ---------- Read: article of the day ---------- */
async function reads() {
  const rc = cfg.reads; if (!rc) return null;
  const all = [], seen = new Set();
  const generic = /^(business|finance|economics|the world (ahead|this week)|briefing|leaders|letters|podcast|video|newsletter)\b|check out this job|\bjobs? at\b|we('| a)re hiring|apply now|job opening|offre d'emploi|\brecrute\b|webinar|sponsored|partner content/i;
  for (const s of rc.sources) {
    const hl = s.hl || "en", gl = s.gl || "US";
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(s.q + " when:" + rc.max_age_days + "d")}&hl=${hl}&gl=${gl}&ceid=${gl}:${hl}`;
    try {
      const xml = await get(url, "xml");
      [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, rc.per_source + 2).forEach(m => {
        let title = decode(tag(m[1], "title")); const src = tag(m[1], "source") || s.name;
        if (title.endsWith(" - " + src)) title = title.slice(0, -(src.length + 3));
        title = title.replace(/\s+[-|]\s+(Harvard Business Review|The Economist|Financial Times|FT|McKinsey.*|MIT Sloan.*|Knowledge at Wharton|CFO\.com|CFO Dive|BCG|Deloitte.*|IMF.*|Project Syndicate|The Africa Report.*|Jeune Afrique)$/i, "").trim();
        const key = title.toLowerCase().slice(0, 60);
        if (!title || !tag(m[1], "link") || title.split(/\s+/).length < 4 || generic.test(title) || cut(title) || seen.has(key)) return;
        seen.add(key);
        all.push({ title, source: s.name, lang: hl, paywall: !!s.paywall, url: tag(m[1], "link"), date: new Date(tag(m[1], "pubDate") || Date.now()).toISOString() });
      });
    } catch (e) { log.push(`read ${s.name}: ${e.message}`); }
  }
  if (!all.length) return null;
  const boost = new RegExp(rc.boost.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  const ageDays = a => (Date.now() - new Date(a.date)) / 864e5;
  const score = a => readScore(a, ageDays(a)) + (a.title.match(boost) || []).length * 0.5;   // v37: politics and appointments rank last
  const ranked = all.filter(a => !isDRC(a.title + " " + (a.desc || ""))).sort((a, b) => score(b) - score(a) || b.date.localeCompare(a.date));
  const pick = ranked[0], rest = ranked.slice(1).filter(a => readScore(a, ageDays(a)) > -2), more = [], per = {};
  for (const a of rest) { if (more.length >= (rc.more || 12)) break; if ((per[a.source] || 0) < 2) { more.push(a); per[a.source] = (per[a.source] || 0) + 1; } }
  return { pick, more };
}
async function aiRead(pick) {
  if (!pick || !aiProvider() || !pick.desc) return null;   // v37: "why read it" only from the article's own description
  const prompt = `A finance executive in Brazzaville, Republic of Congo, will read this article today: "${pick.title}" (${pick.source}). Its own description says: "${String(pick.desc).slice(0, 600)}". Using only the title and that description, write JSON {"en":{"why":"..."},"fr":{"title":"...","why":"..."}} where "why" is one or two sentences on what a CFO can take from it, without inventing facts, and fr.title is a French translation of the title.`;
  const t = await llm(prompt, 1200); if (!t) return null;
  return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
}

/* ---------- On this day (Wikipedia) ---------- */
const OTD_BOOST = /congo|brazzaville|kinshasa|lebanon|liban|beirut|beyrouth|africa|afrique|cameroon|cameroun|gabon|nigeria|senegal|sénégal|ivory coast|côte d'ivoire/i;
const OTD_GRIM = /\b(kill(s|ed|ing|ers?)?|murder(s|ed|ers?)?|massacres?|massacred|bomb(s|ed|ing|ings|ers?)?|terror(ist|ists|ism)?|attack(s|ed)?|shoot(s|ing|ings)?|shot down|shot dead|assassinat(ed|ion)|executions?|genocide|hostages?|raped?|suicide|tu[ée]s?|tu[ée]es|meurtres?|assassin[ée]?|assassinat|attentats?|massacr[ée]s?|fusill[ée]s?|bombard(ement|é|e)|g[ée]nocide|otages?|ex[ée]cut[ée]s?)(?![a-zà-ÿ])/i;
function pickEvents(list) {
  return list.filter(e => e.year && e.text && !OTD_GRIM.test(e.text))
    .map(e => ({ year: e.year, text: e.text, url: e.pages?.[0]?.content_urls?.desktop?.page || null, img: (e.pages || []).map(p => (p.originalimage && p.originalimage.width <= 1800 ? p.originalimage.source : p.thumbnail?.source)).find(Boolean) || null, score: OTD_BOOST.test(e.text) ? 1 : 0 }))
    .sort((a, b) => b.score - a.score || b.year - a.year).slice(0, 4)
    .sort((a, b) => b.year - a.year).map(({ score, ...e }) => e);
}
// Worldwide = today's selected events. Congo and Lebanon = the best moments within ±3 days
// (Wikipedia has too few for one date), preferring events over births/deaths and today over other days.
const OTD_CG = /congo|brazzaville|pointe-noire|sassou|lissouba|ngouabi|massamba|youlou|kolélas|kolelas/i;
const OTD_CG_STRONG = /brazzaville|pointe-noire|r[ée]publique du congo|republic of (the )?congo|congo-brazzaville|sassou|lissouba|ngouabi|massamba|youlou|kol[ée]las/i;
const OTD_CG_NOT = /d[ée]mocratique|democratic|kinshasa|za[iï]re|l[ée]opoldville|katanga|belgian congo|congo belge|\brdc\b|\bdrc\b|kabila|lumumba|mobutu|tshisekedi|kasa[iï]/i;
const OTD_LB = /\b(leban\w*|liban\w*|beirut|beyrouth|baalbek|byblos|hezbollah|fairuz|maronite)\b/i;
async function onThisDay() {
  const now = new Date(), days = [];
  for (let off = -3; off <= 3; off++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + off)); days.push([off, String(d.getUTCMonth() + 1).padStart(2, "0"), String(d.getUTCDate()).padStart(2, "0")]); }
  const raw = { en: [], fr: [] }, world = {};
  for (const lang of ["en", "fr"]) for (const [off, mm, dd] of days) {
    try {
      const j = await get(`https://${lang}.wikipedia.org/api/rest_v1/feed/onthisday/all/${mm}/${dd}`);
      if (off === 0) world[lang] = pickEvents((j.selected && j.selected.length ? j.selected : j.events) || []);
      const add = (arr, kind) => (arr || []).forEach(e => e.text && e.year && raw[lang].push({ year: e.year, text: e.text, kind, off, md: mm + "-" + dd, url: e.pages?.[0]?.content_urls?.desktop?.page || null }));
      add(j.selected, "event"); add(j.events, "event"); add(j.births, "born"); add(j.deaths, "died");
    } catch (e) { log.push(`on this day ${lang} ${mm}/${dd}: ${e.message}`); }
  }
  const pick = (lang, re, strong, not) => {
    const ok = x => re.test(x.text) && (re !== OTD_CG || isRepCongo(x.text)) && !OTD_GRIM.test(x.text) && !/kidnap|hijack|enl[èe]v/i.test(x.text) && !(not && not.test(x.text) && !(strong && strong.test(x.text))) && (x.kind === "event" || !strong || strong.test(x.text));
    let L = raw[lang].filter(ok); if (L.length < 2) L = L.concat(raw[lang === "en" ? "fr" : "en"].filter(ok));
    const sc = x => (x.kind === "event" ? 3 : 0) + (3 - Math.abs(x.off)) + (strong && strong.test(x.text) ? 3 : 0);
    const seen = new Set();
    return L.sort((a, b) => sc(b) - sc(a)).filter(x => { const k = x.md + x.year + x.kind; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 3).sort((a, b) => a.off - b.off || b.year - a.year).map(({ off, ...x }) => x);
  };
  const out = {};
  for (const lang of ["en", "fr"]) out[lang] = { world: world[lang] || [], congo: pick(lang, OTD_CG, OTD_CG_STRONG, OTD_CG_NOT).filter(x => isRepCongo(x.text)), lebanon: pick(lang, OTD_LB, null, null) };
  return out;
}

// Which country each worldwide event is about (flag + name in en/fr/ar), reused from the last run when the text is unchanged
const OTD_PLACES = [["Australia","Australie","أستراليا","🇦🇺",/australi/i],["United States","États-Unis","الولايات المتحدة","🇺🇸",/united states|\bU\.?S\.?\b|american|américain|états-unis|new york|washington|california|texas/i],["United Kingdom","Royaume-Uni","المملكة المتحدة","🇬🇧",/britain|british|\bUK\b|england|english|scotland|wales|london|royaume-uni|britannique|angleterre|londres/i],["France","France","فرنسا","🇫🇷",/fran(ce|ç)|french|paris/i],["Germany","Allemagne","ألمانيا","🇩🇪",/german|allemand|berlin/i],["Soviet Union","Union soviétique","الاتحاد السوفيتي","🇷🇺",/soviet|soviéti|USSR|URSS/i],["Russia","Russie","روسيا","🇷🇺",/russi|moscow|moscou/i],["China","Chine","الصين","🇨🇳",/china|chinese|chine|chinois|beijing|pékin/i],["Japan","Japon","اليابان","🇯🇵",/japan|japon/i],["India","Inde","الهند","🇮🇳",/india|\binde\b|indien/i],["Italy","Italie","إيطاليا","🇮🇹",/ital/i],["Spain","Espagne","إسبانيا","🇪🇸",/spain|spanish|espagn/i],["Canada","Canada","كندا","🇨🇦",/canad/i],["Brazil","Brésil","البرازيل","🇧🇷",/brazil|brésil/i],["Egypt","Égypte","مصر","🇪🇬",/egypt|égypt/i],["South Africa","Afrique du Sud","جنوب أفريقيا","🇿🇦",/south africa|afrique du sud/i],["Nigeria","Nigeria","نيجيريا","🇳🇬",/nigeria/i],["Cameroon","Cameroun","الكاميرون","🇨🇲",/cameroo?n|cameroun/i],["Gabon","Gabon","الغابون","🇬🇦",/gabon/i],["Lebanon","Liban","لبنان","🇱🇧",/leban|liban|beirut|beyrouth/i],["Congo","Congo","الكونغو","🇨🇬",/brazzaville|congo/i],["Israel","Israël","إسرائيل","🇮🇱",/israel|israël/i],["Iran","Iran","إيران","🇮🇷",/\biran/i],["Turkey","Turquie","تركيا","🇹🇷",/turk|ottoman|ottoman/i],["Mexico","Mexique","المكسيك","🇲🇽",/mexic|mexique/i],["Poland","Pologne","بولندا","🇵🇱",/poland|polish|pologne|polonais/i],["Netherlands","Pays-Bas","هولندا","🇳🇱",/netherlands|dutch|pays-bas|néerlandais/i],["Belgium","Belgique","بلجيكا","🇧🇪",/belgi/i],["Sweden","Suède","السويد","🇸🇪",/swed|suède|suédois/i],["Norway","Norvège","النرويج","🇳🇴",/norw|norvè/i],["Finland","Finlande","فنلندا","🇫🇮",/finland|finlande/i],["Ireland","Irlande","أيرلندا","🇮🇪",/ireland|irish|irlande/i],["Greece","Grèce","اليونان","🇬🇷",/greece|greek|grèce|grec/i],["Korea","Corée","كوريا","🇰🇷",/korea|corée/i]];
async function tagOtdCountries(otd) {
  const cache = new Map();
  for (const l of ["en", "fr"]) for (const e of ((prevBrief.on_this_day || {})[l] || {}).world || []) if (e.place) cache.set(e.text, e.place);
  const todo = [];
  for (const l of ["en", "fr"]) for (const e of (otd[l] && otd[l].world) || []) { if (cache.has(e.text)) e.place = cache.get(e.text); else todo.push(e); }
  if (todo.length) {
    try {
      const t = await llm(`For each historical event below, name the ONE country it mainly happened in or is about, using today's country name (use "Soviet Union", "Ottoman Empire" etc. only if no modern country fits; "International" for global events or space). Return ONLY a JSON array, same order: [{"en":"English name","fr":"French name","ar":"Arabic name","flag":"emoji flag, or 🌐 for International"}]\n\n` + todo.map((e, i) => `${i + 1}. ${e.year}: ${e.text}`).join("\n"), 800);
      const a = JSON.parse((t || "").match(/\[[\s\S]*\]/)[0]);
      todo.forEach((e, i) => { const x = a[i]; if (x && x.en && x.flag) e.place = { en: String(x.en), fr: String(x.fr || x.en), ar: String(x.ar || x.en), flag: String(x.flag) }; });
    } catch (err) { log.push("otd countries: " + err.message); }
    for (const e of todo) if (!e.place) { const m = OTD_PLACES.find(c => c[4].test(e.text)); if (m) e.place = { en: m[0], fr: m[1], ar: m[2], flag: m[3] }; }
  }
  return otd;
}

/* ---------- Main ---------- */
const markets = [];
for (const m of cfg.markets) {
  try { const q = await price(m); if (m.optional) q.optional = true; if (m.default_on) q.default_on = true; markets.push(q); } catch (e) {
    log.push("price " + m.id + ": " + e.message);
    // A source that fails now and then (Trading Economics often does) must not make the row vanish:
    // keep the last good value for up to 10 days, marked with its own date
    try {
      const pb = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
      const last = (pb.markets || []).find(x => x.id === m.id);
      if (last && last.date && (Date.now() - new Date(last.date)) / 864e5 <= (/week/i.test(String(last.unit || "") + String(last.period || "")) ? 24 : 10)) {   // weekly prices keep their last value up to 24 days
 markets.push({ ...last, carried: true }); log.push("price " + m.id + ": kept last value from " + last.date); }
    } catch {}
  }
}
// PET maker's margin in China: bottle-grade futures minus the raw-material cost of one tonne
// (0.859 t PTA + 0.335 t MEG per tonne of PET, the industry formula used by CCFGroup). A thin margin means producers
// cut output, which supports prices; a fat margin invites more supply.
{
  const pr = markets.find(m => m.id === "pet_cn" && !m.carried), ta = markets.find(m => m.id === "pta_cn" && !m.carried), eg = markets.find(m => m.id === "meg_cn" && !m.carried);
  if (pr && ta && eg && pr.local && ta.local && eg.local) {
    const cost = ta.local.value * 0.859 + eg.local.value * 0.335, mg = pr.local.value - cost;
    const pc = ta.local.prev && eg.local.prev && pr.local.prev ? pr.local.prev - (ta.local.prev * 0.859 + eg.local.prev * 0.335) : null;
    const k = pr.value / pr.local.value;        // RMB -> USD ex-VAT, the same conversion as the PET futures row
    markets.push({ id: "pet_margin", group: "pack", name: "PET maker margin, China (futures − feedstock cost)", unit: "USD/t", dp: 0, cost: 0, value: mg * k, prev: pc != null ? pc * k : null,
      change_pct: null, date: pr.date, series: [], local: { value: mg, unit: "RMB/t", cost_rmb: Math.round(cost) }, computed: true,
      note: `Bottle-grade PET futures ${Math.round(pr.local.value)} RMB/t minus feedstock cost ${Math.round(cost)} RMB/t (0.859 × PTA ${Math.round(ta.local.value)} + 0.335 × MEG ${Math.round(eg.local.value)}). Below ~300 RMB/t producers usually cut runs, which supports prices.`,
      source: "Calculated from Zhengzhou and Dalian futures (CCFGroup cost formula)", url: "https://www.ccfgroup.com/" });
  }
}
const eurusd = markets.find(m => m.id === "eurusd");
if (!eurusd) { console.error("EUR/USD unavailable; keeping previous brief.", log); process.exit(1); }
const fx = { eurusd: eurusd.value, usdxaf: cfg.eur_xaf_peg / eurusd.value, usdxaf_prev: cfg.eur_xaf_peg / eurusd.prev, date: eurusd.date };
markets.unshift({ id: "usdxaf", group: "fx", name: "USD/XAF", unit: "XAF per USD", dp: 1, cost: 1, value: fx.usdxaf, prev: fx.usdxaf_prev,
  date: fx.date, change_pct: (fx.usdxaf / fx.usdxaf_prev - 1) * 100,
  series: eurusd.series.map(([d, v]) => [d, cfg.eur_xaf_peg / v]),
  long: (eurusd.long || []).map(([d, v]) => [d, +(cfg.eur_xaf_peg / v).toFixed(3)]),   // a full year, like EUR/USD: 1M, 3M, 6M and 1Y charts
  source: "655.957 ÷ EUR/USD", url: eurusd.url });
{ const xa = markets.find(m => m.id === "usdxaf"); if (xa && xa.long && xa.long.length > 30) xa.hist = histStats(xa.long); }


// Small feed for the Android Home screen widget (the full brief is too large for it)
const WIDGET_IDS = ["usdxaf", "eurusd", "brent", "gold", "sunoil", "palmoil", "soyoil", "pet_cn"];
const SHORT = { usdxaf: "USD/XAF", eurusd: "EUR/USD", brent: "Brent", gold: "Gold", sunoil: "Sunflower", palmoil: "Palm oil", soyoil: "Soy oil", pet_cn: "PET China" };
async function writeWidgetFeed(B) {
  try {
    const mk = WIDGET_IDS.map(id => (B.markets || []).find(m => m.id === id)).filter(m => m && isFinite(m.value)).map(m => ({
      id: m.id, name: SHORT[m.id] || m.name, unit: m.unit, dp: m.dp ?? (m.value < 10 ? 4 : m.value < 1000 ? 2 : 0),
      value: +(+m.value).toPrecision(7), chg: isFinite(m.change_pct) ? +(+m.change_pct).toFixed(2) : null,
      spark: (m.long || m.series || []).slice(-15).map(p => +(+p[1]).toPrecision(6)) }));
    const eu = mk.find(m => m.id === "eurusd"), xa = mk.find(m => m.id === "usdxaf");   // XAF is fixed to the euro: USD/XAF = 655.957 / EUR/USD
    if (eu && xa && xa.spark.length < eu.spark.length) xa.spark = eu.spark.map(v => +(655.957 / v).toPrecision(6));
    const st = ((B.summary && B.summary.en) || []).slice(0, 9).map(x => ({ title: String(x.short || x.title || "").slice(0, 140), full: String(x.title || x.short || "").slice(0, 200), owner: x.owner || "", date: x.date || "", cat: x.cat || "", source: x.source || "", url: /^https:\/\//.test(x.url || "") ? x.url : "" }));
    await fs.writeFile(path.join(ROOT, "data", "widget.json"), JSON.stringify({ at: B.prices_at || B.generated_at || new Date().toISOString(), edition: B.edition || "", markets: mk, stories: st }));
  } catch (e) { console.log("widget feed: " + e.message); }
}
let prevBrief = {};
try { prevBrief = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8")); } catch {}
// Quick price refresh (every 15 minutes): new prices into the current brief, everything else untouched
if (process.env.BD_PRICES_ONLY) {
  const B0 = prevBrief; if (!B0.markets) { console.log("prices-only: no brief yet"); process.exit(0); }
  const old = Object.fromEntries((B0.markets || []).map(m => [m.id, m]));
  B0.markets = markets.map(m => { const o = old[m.id] || {}; const nn = x => Object.fromEntries(Object.entries(x || {}).filter(([, v]) => v != null));
    return { ...o, ...m, drivers: o.drivers, hist: { ...nn(o.hist), ...nn(m.hist) }, long: (o.long && (!m.long || o.long.length > m.long.length)) ? o.long : (m.long || o.long), why: o.why }; });   // keep the hourly run's filled history (1W, 3M, volatility) when the quick source has less
  B0.prices_at = new Date().toISOString();
  await fs.writeFile(path.join(ROOT, "data", "brief.json"), JSON.stringify(B0, null, 1));
  await writeWidgetFeed(B0);
  console.log(`prices-only: ${markets.length} prices refreshed`); process.exit(0);
}
let headlines = [];
const health = { sections: {}, markets_ok: 0, markets_total: 0 };
for (const n of cfg.news) {
  let got = await news(n);
  const fresh = got.length;
  // Never leave a section empty: if a source failed, keep the last good stories for that section
  if (got.length < 3) {
    const old = (prevBrief.news || []).filter(h => h.cat === n.cat && !got.some(g => g.title === h.title) && sectionOk(n.cat, h.title) && (Date.now() - new Date(h.date)) / 36e5 <= 48);
    if (old.length) { got = [...got, ...old].slice(0, cfg.news_per_category || 8); log.push(`reused ${old.length} earlier ${n.cat} stories`); }
  }
  // A section is "fresh" when its feed answered and its newest story is under 36 hours old
  const newest = got.reduce((m, h) => h.date > m ? h.date : m, "");
  health.sections[n.cat] = { fresh, total: got.length, ok: fresh >= 3 && newest && (Date.now() - new Date(newest)) / 36e5 < 36 };
  headlines.push(...got);
  if (!MOCK) await new Promise(res => setTimeout(res, 800));   // space out Google News requests
}
headlines = dedupeTitles(headlines);   // an official notice may also appear in Congo & CEMAC
{ const M = cfg.mute || {}, ms = (M.sources || []).map(x => x.toLowerCase()), mw = (M.words || []).map(x => x.toLowerCase()), n0 = headlines.length;
  headlines = headlines.filter(h => { const src = String(h.source || "").toLowerCase(), t = String(h.title || "").toLowerCase();
    return !ms.some(m => src.includes(m)) && !mw.some(w => t.includes(w)); });
  if (n0 > headlines.length) log.push(`mute: ${n0 - headlines.length} stories left out (config.json mute)`); }
function seenKey(h) { return String((h && h.title) || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80); }
// No story from a previous day comes back: each story's first appearance is logged in data/seen.json (by link, title and
// near-identical wording). Only stories first seen today (Brazzaville) stay; before 09:00 those first seen after 21:00 yesterday too.
let SEEN = []; try { SEEN = JSON.parse(await fs.readFile(path.join(ROOT, "data/seen.json"), "utf8")); } catch {}
if (!SEEN.length) { try { SEEN = (prevBrief.news || []).map(h => ({ k: seenKey(h), u: h.url || "", t: h.title, at: new Date(Math.min(Date.now(), +new Date(h.date) || Date.now())).toISOString() })); } catch {} }
{
  const nowL = new Date(Date.now() + 36e5), mid = Date.UTC(nowL.getUTCFullYear(), nowL.getUTCMonth(), nowL.getUTCDate()) - 36e5;
  const cutoff = Math.min(nowL.getUTCHours() < 9 ? mid - 3 * 36e5 : mid, Date.now() - 12 * 36e5);   // never fewer than the last 12 hours, so the news is not empty overnight
  const toks = t => new Set(String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 3));
  // Lebanon has few stories, often none overnight: there its stories stay for 24 hours from when they were first seen
  // major stories (economy, money, rules, energy, security, official notices) may stay up to 48 hours from when they were first seen
  const IMP = new Set(headlines.filter(h => h.official || TOP_WORTHY.test(`${h.title} ${(h.t && h.t.en) || ""}`)).map(seenKey));
  const LB = new Set([...headlines.filter(h => h.cat === "lebanon").map(seenKey), ...IMP]), SLOW = new Set(headlines.filter(h => ["accounting", "ideas", "diaspora", "congo", "official", "industry"].includes(h.cat)).map(seenKey));   /* slow sections keep unread stories 3 days; the app hides what he has read */   // slow sections: Accounting and Ideas keep their stories 3 days
  const old = SEEN.filter(x => +new Date(x.at) < (SLOW.has(x.k) ? Date.now() - 3 * 864e5 : LB.has(x.k) ? Date.now() - 2 * 864e5 : cutoff)), oldK = new Set(old.map(x => x.k)), oldU = new Set(old.map(x => x.u).filter(Boolean)), oldT = old.map(x => toks(x.t));
  const known = new Set(SEEN.map(x => x.k)), nowIso = new Date().toISOString();
  const before = headlines.length;
  headlines = headlines.filter(h => {
    const k = seenKey(h);
    if (!known.has(k)) { SEEN.push({ k, u: h.url || "", t: h.title, at: nowIso }); known.add(k); }
    if (oldK.has(k) || (h.url && oldU.has(h.url))) return false;
    const T = toks(h.title);
    return !(T.size >= 4 && oldT.some(o => { let c = 0; for (const w of T) if (o.has(w)) c++; return c / Math.min(T.size, o.size) >= 0.75; }));
  });
  SEEN = SEEN.filter(x => Date.now() - new Date(x.at) < 8 * 864e5);
  log.push(`seen: ${before - headlines.length} stories from earlier days left out; Congo left: ${headlines.filter(h => h.cat === "congo").length}`);
  // a major story of the last 48 hours stays in its section even if this hour's searches did not bring it back (the app hides it once read)
  { const have = new Set(headlines.map(seenKey)), firstSeen = new Map(SEEN.map(x => [x.k, +new Date(x.at)])), back = [];
    for (const h of prevBrief.news || []) { const k = seenKey(h), at = firstSeen.get(k) || +new Date(h.date);
      if (have.has(k) || !cfg.news.some(n => n.cat === h.cat) || Date.now() - at > 2 * 864e5) continue;
      if (!(h.official || TOP_WORTHY.test(`${h.title} ${(h.t && h.t.en) || ""}`))) continue;
      back.push(h); have.add(k); }
    if (back.length) { headlines.push(...back); log.push(`kept ${back.length} major stories of the last 48 h`); } }
  // after 24 hours a major story only keeps its place if nothing newer fills the section: stories first seen over 24 h ago go last, so the cut below drops them first
  { const firstSeen = new Map(SEEN.map(x => [x.k, +new Date(x.at)])), age = h => Date.now() - (firstSeen.get(seenKey(h)) || +new Date(h.date));
    headlines = headlines.map((h, i) => ({ h, i, late: !h.official && age(h) > 864e5 ? 1 : 0 })).sort((a, b) => a.late - b.late || a.i - b.i).map(o => o.h); }
  // now cut each section to size: up to 3 official notices, in Congo up to 5 Dépêches stories, then the others
  const cnt = {};
  headlines = headlines.filter(h => { const c = cnt[h.cat] ||= { o: 0, a: 0, n: 0 };
    if (h.official && c.o < 3) return ++c.o;
    if (h.cat === "congo" && isAdiac(h)) return c.a < 5 && ++c.a;
    return c.n < cfg.news_per_category && ++c.n; });
  log.push(`congo final: ${cnt.congo ? `${cnt.congo.o} official + ${cnt.congo.a} Dépêches + ${cnt.congo.n} others` : "none"}`);
}
GN = prevBrief.gn_cache || {}; photoDeadline = Date.now() + 150e3;
if (!MOCK) await addPhotos(headlines.filter(h => !h.img));
if (!MOCK) await addDescs(headlines.filter(h => !h.desc));

/* ---------- Both languages: every headline and summary in English and French ---------- */
let gBlocked = false, mmLeft = 30;
async function gTranslate(chunk, sl, tl) {
  const q = encodeURIComponent(chunk.join("\n"));
  const urls = [
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${q}`,
    `https://translate.google.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${q}`,
    `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&q=${q}`
  ];
  for (const [k, u] of urls.entries()) {
    for (let a = 0; a < 2; a++) {
      try {
        const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15" }, signal: AbortSignal.timeout(10000) });
        if (r.status === 429) { await new Promise(res => setTimeout(res, 2500 * (a + 1))); continue; }
        if (!r.ok) break;
        const j = await r.json();
        const txt = k < 2 ? j[0].map(x => x[0]).join("") : (Array.isArray(j[0]) ? j[0][0] : j[0]);
        const lines = String(txt).split("\n");
        if (lines.length === chunk.length) return lines.map(l => l.trim());
        break;
      } catch { break; }
    }
  }
  return null;
}
async function mmTranslate(text, sl, tl) {        // MyMemory fallback, one short text at a time
  if (mmLeft-- <= 0 || text.length > 480) return null;
  try {
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${sl}|${tl}`, { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    const t = j && j.responseStatus == 200 && j.responseData && j.responseData.translatedText;
    return t && !/MYMEMORY WARNING|QUERY LENGTH/i.test(t) ? decode(t) : null;
  } catch { return null; }
}
async function translateBatch(texts, sl, tl) {
  const out = new Array(texts.length).fill(null);
  let i = 0;
  while (i < texts.length) {
    const start = i, chunk = []; let len = 0;
    while (i < texts.length && (len + texts[i].length < 1500 || !chunk.length)) { chunk.push(texts[i]); len += texts[i].length + 1; i++; }
    const got = gBlocked ? null : await gTranslate(chunk, sl, tl);
    if (got) got.forEach((l, k) => out[start + k] = l);
    else {
      if (!gBlocked) log.push("translate: Google unavailable, using MyMemory");
      gBlocked = true;
      for (let k = 0; k < chunk.length; k++) if (chunk[k].length > 3) out[start + k] = await mmTranslate(chunk[k], sl, tl);
    }
    if (!MOCK) await new Promise(res => setTimeout(res, 400));
  }
  return out;
}
const isFrench = s => /[àâçéèêëîïôûùüœ]|\b(le|la|les|des|du|une|et|pour|dans|sur|avec|aux|au|est|sont)\b/i.test(s);
async function bilingual(list) {
  if (MOCK) return;
  // Reuse translations from the previous run: most headlines stay the same from one hour to the next
  const prevT = new Map((prevBrief.news || []).filter(h => h.t).map(h => [h.title, h]));
  let n = 0, reused = 0;
  for (const h of list) { const p = prevT.get(h.title); if (p && p.t && p.t.ar && Object.values(p.t).some(v => v !== h.title)) { h.t = p.t; if (p.d) h.d = p.d; reused++; } }
  // Translate the stories people actually see first (top 6 of each section), then the rest
  const order = cfg.news.flatMap(c => list.filter(h => h.cat === c.cat)).sort((a, b) => (list.filter(x => x.cat === a.cat).indexOf(a) < 6 ? 0 : 1) - (list.filter(x => x.cat === b.cat).indexOf(b) < 6 ? 0 : 1));
  for (const [sl, tl] of [["en", "fr"], ["fr", "en"]]) {
    const items = order.filter(h => !h.t && (isFrench(h.title) ? "fr" : "en") === sl);
    const texts = items.flatMap(h => [h.title, h.desc || ""]).map(x => x || ".");
    const tr = await translateBatch(texts, sl, tl);
    items.forEach((h, k) => {
      const tt = tr[2 * k], td = h.desc ? tr[2 * k + 1] : null;
      h.t = { [sl]: h.title, [tl]: tt && tt.length > 3 ? cleanTitle(tt) : h.title };
      if (h.desc) h.d = { [sl]: h.desc, [tl]: td && td.length > 10 ? td : h.desc };
      if (tt) n++;
    });
  }
  // Arabic, from the English version
  const needAr = list.filter(h => h.t && !h.t.ar);
  if (needAr.length) {
    const tr = await translateBatch(needAr.flatMap(h => [h.t.en || h.title, (h.d && h.d.en) || h.desc || "."]), "en", "ar");
    needAr.forEach((h, k) => { const tt = tr[2 * k], td = tr[2 * k + 1]; h.t.ar = tt && tt.length > 3 ? tt : (h.t.en || h.title); if (h.d || h.desc) { h.d = h.d || { en: h.desc }; h.d.ar = td && td.length > 10 ? td : (h.d.en || h.desc); } });
  }
  log.push(`translated ${n} new, reused ${reused}, of ${list.length}`);
}
await bilingual(headlines);

/* ---------- One story per event, filed under the right region ---------- */
const CEMAC_RE = /\b(congo|congolais\w*|congo-brazzaville|brazzaville|pointe-noire|république du congo|republic of (the )?congo|sassou|cemac|cémac|beac|bdeac|cosumaf|bvmac|cameroun|cameroon|gabon|gabonais\w*|tchad|chad|centrafri\w*|central african republic|guinée équatoriale|equatorial guinea|douala|yaoundé|libreville|n'djamena|malabo|bangui)\b/i;
const OTHER_AFR_RE = /\b(uemoa|waemu|bceao|brvm|ecowas|cedeao|sénégal\w*|senegal\w*|côte d['’]ivoire|ivory coast|ivoirien\w*|mali|burkina( faso)?|niger|bénin|benin|togo|guinée|guinea|nigeria\w*|ghana\w*|kenya\w*|rdc|drc|kinshasa|abidjan|dakar|lagos|accra|nairobi|maroc|morocco|egypt\w*|égypte|afrique du sud|south africa|ethiopia|éthiopie)\b/i;
const txtOf = h => [h.title, h.t && h.t.en, h.t && h.t.fr].filter(Boolean).join(" ");
let moved = 0;
/* a Congolese outlet writing about Congo rarely names the country in every headline: its stories stay in Congo unless they name another country */
const CG_OUTLET = /Ministère des Finances|Impôts|Dépêches|adiac|echos du congo|lesechos-congobrazza|vox\.cg|\bvox\b|semaine africaine|brazzanews|tribune eco|congo-?site|gouvernement\.cg|acp congo|t[ée]l[ée] congo|sonapresse/i;
for (const h of headlines) {
  const tx = txtOf(h), drc = /\b(rdc|drc|kinshasa|démocratique|democratic)\b/i.test(tx) && !/brazzaville|cemac|cémac|beac/i.test(tx);
  const cem = CEMAC_RE.test(tx) && !drc, oth = OTHER_AFR_RE.test(tx) || drc;
  if (h.cat === "congo" && !cem && !((h.official || h.adiac || CG_OUTLET.test(h.source + " " + (h.url || ""))) && !oth)) { h.cat = "africa"; moved++; }   // official Congolese sources stay in Congo   // not about Congo or CEMAC: file under Africa
  else if (h.cat === "africa" && cem && !oth) { h.cat = "congo"; moved++; }
}
const toks = h => { const w = words((h.t && h.t.en) || h.title); return { set: new Set(w), nums: new Set(w.filter(x => /\d/.test(x))) }; };
const kept = [], tk = [];
let dups = 0;
for (const h of [...headlines].sort((a, b) => (b.score || 0) - (a.score || 0) || b.date.localeCompare(a.date))) {
  const a = toks(h);
  const dupOf = tk.findIndex((b, i) => {
    if (dedupeGroup(kept[i]) !== dedupeGroup(h)) return false;   // the Official section keeps its own copy
    const common = [...a.set].filter(x => b.set.has(x)).length, small = Math.min(a.set.size, b.set.size);
    const sharedNum = [...a.nums].some(x => b.nums.has(x) && x.length > 1);
    return small >= 3 && (common / small >= 0.6 || (sharedNum && common >= 3));
  });
  if (dupOf >= 0) { dups++; const k0 = kept[dupOf]; k0.also = [...new Set([...(k0.also || []), h.source].filter(x => x && x !== k0.source))].slice(0, 6); continue; }   // the same story from another outlet counts as confirmation
  kept.push(h); tk.push(a);
}
// Verification: a story is "verified" when an official body or tier-1 outlet reports it, or two different outlets do
for (const h of kept) { const v = srcVerdict([h.source, ...(h.also || [])]); h.verify = { level: h.official && /Ministère|BEAC|COBAC|Impôts/i.test(h.source) ? "official" : v.level, by: v.by };
  h.score = Math.max(0, Math.min(5, (h.score || 0) + (v.ok || h.verify.level === "official" ? 0.6 : tierOf(h.source) === 3 ? -0.8 : 0))); }
headlines = headlines.filter(h => kept.includes(h) && !isDRC(txtOf(h) + " " + ((h.d && h.d.en) || h.desc || "")));   // no DRC news anywhere
log.push(`dedupe: ${dups} duplicates removed, ${moved} re-filed by region`);

/* ---------- Markets: one line on why each price moved, from today's headlines ---------- */
const MK_KEYS = {
  usdxaf: /\b(dollar|greenback|euro|fed|federal reserve|ecb|bce|treasur(y|ies)|yields?|rendements?|forex|currenc(y|ies)|devises?|taux de change|rate cuts?|rate hikes?|baisse des taux|hausse des taux)\b/i,
  eurusd: /\b(dollar|greenback|euro|fed|federal reserve|ecb|bce|treasur(y|ies)|yields?|forex|currenc(y|ies)|devises?|rate cuts?|rate hikes?)\b/i,
  brent: /\b(oil|crude|brent|wti|opec\+?|opep|barrels?|barils?|pétrole|petrol|brut)\b/i,
  wti: /\b(oil|crude|brent|wti|opec\+?|opep|barrels?|barils?|pétrole|brut|shale)\b/i,
  gold: /\b(gold|bullion|precious metals?|safe[- ]haven|l'or|cours de l'or|métaux précieux|valeur refuge)\b/i,
  silver: /\b(silver|precious metals?|argent métal|métaux précieux|gold)\b/i,
  sugar: /\b(sugar|sucre)\b/i
};
for (const m of markets) {
  const re = MK_KEYS[m.id]; if (!re || typeof m.change_pct !== "number") continue;
  if (Math.abs(m.change_pct) < 0.2) { m.why = { en: "Little change since the previous close.", fr: "Peu de variation depuis la clôture précédente.", ar: "تغيّر طفيف منذ الإغلاق السابق." }; continue; }
  const tEn = h => (h.t && h.t.en) || h.title;
  const cand = headlines.filter(h => assetHeadlineOk(m.id, tEn(h), h.cat) && (Date.now() - new Date(h.date)) / 36e5 < 48)
    .map(h => ({ h, s: (h.score || 0) + (h.cat === "markets" ? 1 : 0) - Math.max(0, (Date.now() - new Date(h.date)) / 36e5 - 24) / 12 }))
    .sort((a, b) => b.s - a.s);
  const best = cand[0] && cand[0].h;
  if (best) { m.why = { en: tEn(best), fr: (best.t && best.t.fr) || best.title, ar: (best.t && best.t.ar) || tEn(best), source: best.source, url: best.url, date: best.date, related: true }; continue; }
  // No headline: explain the move by what moved with it
  const PEERS = { gold: ["silver", "eurusd"], silver: ["gold"], brent: ["wti"], wti: ["brent"], sugar: ["brent"], eurusd: ["gold"], usdxaf: ["eurusd"] };
  const pc = x => (x > 0 ? "+" : "−") + Math.abs(x).toFixed(1) + "%";
  const peers = (PEERS[m.id] || []).map(id => markets.find(x => x.id === id)).filter(x => x && typeof x.change_pct === "number");
  const up = m.change_pct > 0, same = peers.filter(p => Math.sign(p.change_pct) === Math.sign(m.change_pct) && Math.abs(p.change_pct) >= 0.2);
  const frName = { Gold: "l'or", Silver: "l'argent", Brent: "le Brent", "Crude Oil WTI": "le WTI", "EUR/USD": "l'EUR/USD", Sugar: "le sucre" };
  m.why = same.length
    ? { en: `${up ? "Up" : "Down"} ${pc(m.change_pct).slice(1)}, moving with ${same.map(p => p.name + " (" + pc(p.change_pct) + ")").join(" and ")}: a broad ${up ? "rally" : "sell-off"} rather than one-off news.`,
        fr: `${up ? "En hausse" : "En baisse"} de ${pc(m.change_pct).slice(1).replace(".", ",")}, comme ${same.map(p => (frName[p.name] || p.name) + " (" + pc(p.change_pct).replace(".", ",") + ")").join(" et ")} : un mouvement d'ensemble plutôt qu'une nouvelle isolée.` }
    : { en: `${up ? "Up" : "Down"} ${pc(m.change_pct).slice(1)} with no single headline behind it yet.`, fr: `${up ? "En hausse" : "En baisse"} de ${pc(m.change_pct).slice(1).replace(".", ",")}, sans actualité précise pour l'instant.` };
  if (!m.why.ar) m.why.ar = same.length ? `${up ? "ارتفاع" : "انخفاض"} ${pc(m.change_pct).slice(1)} بالتوازي مع ${same.map(p => p.name + " (" + pc(p.change_pct) + ")").join(" و")}: حركة عامة وليست خبرًا منفردًا.` : `${up ? "ارتفاع" : "انخفاض"} ${pc(m.change_pct).slice(1)} دون خبر محدد حتى الآن.`;
}

const otd = await tagOtdCountries(await onThisDay());
if (otd && otd.en && !MOCK) {
  const groups = Object.keys(otd.en), flat = groups.flatMap(g => otd.en[g] || []);
  const tr = flat.length ? await translateBatch(flat.map(x => x.text || "."), "en", "ar") : [];
  let k = 0; otd.ar = {};
  for (const g of groups) otd.ar[g] = (otd.en[g] || []).map(x => ({ ...x, text: tr[k++] || x.text }));
}
// The briefing (Play video + article of the day) is rebuilt every 8 hours; news and markets every run.
let old = {};
try { old = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8")); } catch {}
const BRIEF_EVERY_H = 8, forced = ["workflow_dispatch", "push"].includes((process.env.BD_EVENT || process.env.GITHUB_EVENT_NAME));   // push = a touch of .github/run-now
// Two editions a day. Morning: built from 04:30 UTC (05:30 Brazzaville) so it is ready before 07:00; evening: from 17:00 UTC (18:00)
const slotStart = (() => { const d = new Date(), m = d.getUTCHours() * 60 + d.getUTCMinutes(), s = new Date(d); s.setUTCSeconds(0, 0);
  if (m >= 17 * 60) s.setUTCHours(17, 0); else if (m >= 3 * 60) s.setUTCHours(3, 0); else { s.setUTCDate(s.getUTCDate() - 1); s.setUTCHours(17, 0); } return s; })();
const edition = slotStart.getUTCHours() === 3 ? "morning" : "evening";
const briefAge = old.summary_at ? (Date.now() - new Date(old.summary_at)) / 36e5 : 99;
const keepBrief = !forced && old.summary_at && new Date(old.summary_at) >= slotStart && (old.summary?.en || []).length >= 5;
if (keepBrief) log.push(`edition kept (${briefAge.toFixed(1)} h old)`);
const read = keepBrief && old.read ? old.read : await reads();
if (read && !keepBrief && !MOCK) await addPhotos([read.pick, ...read.more]);   // also fetches each article's own description
if (read && !keepBrief) { try { const w = await aiRead(read.pick); if (w) read.pick.ai = w; } catch (e) { log.push("ai read: " + e.message); } }
if (read && !keepBrief && !MOCK) {                     // reading list in both languages
  const all = [read.pick, ...read.more];
  for (const [sl, tl] of [["en", "fr"], ["fr", "en"]]) {
    const items = all.filter(a => (isFrench(a.title) ? "fr" : "en") === sl);
    const tr = await translateBatch(items.map(a => a.title), sl, tl);
    items.forEach((a, k) => { a.t = { [sl]: a.title, [tl]: tr[k] && tr[k].length > 3 ? cleanTitle(tr[k]) : a.title }; });
  }
  const trA = await translateBatch(all.map(a => (a.t && a.t.en) || a.title), "en", "ar");
  all.forEach((a, k) => { a.t = a.t || {}; a.t.ar = trA[k] || a.t.en || a.title; });
}
if (read && !keepBrief) {                      // keep the last week of "article of the day" picks
  try {
    const prev = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8")).read || {};
    const k = a => a.title.toLowerCase().slice(0, 60);
    read.history = [prev.pick, ...(prev.history || [])].filter(a => a && a.title && k(a) !== k(read.pick))
      .filter((a, i, l) => l.findIndex(b => k(b) === k(a)) === i).slice(0, 7).map(({ ai, ...a }) => a);
  } catch { read.history = []; }
}

const ED_KEY = slotStart.toISOString().slice(0, 13);   // one key per edition (morning / evening slot)
let SHOWN = []; try { SHOWN = JSON.parse(await fs.readFile(path.join(ROOT, "data/shown.json"), "utf8")).filter(x => Date.now() - new Date(x.at) < 4 * 864e5); } catch {}
let summary = null, summaryMode = "rules", summaryAt = new Date().toISOString();
let takeaway = null;
if (keepBrief) { summary = old.summary; summaryMode = old.summary_mode || "ai"; summaryAt = old.summary_at; takeaway = old.takeaway || null; }
else {
  // Morning and evening never repeat each other: drop the previous edition's stories from this one's pool
  // ...and nothing shown in any edition of the last 4 days comes back (log kept in data/shown.json)
  const prevEd = [...(old.edition && old.edition !== edition && old.summary_at && Date.now() - new Date(old.summary_at) < 20 * 36e5 ? (old.summary?.en || []) : []),
    ...SHOWN.filter(x => x.ed !== ED_KEY)];
  const words = (t) => new Set(String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(w => w.length > 3 && !/^(congo|fcfa|cemac|billion|million|after|with|from|that|this|says|will|over|amid|into)$/.test(w)));
  const dupOf = (h) => prevEd.some(p => { if (p.url && p.url === h.url) return true; const A = words(p.title), B = words((h.t && h.t.en) || h.title); let c = 0; for (const w of A) if (B.has(w)) c++; return c >= 3 && c / Math.min(A.size, B.size) >= 0.5; });
  const fresh = prevEd.length ? headlines.filter(h => !dupOf(h)) : headlines;
  if (prevEd.length) log.push(`edition: ${headlines.length - fresh.length} stories already in the ${old.edition} edition left out`);
  try { summary = await aiSummary(markets, fx, fresh); if (summary) summaryMode = "ai"; } catch (e) { log.push("ai: " + e.message); }
  if (summary && summary.takeaway) takeaway = summary.takeaway;
  if (summary) delete summary.takeaway;
  if (!summary) summary = rulesSummary(markets, fx, fresh);
  // Congo & CEMAC lead the edition: if the selection has fewer than 3 (or none in the top 2), the best Congo/CEMAC stories are put in front (official notices first)
  if (summary && summary.en) {
    const have = summary.en.filter(x => x.cat === "congo").length, top2 = summary.en.slice(0, 2).some(x => x.cat === "congo");
    if (have < 3 || !top2) {
      const cand = headlines.filter(h => h.cat === "congo" && (Date.now() - new Date(h.date)) / 36e5 <= 96 && !dupOf(h) && !summary.en.some(x => x.title === ((h.t && h.t.en) || h.title)))
        .sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0) || (b.score || 0) - (a.score || 0)).slice(0, Math.max(0, 3 - have));
      const lab = cfg.news.find(x => x.cat === "congo") || { label_en: "Congo & CEMAC", label_fr: "Congo & CEMAC" };
      const mk = (h, lg) => ({ level: "high", kind: "news", cat: "congo", owner: lg === "fr" ? lab.label_fr : lg === "ar" ? (lab.label_ar || lab.label_en) : lab.label_en, title: (h.t && h.t[lg]) || h.title, detail: (h.d && h.d[lg]) || h.desc || "", source: h.source, date: h.date, url: h.url, impact: "", score: h.score || 4 });
      for (const lg of ["en", "fr", "ar"]) if (summary[lg]) {
        const cur = summary[lg], congo = cur.filter(x => x.cat === "congo"), rest = cur.filter(x => x.cat !== "congo");
        const all3 = [...congo, ...cand.map(h => mk(h, lg))];
        summary[lg] = [...all3.slice(0, 2), ...rest.slice(0, 2), ...all3.slice(2), ...rest.slice(2)].slice(0, Math.max(cur.length, 9));
      }
      log.push(`edition: Congo & CEMAC put first (${cand.length} added)`);
    }
  }
  if (!takeaway) takeaway = rulesTakeaway(markets, summary);
  if (summary && summary.en && !summary.ar && !MOCK) {
    const E = summary.en, tr = await translateBatch(E.flatMap(x => [x.title || ".", x.detail || ".", x.impact || "."]), "en", "ar");
    summary.ar = E.map((x, k) => ({ ...x, title: tr[3 * k] || x.title, detail: x.detail ? (tr[3 * k + 1] || x.detail) : "", impact: x.impact ? (tr[3 * k + 2] || x.impact) : "" }));
  }
  // Market context: a story about oil, gold, the dollar... gets today's move for that market
  const fmtP = (x, fr) => (x > 0 ? "+" : "−") + Math.abs(x).toFixed(1).replace(".", fr ? "," : ".") + (fr ? " %" : "%");
  for (const lang of ["en", "fr", "ar"]) (summary[lang] || []).forEach((it, k) => {
    const en = (summary.en[k] || it).title;
    const m = markets.find(m => MK_KEYS[m.id] && typeof m.change_pct === "number" && Math.abs(m.change_pct) >= 0.2 && assetHeadlineOk(m.id, en, null));
    if (m && lang === "ar") { it.ctx = `${{ Gold: "الذهب", Silver: "الفضة", Brent: "برنت", "Crude Oil WTI": "خام WTI", "EUR/USD": "اليورو/الدولار", "USD/XAF": "الدولار/الفرنك" }[m.name] || m.name} ${fmtP(m.change_pct)} عند آخر إغلاق`; return; }
    if (m) it.ctx = lang === "fr" ? `${m.name === "Gold" ? "Or" : m.name === "Silver" ? "Argent" : m.name} ${fmtP(m.change_pct, true)} à la dernière clôture` : `${m.name} ${fmtP(m.change_pct)} at the last close`;
  });
}

/* ---------- v35: the Morning Brief written by AI — explained, not just headlines ---------- */
async function aiPodcast(edition) {
  if (!aiProvider()) return null;
  const now = new Date(), ago = h => (Date.now() - new Date(h.date)) / 36e5;
  const mk = ["brent", "gold", "usdxaf", "eurusd"].map(id => markets.find(m => m.id === id)).filter(m => m && typeof m.change_pct === "number").map(m => {
    const s = m.series || [], first = s.length ? s[0][1] : null;
    return { name: m.id === "usdxaf" ? "US dollar in CFA francs (USD/XAF)" : m.name, last: +m.value.toFixed(2), day_change_pct: +m.change_pct.toFixed(2), month_change_pct: first ? +((m.value / first - 1) * 100).toFixed(1) : null };
  });
  const st = headlines.filter(h => ago(h) < 48).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 30)
    .map(h => ({ section: h.cat, title: (h.t && h.t.en) || h.title, detail: String((h.d && h.d.en) || h.desc || "").slice(0, 300), hours_ago: Math.round(ago(h)) }));
  const ag = (cfg.agenda || []).filter(a => { const d = (new Date(a.date) - now) / 864e5; return d > -1 && d < 8; }).slice(0, 3).map(a => ({ date: a.date, what: a.en }));
  const prompt = `You write and voice "The Morning Brief", a spoken audio briefing for Rayan, a finance executive in ${cfg.city}, Republic of Congo (CEMAC, CFA franc pegged to the euro, oil-exporting economy). It is the ${edition} edition, ${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.

Write a script of about 600 words in English (about 4 minutes spoken), then the same script in natural French and in Modern Standard Arabic. Spoken style: short clear sentences, warm and professional, like a radio economics correspondent. Plain text only: no markdown, no bullet symbols, no emojis, no URLs.

Structure, as segments:
1. "intro": greet Rayan (Good ${edition === "morning" ? "morning" : "evening"}), say the date, one sentence on the big theme of the day.
2. "markets": Brent oil, gold, and the dollar against the CFA franc. For each: the move, WHY it moved (use the headlines below; if they do not explain it, say what traders are weighing in general terms, without inventing specific events or figures), and WHAT IT MEANS for the world economy and for Central Africa (for example: oil revenue for Congo's budget, fuel and import costs, inflation, the euro-dollar rate for CFA importers). 120 to 170 words.
3. Five "point" segments: the five most important stories for Rayan, mixing world, Africa and Congo/CEMAC. For each: what happened, why it happened, and why it matters (consequences for markets, prices, rates, budgets or the region). 60 to 90 words each. Start each with a short spoken label such as "First, in Congo," or "Second, in global markets,".
4. "number": the number of the day, a striking figure from the stories, and what it tells us. 30 to 50 words.
5. "watch": what to watch next${ag.length ? " (use the agenda)" : ""}. 25 to 50 words.
6. "outro": one short sign-off.

Strict rules: NEVER mention news outlets, agencies, newspapers, websites, journalists or "according to" sources. Use only facts and numbers present in the data below; never invent numbers, quotes or events. Say numbers the way a presenter would ("one point two percent", not "1.2%") in each language. Do not mention any company that is not in the stories.

Return JSON only: {"en":[{"k":"intro","text":"..."},...],"fr":[...],"ar":[...]} with the same segments in the same order in all three languages.

MARKETS: ${JSON.stringify(mk)}
STORIES: ${JSON.stringify(st)}
AGENDA: ${JSON.stringify(ag)}`;
  const parse = t => JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  const enWords = J => (J.en || []).reduce((a, x) => a + String(x.text || "").split(/\s+/).length, 0);
  const t = await llm(prompt, 12000); if (!t) return null;
  let J = parse(t);
  if (enWords(J) < 480) {   // too thin: ask once more for the full explanations
    try { const t2 = await llm(prompt + `\n\nYour previous draft had only ${enWords(J)} English words. Write the FULL version now: at least 600 English words, with the markets segment explaining causes and consequences in depth and every story segment at least 70 words.`, 12000);
      const J2 = t2 && parse(t2); if (J2 && enWords(J2) > enWords(J)) J = J2; log.push("podcast: longer retry " + enWords(J) + " words"); } catch (e) { log.push("podcast retry: " + e.message); }
  }
  const ok = ["intro", "markets", "point", "number", "watch", "outro"];
  const P = { id: Date.now().toString(36), edition, ai: true };
  for (const lang of ["en", "fr", "ar"]) {
    const S = (J[lang] || []).map(x => ({ k: ok.includes(x.k) ? x.k : "point", text: String(x.text || "").replace(/[*#_`]/g, "").replace(/\s+/g, " ").trim() })).filter(x => x.text.length > 10);
    if (S.length < 5) { if (lang === "ar" && P.en) { const tr = await translateBatch(P.en.map(x => x.text), "en", "ar"); P.ar = P.en.map((x, i) => ({ k: x.k, text: tr[i] || x.text })); P.mins_ar = P.mins_en; continue; } throw new Error("podcast " + lang + " too short"); }
    P[lang] = S;
    P["mins_" + lang] = Math.max(1, Math.round(S.reduce((a, x) => a + x.text.split(/\s+/).length, 0) / (lang === "ar" ? 120 : 150)));
  }
  return P;
}

/* ---------- The Morning Brief: a short spoken rundown, independent from the edition ---------- */
// photos for edition stories that still have none: the same story's photo from today's headlines, else one more search (every run, so a kept edition fills in)
if (summary && summary.en) {
  const byUrl = new Map(headlines.filter(h => h.img && h.url).map(h => [h.url, h.img]));
  const need = summary.en.filter(x => !x.img);
  for (const x of need) if (x.url && byUrl.has(x.url)) x.img = byUrl.get(x.url);
  const left = summary.en.filter(x => !x.img && x.url).slice(0, 6);
  if (left.length && !MOCK) { const tmp = left.map(x => ({ title: x.title, url: x.url, source: x.source, lang: "en" })); try { await addPhotos(tmp); } catch {} tmp.forEach((t, k) => { if (t.img) left[k].img = t.img; }); }
  for (const lg of ["fr", "ar"]) (summary[lg] || []).forEach((y, k) => { const e = summary.en.find(x => x.url && x.url === y.url) || summary.en[k]; if (!y.img && e && e.img && (!y.url || y.url === e.url)) y.img = e.img; });
  log.push(`edition photos: ${summary.en.filter(x => x.img).length}/${summary.en.length}`);
}
let podcast = keepBrief && old.podcast ? old.podcast : null;
if (!podcast && !MOCK) {
  try { podcast = await aiPodcast(edition); if (podcast) log.push(`podcast: AI, ${podcast.en.length} parts, ~${podcast.mins_en} min`); }
  catch (e) { log.push("podcast ai: " + e.message); podcast = null; }
}
if (!podcast) {
  const L3 = { en: "en", fr: "fr", ar: "ar" }, now = new Date();
  const day = { en: now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }), fr: now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }), ar: now.toLocaleDateString("ar", { weekday: "long", day: "numeric", month: "long", numberingSystem: "latn" }) };
  const ev = edition === "morning";
  const M = id => markets.find(m => m.id === id && typeof m.change_pct === "number");
  const mv = (m, lang) => { if (!m) return null; const p = Math.abs(m.change_pct).toFixed(1); const up = m.change_pct > 0;
    const nm = { en: { brent: "Brent crude", gold: "Gold", eurusd: "The euro", usdxaf: "The dollar" }, fr: { brent: "Le Brent", gold: "L'or", eurusd: "L'euro", usdxaf: "Le dollar" }, ar: { brent: "خام برنت", gold: "الذهب", eurusd: "اليورو", usdxaf: "الدولار" } }[lang][m.id];
    if (Math.abs(m.change_pct) < 0.2) return { en: `${nm} is flat.`, fr: `${nm} est stable.`, ar: `${nm} مستقر.` }[lang];
    return { en: `${nm} is ${up ? "up" : "down"} ${p} percent.`, fr: `${nm} ${up ? "gagne" : "perd"} ${p.replace(".", ",")} pour cent.`, ar: `${nm} ${up ? "يرتفع" : "ينخفض"} ${p} بالمئة.` }[lang]; };
  const why = () => "";
  // five points: the strongest stories from five different sections, fresh first
  const ageH = h => (Date.now() - new Date(h.date)) / 36e5, used = new Set(), pts = [];
  const pool = headlines.filter(h => h.cat !== "markets");
  for (const h of [...pool].filter(h => ageH(h) < 36).sort((a, b) => (b.score || 0) - (a.score || 0))) { if (pts.length >= 5) break; if (used.has(h.cat)) continue; used.add(h.cat); pts.push(h); }
  for (const h of [...pool].sort((a, b) => (b.score || 0) - (a.score || 0))) { if (pts.length >= 5) break; if (!pts.includes(h)) pts.push(h); }
  const first = (t) => { t = String(t || "").replace(/\s+/g, " ").trim(); const m = t.match(/^(.{40,220}?[.!?])(\s|$)/); return m ? m[1] : (t.length > 200 ? "" : t); };
  // add the first sentence of the summary only when it is clearly about the same story
  const kw = t => new Set(words(t || ""));
  const point = (h, lang) => { const ti = ((h.t && h.t[lang]) || h.title).replace(/\s*[:|–—]\s*/g, lang === "ar" ? "، " : ", ").replace(/[.…]+$/, "") + ".";
    const dEn = (h.d && h.d.en) || h.desc || "", a = kw((h.t && h.t.en) || h.title), b = kw(dEn), common = [...a].filter(x => b.has(x)).length;
    const d = common >= 3 ? first(String((h.d && h.d[lang]) || "").replace(/^By [A-Z][\w.'-]+(?: [A-Z][\w.'-]+){0,3}\s+/, "").replace(/^[A-Z][A-Za-z .,'-]{1,40}\s*\([^)]{2,30}\)\s*[-–—]\s*/, "").replace(/^[A-Z][a-z]+ \d{1,2} \([^)]+\)\s*[-–—]\s*/, "").replace(/^(?:[A-Z][a-z]{2,8}\.? )?\d{1,2}\s*\([^)]+\)\s*[-–—]\s*/, "")) : "";
    return d && !d.toLowerCase().startsWith(ti.slice(0, 25).toLowerCase()) ? ti + " " + d : ti; };
  // number of the day: the biggest money figure in the headlines
  const figRe = /(?:US\$|\$|€|USD\s?)?\d[\d.,]*\s?(?:%|bn|billion|milliards?|trillion|millions?)(?:\s?(?:FCFA|XAF|USD|dollars?|euros?))?/i;
  const fh = headlines.filter(h => !pts.includes(h) && ageH(h) < 48).sort((a, b) => (b.score || 0) - (a.score || 0)).find(h => figRe.test(h.title)) || pts.find(h => figRe.test(h.title));
  const ag = (cfg.agenda || []).filter(a => { const d = (new Date(a.date) - now) / 864e5; return d > -1 && d < 8; }).slice(0, 3);
  podcast = { id: Date.now().toString(36), edition };
  for (const lang of ["en", "fr", "ar"]) {
    const S = [];
    S.push({ k: "intro", text: { en: `Good ${ev ? "morning" : "evening"} Rayan. It's ${day.en}. Here is your Business Desk brief.`, fr: `${ev ? "Bonjour" : "Bonsoir"} Rayan. Nous sommes le ${day.fr}. Voici votre brief Business Desk.`, ar: `${ev ? "صباح الخير" : "مساء الخير"} يا ريان. اليوم ${day.ar}. إليك موجز Business Desk.` }[lang] });
    const mk = ["brent", "gold", "usdxaf"].map(id => M(id)).filter(Boolean);
    if (mk.length) S.push({ k: "markets", text: { en: "First, the markets. ", fr: "D'abord, les marchés. ", ar: "أولًا، الأسواق. " }[lang] + mk.map(m => mv(m, lang) + why(m, lang)).join(" ") });
    const ord = { en: ["First", "Second", "Third", "Fourth", "Finally"], fr: ["Premier point", "Deuxième point", "Troisième point", "Quatrième point", "Enfin"], ar: ["أولًا", "ثانيًا", "ثالثًا", "رابعًا", "وأخيرًا"] }[lang];
    const secName = (c) => ((cfg.news.find(n => n.cat === c) || {})["label_" + lang]) || { worldwide: { ar: "العالم" }, africa: { ar: "أفريقيا" }, congo: { ar: "الكونغو وCEMAC" }, markets: { ar: "الأسواق" }, bev: { ar: "المشروبات والتغليف" }, cfo: { ar: "المالية والخزينة" }, lebanon: { ar: "لبنان" } }[c]?.[lang] || c;
    S.push({ k: "lead", text: { en: "Now, five things to know.", fr: "Maintenant, cinq choses à savoir.", ar: "والآن، خمسة أمور يجب معرفتها." }[lang] });
    pts.forEach((h, i) => S.push({ k: "point", cat: h.cat, url: h.url, text: `${ord[i]}${lang === "ar" ? "،" : ","} ${secName(h.cat)}. ${point(h, lang)}` }));
    if (fh) { const f = fh.title.match(figRe)[0]; S.push({ k: "number", text: { en: `The number of the day: ${f}. `, fr: `Le chiffre du jour : ${f}. `, ar: `رقم اليوم: ${f}. ` }[lang] + ((fh.t && fh.t[lang]) || fh.title).replace(/[.…]+$/, "") + "." }); }
    if (ag.length) S.push({ k: "watch", text: { en: "What to watch: ", fr: "À surveiller : ", ar: "ما يجب متابعته: " }[lang] + ag.map(a => { const d = new Date(a.date).toLocaleDateString(lang === "ar" ? "ar" : lang === "fr" ? "fr-FR" : "en-GB", { weekday: "long", day: "numeric", month: "long", numberingSystem: "latn" }); return `${a[lang] || a.en}, ${d}`; }).join(lang === "ar" ? "؛ " : "; ") + "." });
    S.push({ k: "outro", text: { en: "That's your brief. The full edition is in the app. Have a good day.", fr: "C'est tout pour ce brief. L'édition complète est dans l'application. Bonne journée.", ar: "هذا هو موجزك. العدد الكامل في التطبيق. يومًا موفقًا." }[lang] });
    podcast[lang] = S;
    const nWords = S.reduce((a, x) => a + x.text.split(/\s+/).length, 0);
    podcast["mins_" + lang] = Math.max(1, Math.round(nWords / 150));
  }
  log.push(`podcast: ${pts.length} points, ${podcast.mins_en} min`);
}

/* ---------- The week in 5: a log of every edition, and a recap on Friday evening ---------- */
const DAY = 864e5;
let weekLog = (old.week_log || []).filter(x => Date.now() - new Date(x.date || x.at) < 8 * DAY);
if (!keepBrief && summary && summary.en) summary.en.forEach((x, k) => {
  if (!x.url || weekLog.some(y => y.url === x.url || y.title === x.title)) return;
  const f = (summary.fr || [])[k] || {}, a = (summary.ar || [])[k] || {};
  weekLog.push({ at: summaryAt, date: x.date, cat: x.cat, score: x.score || (x.level === "high" ? 5 : 3), url: x.url, source: x.source, img: x.img || null,
    t: { en: x.title, fr: f.title || x.title, ar: a.title || x.title }, d: { en: x.detail || "", fr: f.detail || x.detail || "", ar: a.detail || x.detail || "" } });
});
weekLog = weekLog.slice(-80);
const nowD = new Date(), isFriEve = nowD.getUTCDay() === 5 && edition === "evening";
const weekKey = (() => { const d = new Date(nowD); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 2) % 7)); return d.toISOString().slice(0, 10); })();   // the Friday on or before today: one recap per week
let weekly = old.weekly && old.weekly.week === weekKey ? old.weekly : (old.weekly && Date.now() - new Date(old.weekly.at) < 3.5 * DAY ? old.weekly : null);
if ((isFriEve || (forced && !weekly)) && !(weekly && weekly.week === weekKey && !forced) && weekLog.length >= 3) {   // a manual run makes a first preview
  try {
    const moves = ["brent", "usdxaf", "eurusd", "gold"].map(id => markets.find(m => m.id === id)).filter(Boolean).map(m => {
      const s = m.series || [], last = s[s.length - 1], wk = s.filter(p => Date.now() - new Date(p[0]) >= 6.5 * DAY).pop() || s[0];
      return last && wk ? { id: m.id, name: m.name, from: wk[1], to: last[1], pct: (last[1] / wk[1] - 1) * 100, dp: m.dp ?? 2 } : null; }).filter(Boolean);
    const beac = (cfg.static_rates || []).find(r => r.id === "beac");
    const pool = weekLog.map((x, i) => ({ i, cat: x.cat, score: x.score, date: (x.date || x.at || "").slice(0, 10), title: x.t.en, detail: x.d.en.slice(0, 300) }));
    let picks = null, takeaway5 = null;
    if (aiProvider()) try {
      const t = await llm(`You write "The week in 5" for Rayan, a finance executive in Brazzaville. From these stories of the past week, pick the 5 most consequential, distinct events (no two about the same event; prefer one per section where possible). For each give i (the story's index) and why: one sentence, using only the facts given, on why it mattered this week. Also write takeaway: one sentence summing up the week. Return JSON only: {"picks":[{"i":0,"why":{"en":"...","fr":"..."}}],"takeaway":{"en":"...","fr":"..."}}.\nStories: ${JSON.stringify(pool)}`, 2500);
      const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
      picks = (j.picks || []).filter(p => weekLog[p.i]).slice(0, 5); takeaway5 = j.takeaway || null;
    } catch (e) { log.push("weekly ai: " + e.message); }
    if (!picks || picks.length < 3) {
      const per = {}; picks = [];
      for (const x of [...weekLog].sort((a, b) => b.score - a.score || String(b.date).localeCompare(String(a.date)))) {
        if (picks.length >= 5) break; if ((per[x.cat] || 0) >= 2) continue; per[x.cat] = (per[x.cat] || 0) + 1; picks.push({ i: weekLog.indexOf(x), why: { en: x.d.en, fr: x.d.fr } }); }
    }
    const stories = picks.map(p => { const x = weekLog[p.i]; return { cat: x.cat, url: x.url, source: x.source, date: x.date, img: x.img, t: x.t, why: { en: (p.why && p.why.en) || x.d.en, fr: (p.why && p.why.fr) || x.d.fr, ar: "" } }; });
    const tr = await translateBatch([...stories.map(s => s.why.en || "."), (takeaway5 && takeaway5.en) || "."], "en", "ar");
    stories.forEach((s, k) => s.why.ar = tr[k] || s.why.en);
    if (takeaway5) takeaway5.ar = tr[stories.length] || takeaway5.en;
    weekly = { week: weekKey, at: new Date().toISOString(), stories, moves, takeaway: takeaway5, beac: beac ? { value: beac.value, unit: beac.unit, date: beac.date } : null };
    log.push(`weekly: ${stories.length} stories from ${weekLog.length} logged`);
  } catch (e) { log.push("weekly: " + e.message); }
}

const brief = {
  health: (() => { health.markets_total = markets.length; health.markets_ok = markets.filter(m => m.date && (Date.now() - new Date(m.date)) / 864e5 < 5).length;
    health.translate = !gBlocked ? "google" : mmLeft < 30 ? "fallback" : "off"; health.static_days = Math.max(...(cfg.static_rates || []).filter(r => !r.historical).map(r => r.date ? (Date.now() - new Date(r.date)) / 864e5 : 0), 0) | 0; return health; })(),
  generated_at: new Date().toISOString(), follow: cfg.follow || [], push: cfg.push || null, alerts: cfg.ntfy_topic ? "https://ntfy.sh/" + cfg.ntfy_topic : null, summary_at: summaryAt, edition: keepBrief ? (old.edition || edition) : edition, news_audit: { ...NEWS_AUDIT, at: new Date().toISOString() }, summary_mode: summaryMode, peg: cfg.eur_xaf_peg, fx,
  markets, static_rates: cfg.static_rates, agenda: cfg.agenda,
  categories: cfg.news.map(n => ({ id: n.cat, en: n.label_en, fr: n.label_fr, ar: n.label_ar || { worldwide: "العالم", africa: "أفريقيا", congo: "الكونغو وCEMAC", markets: "الأسواق", bev: "المشروبات والتغليف", cfo: "المالية والخزينة", lebanon: "لبنان", tech: "التكنولوجيا" }[n.cat] || n.label_en })),
  summary, takeaway, podcast, week_log: weekLog, weekly, on_this_day: otd, read, news: headlines.map((h, i) => ({ id: "n" + i + "-" + h.date.slice(0, 10), ...h })), log,
  gn_cache: Object.fromEntries(headlines.filter(h => h.url && GN[h.url]).map(h => [h.url, GN[h.url]]))
};
await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
/* Price log (data/history.json): one value per item per day, kept 400 days. Gives the week / month / 3-month moves,
   and the recent high and low, for items whose source has no history (Trading Economics, Chemportal, Sina...) */
// A source's history must reach today: a series whose previous point is more than 10 days before its last one is an old contract
// glued to today's price (Sina's PTA and MEG returned data ending in July 2024). Its 1W/1M/3M/1Y figures would be false: drop them.
for (const m of brief.markets) { const L = m.long || []; if (L.length < 3) continue;
  const gap = (new Date(L[L.length - 1][0]) - new Date(L[L.length - 2][0])) / 864e5;
  if (gap > 10) { log.push(`history ${m.id}: dropped, the source's series stops on ${L[L.length - 2][0]} (${Math.round(gap)} days before today)`); delete m.long; m.hist = {}; m.series = (m.series || []).filter(p => (Date.now() - new Date(p[0])) / 864e5 <= 10); } }
try {
  const HF = path.join(ROOT, "data", "history.json");
  let HJ = {}; try { HJ = JSON.parse(await fs.readFile(HF, "utf8")); } catch {}
  for (const m of brief.markets) {
    if (!isFinite(m.value)) continue;
    const d = (m.date || new Date().toISOString()).slice(0, 10), L = (HJ[m.id] = HJ[m.id] || []);
    const i = L.findIndex(p => p[0] === d); if (i >= 0) L[i][1] = m.value; else L.push([d, m.value]);
    L.sort((a, b) => a[0].localeCompare(b[0])); if (L.length > 400) L.splice(0, L.length - 400);
    if (m.computed) { if (L.length >= 3) m.long = L.slice(-260); continue; }   // a margin can cross zero: no % changes
    const LL = m.long && m.long.length > L.length ? m.long : L;    // the longer history: our daily log or the source's own series
    const at = (days) => { const t = Date.now() - days * 864e5; let best = null; for (const p of LL) if (new Date(p[0]) <= t) best = p; return best; };
    const ch = (days) => { const p = at(days); return p && p[1] ? +((m.value / p[1] - 1) * 100).toFixed(1) : null; };
    const h = m.hist || {};
    for (const [k, days] of [["w1", 7], ["m1", 30], ["m3", 91]]) if (h[k] == null) { const v = ch(days); if (v != null) h[k] = v; }
    const last90 = L.filter(p => Date.now() - new Date(p[0]) <= 91 * 864e5);
    const span = L.length ? (Date.now() - new Date(L[0][0])) / 864e5 : 0;
    if (m.long && m.long.length >= 40) { const S = m.long.slice(-63), hi = S.reduce((a, b) => b[1] > a[1] ? b : a), lo = S.reduce((a, b) => b[1] < a[1] ? b : a); h.hi3m = hi[1]; h.hi3m_date = hi[0]; h.lo3m = lo[1]; h.lo3m_date = lo[0]; }
    else if (span >= 30 && last90.length >= 3) { const hi = last90.reduce((a, b) => b[1] > a[1] ? b : a), lo = last90.reduce((a, b) => b[1] < a[1] ? b : a); h.hi3m = hi[1]; h.hi3m_date = hi[0]; h.lo3m = lo[1]; h.lo3m_date = lo[0]; }
    else if (false) { const S = m.series.slice(-63), hi = S.reduce((a, b) => b[1] > a[1] ? b : a), lo = S.reduce((a, b) => b[1] < a[1] ? b : a); h.hi3m = hi[1]; h.hi3m_date = hi[0]; h.lo3m = lo[1]; h.lo3m_date = lo[0]; }
    if (Object.keys(h).length) m.hist = h;
    if (L.length >= 3 && (!m.long || L.length > m.long.length)) m.long = L.slice(-260);   // the daily log (incl. Trading Economics backfill) when it is longer
    if (LL.length >= 60 && m.hist && m.hist.vol_ann == null) { const hs = histStats(LL); for (const k of Object.keys(hs)) if (m.hist[k] == null) m.hist[k] = hs[k]; }
  }
  // USD/XAF is EUR/USD mirrored (the franc is fixed to the euro): fill its missing 1W/1M/3M from EUR/USD so the tile,
  // the arrow and the explanation all describe the same move
  { const ux = brief.markets.find(m => m.id === "usdxaf"), eu = brief.markets.find(m => m.id === "eurusd");
    if (ux && eu && eu.hist) { ux.hist = ux.hist || {}; for (const k of ["w1", "m1", "m3"]) if (eu.hist[k] != null && (ux.hist[k] == null || k !== "w1")) ux.hist[k] = +((1 / (1 + eu.hist[k] / 100) - 1) * 100).toFixed(1); } }
  await fs.writeFile(HF, JSON.stringify(HJ));
} catch (e) { log.push("history: " + e.message); }
/* Market drivers and outlooks are written by scripts/drivers.mjs (own step); keep the last ones meanwhile */
try {
  const pb = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
  for (const m of brief.markets) { const o = (pb.markets || []).find(x => x.id === m.id); if (o && o.drivers) m.drivers = o.drivers; }
  for (const r of brief.static_rates || []) { const o = (pb.static_rates || []).find(x => x.id === r.id); if (o && o.drivers) r.drivers = o.drivers; }
} catch {}
await fs.writeFile(path.join(ROOT, "data", "brief.json"), JSON.stringify(brief, null, 1));
await writeWidgetFeed(brief);
// remember what this edition showed, so later editions (morning, evening, next days) don't repeat it
if (!keepBrief && summary && summary.en) { const mine = summary.en.slice(0, 9).map(x => ({ title: x.title, url: x.url || "", ed: ED_KEY, at: new Date().toISOString() }));
  await fs.writeFile(path.join(ROOT, "data", "shown.json"), JSON.stringify([...SHOWN.filter(x => x.ed !== ED_KEY), ...mine], null, 1)); }
await fs.writeFile(path.join(ROOT, "data", "seen.json"), JSON.stringify(SEEN));
console.log(`brief.json written: ${markets.length} markets, ${headlines.length} headlines, summary=${summaryMode}`);
// Phone alert when a new edition is ready (ntfy app, free)
if (!keepBrief && !MOCK && cfg.ntfy_topic && (summary.en || []).length) {
  const top = summary.en[0], name = edition === "morning" ? "Morning edition" : "Evening edition";
  try {
    const r = await fetch("https://ntfy.sh", { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ topic: cfg.ntfy_topic, title: `${name} ready · ${summary.en.length} stories`, message: top.title, click: cfg.app_url || "https://ftounir-dev.github.io/business-desk/", tags: ["newspaper"] }) });
    console.log("alert sent: " + r.status);
  } catch (e) { console.log("alert failed: " + e.message); }
}
if (log.length) console.log("warnings:\n" + log.join("\n"));
