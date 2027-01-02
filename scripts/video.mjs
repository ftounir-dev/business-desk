// Business Desk — the TV-style video report for WhatsApp: headlines tease, last question answered, stories with "why it matters",
// markets, number of the day, week ahead, on this day, and a question answered in the next edition.
// Narration: Microsoft Edge neural voice (same as the audio brief) with word timings for live captions.
// Frames: scripts/render_video.py (Pillow) → ffmpeg. Output: /tmp/bd-video/brief.mp4 (not committed).
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// BD_WEEKLY=1 → the Friday "Week in review" edition (B.weekly), written to /tmp/bd-week
const WEEK = !!process.env.BD_WEEKLY;
const OUT = WEEK ? "/tmp/bd-week" : "/tmp/bd-video";
const B = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
let S = WEEK ? ((B.weekly && B.weekly.stories) || []).slice(0, 5).map(x => ({ cat: x.cat, title: (x.t && x.t.en) || "", detail: (x.why && x.why.en) || "", impact: "", source: x.source || "", img: x.img || "" }))

               : ((B.summary && B.summary.en) || []).slice(0, 5);   // the top 5 in the video, the rest stay in the app
// ---- Daily: one view of the world in 4 places. Congo (2), CEMAC, the world economy, Lebanon, each from its own article ----
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ecirc: "ê", ocirc: "ô", hellip: "…", ndash: "–", mdash: "—" };
const unent = t => String(t || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const xtag = (b, t) => unent((b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")) || [])[1] || "").replace(/<[^>]+>/g, "").trim();
const REGIONS = [
  { cat: "congo", n: 2, mkt: "fr-FR", qs: ["Congo Brazzaville économie", "Congo Brazzaville pétrole", "Congo Brazzaville budget dette FMI", "Congo Brazzaville entreprises investissement", "Congo-Brazzaville", "Pointe-Noire économie", "Congo Brazzaville banque", "ministère des finances Congo Brazzaville", "impôts Congo Brazzaville NIU", "Brazzaville"], days: 4, must: /congo|brazzaville|pointe-noire/i, not: /\bRDC\b|\bDRC\b|Kinshasa|democratic republic|république démocratique/i },
  { cat: "cemac", n: 1, mkt: "fr-FR", qs: ["CEMAC BEAC", "COBAC banques Afrique centrale", "CEMAC économie"], days: 4, must: /cemac|beac|cobac|afrique centrale|central africa/i },
  { cat: "worldwide", n: 1, mkt: "en-US", qs: ["global economy", "world economy central banks", "oil prices global economy"], must: /econom|inflation|interest rate|central bank|tariff|trade|growth|recession|oil|markets?\b/i },
  { cat: "lebanon", n: 1, mkt: "en-US", qs: ["Lebanon economy", "Lebanon"], must: /leban|beirut|liban/i },
];
const ECON = /écono|budget|banqu|bank|financ|dette|debt|investi|pétrol|oil|prix|price|march|market|entreprise|PME|SME|crédit|credit|impôt|tax|fiscal|douane|customs|commerce|trade|export|import|BEAC|COBAC|FMI|IMF|croissance|growth|inflation|énergie|energy|électricit|port|mine|mining|agricul|industri|usine|factory|emploi|job|salaire|wage|bourse|BVMAC|obligat|bond|eurobond|monnaie|currency|CFA|XAF|taux|rate|subvention|tarif|transport|carburant|fuel|gaz|gas|bois|timber|cacao|ciment|réforme|reform|privatis|contrat|contract|financement|funding/i;
const NOTNEWS = /reçoit le prix|receives? (an? )?award|distingué|honoré|congratul|receives?\b|portrait|lauréa|award|honou?red|distinction|hommage|primé|récompens|honneur|décor|cérémonie|ceremony|cadeaux|gift|\b(vs\.?|prediction|bowl|football|soccer|basketball|NBA|NFL|match|league|horoscope|recipe|celebrity|odds|betting)\b/i;
let SHOWN = []; try { SHOWN = JSON.parse(await fs.readFile(path.join(ROOT, "data", "shown.json"), "utf8")); } catch {}
const seenT = SHOWN.map(x => String(x.title || "").toLowerCase().slice(0, 50));
const WSIG = t => new Set(String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]{4,}/g) || []);
const SEEN_SIG = SHOWN.map(x => WSIG(x.title)), SEEN_URL = new Set(SHOWN.map(x => x.url).filter(Boolean));
const KEYS = { movable: ["collateral", "sûretés", "suretes", "garanties"], split: ["nominal", "split", "divise"] };
function seenBefore(title, url) {
  if (url && SEEN_URL.has(url)) return true;
  const w = WSIG(title); if (w.size < 3) return false;
  return SEEN_SIG.some(S => { let h = 0; for (const x of w) if (S.has(x)) h++; return h >= 3 && h >= Math.min(w.size, S.size) * 0.45; });
}
async function getText(url, ms = 9000) { const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", "accept-language": "fr,en;q=0.8" } }); if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }
function articleText(html) {
  const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<aside[\s\S]*?<\/aside>/gi, " ");
  const ps = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(m => unent(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()).filter(t => t.length > 70 && !/cookie|subscribe|abonnez|newsletter|copyright|all rights|tous droits/i.test(t));
  let out = ""; for (const t of ps) { if (out.length + t.length > 2800) break; out += t + "\n"; } return out.trim();
}
const meta = (html, prop) => { const m = (html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, "i")) || [""])[0].match(/content=["']([^"']+)/i); return m ? unent(m[1]) : ""; };
async function deskStories() {
  const out = [];
  for (const R of REGIONS) {
    const pool = new Map();
    for (const q of R.qs) {
      let xml = ""; try { xml = await getText(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&mkt=${R.mkt}`, 12000); } catch (e) { console.log(`desk: ${R.cat} search failed (${e.message})`); continue; }
      for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const b = m[1], title = xtag(b, "title"), desc = xtag(b, "description"), when = Date.parse(xtag(b, "pubDate")) || 0, key = title.toLowerCase().slice(0, 50);
        if (!title || pool.has(key) || seenT.includes(key) || seenBefore(title, "") || Date.now() - when > (R.days || 2.5) * 864e5) continue;
        const both = title + " " + desc; if (!R.must.test(both) || (R.not && R.not.test(both)) || NOTNEWS.test(both) || ((R.cat === "congo" || R.cat === "cemac") && !ECON.test(both))) continue;
        let link = ""; try { link = new URL(xtag(b, "link")).searchParams.get("url") || xtag(b, "link"); } catch {}
        pool.set(key, { title, desc, when, link, source: xtag(b, "News:Source"), thumb: unent((b.match(/<News:Image>([\s\S]*?)<\/News:Image>/i) || [])[1] || "") });
      }
    }
    const econ = c => ECON.test(c.title + " " + c.desc) ? 1 : 0, sig = t => new Set(t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]{4,}/g) || []);
    const cands = [...pool.values()].sort((a, b) => econ(b) - econ(a) || b.when - a.when).slice(0, R.n + 4), got = [];
    for (const c of cands) {
      if (got.length >= R.n) break;
      const ws = sig(c.title); if (got.some(g => { const gs = sig(g.title); let h = 0; for (const w of ws) if (gs.has(w)) h++; return h >= Math.min(ws.size, gs.size) * 0.5; })) continue;   // the same story from another outlet
      let facts = "", img = "", desc = c.desc;
      if (/^https:\/\//.test(c.link)) try { const html = await getText(c.link); facts = articleText(html); img = meta(html, "og:image"); desc = meta(html, "og:description") || desc; } catch (e) { console.log(`desk: ${R.cat} article unreadable (${e.message})`); }
      if (facts.length < 300 && got.length + (cands.length - cands.indexOf(c) - 1) >= R.n) continue;   // prefer stories whose article we could read
      if (!img && c.thumb) img = c.thumb.replace(/^http:/, "https:") + "&w=1280&h=720&c=7&rs=1";
      got.push({ cat: R.cat, title: c.title, detail: desc, facts, impact: "", source: c.source, url: c.link, img: /^https:\/\//.test(img) ? img : "", section: got.length === 0 });
    }
    if (!got.length) {   // nothing new from the search: the app's own verified stories for this region (official notices first)
      const map = { congo: h => h.cat === "congo" && !/\b(cemac|beac|cobac|bvmac|cosumaf)\b/i.test(h.title), cemac: h => /\b(cemac|beac|cobac|bvmac|cosumaf)\b/i.test(h.title), worldwide: h => h.cat === "worldwide", lebanon: h => h.cat === "lebanon" };
      const nn = (B.news || []).filter(h => map[R.cat] && map[R.cat](h) && !seenT.includes(String(h.title).toLowerCase().slice(0, 50)) && !seenBefore(h.title, h.url) && !seenBefore(h.t && h.t.en, h.url) && !NOTNEWS.test(h.title) && (h.score == null || h.score >= 2 || h.official) && (Date.now() - new Date(h.date)) / 36e5 <= 96)
        .sort((a, b) => ((b.verify && /official|tier1|multi/.test(b.verify.level)) ? 1 : 0) - ((a.verify && /official|tier1|multi/.test(a.verify.level)) ? 1 : 0) || (b.score || 0) - (a.score || 0)).slice(0, R.n);
      got.push(...nn.map((h, k) => ({ cat: R.cat, title: (h.t && h.t.en) || h.title, detail: (h.d && h.d.en) || h.desc || "", facts: (h.d && h.d.en) || h.desc || "", impact: "", source: h.source, url: h.url, img: h.img || "", section: k === 0 })));
    }
    if (!got.length) { const b = ((B.summary && B.summary.en) || []).filter(x => x.cat === R.cat && !seenT.includes(String(x.title).toLowerCase().slice(0, 50))).slice(0, R.n); got.push(...b.map((x, k) => ({ ...x, facts: "", section: k === 0 }))); }
    console.log(`desk: ${R.cat} ${got.length} stories (${got.map(g => g.facts.length + " chars").join(", ")})`);
    out.push(...got);
  }
  return out;
}
if (!WEEK && !process.env.BD_FAKE_TTS) { try { const D = await deskStories(); if (D.length >= 3) S = D; else console.log("desk: too few stories, using the brief's"); } catch (e) { console.log("desk: " + e.message); } }

// ---- the same nonsense filter as the app: no stock tips, listicles or lifestyle pieces in the video ----
{ const R = await import("./rules.mjs"); const bad = x => R.NONSENSE.test(String(x.title || "")) || (R.PERSONAL_TRADES && R.PERSONAL_TRADES.test(String(x.title || ""))) || /\b(we're|we are) buying\b|\bstocks? for the long haul\b/i.test(String(x.title || ""));
  const n0 = S.length; S = S.filter(x => !bad(x)); if (S.length < n0) console.log(`video: ${n0 - S.length} weak stor${n0 - S.length > 1 ? "ies" : "y"} left out`); }
// ---- The English edition never speaks or shows French: an English version from the brief, else a translation, else the story is dropped ----
const FRW = /(^|[\s'’])(le|la|les|des|du|une?|est|sont|été|avec|pour|dans|sur|aux?|par|qui|que|d[ée]cret|portant|attendu|à|ce|ces|cette|leur|ses|selon|après|entre)(?=[\s,.:;!?]|$)/gi;
const isFR = t => (String(t || "").match(FRW) || []).length >= 2 || /[àâçéèêëîïôûùœ]/i.test(String(t || "")) && (String(t || "").match(FRW) || []).length >= 1;
async function toEnglish(items) {   // items: [{title, detail}] → same, in English, or null
  const body = JSON.stringify(items.map((x, i) => ({ i, title: x.title, detail: String(x.detail || "").slice(0, 600) })));
  const ask = "Translate each item's title and detail from French to natural news English. Keep names, figures and acronyms exactly. Return ONLY JSON: [{\"i\":0,\"title\":\"...\",\"detail\":\"...\"}].\n" + body;
  const tries = [];
  if (process.env.GROQ_API_KEY) tries.push(["https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, process.env.GROQ_MODEL || "openai/gpt-oss-120b"]);
  if (process.env.GEMINI_API_KEY) tries.push(["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", process.env.GEMINI_API_KEY, "gemini-flash-lite-latest"], ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", process.env.GEMINI_API_KEY, "gemini-flash-latest"]);
  for (const [u, k, model] of tries) {
    try { const r = await fetch(u, { method: "POST", signal: AbortSignal.timeout(60000), headers: { authorization: "Bearer " + k, "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 3000, messages: [{ role: "user", content: ask }] }) });
      if (!r.ok) { console.log(`video translate ${model}: HTTP ${r.status}`); continue; }
      const t = (await r.json()).choices?.[0]?.message?.content || ""; const j = JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1));
      if (Array.isArray(j) && j.length === items.length && j.every(x => x.title && !isFR(x.title))) return j.sort((a, b) => a.i - b.i);
    } catch (e) { console.log(`video translate ${model}: ${String(e.message).slice(0, 80)}`); }
  }
  return null;
}
if (!WEEK) {
  const fr = S.filter(x => isFR(x.title) || isFR(x.detail));
  for (const x of fr) {   // the brief often has the English version of the same story
    const sg = WSIG(x.title), h = (B.news || []).find(h => (x.url && h.url === x.url) || (() => { const g = WSIG(h.title); let n = 0; for (const w of sg) if (g.has(w)) n++; return n >= Math.max(3, sg.size * 0.5); })());
    if (h && h.t && h.t.en && !isFR(h.t.en)) { x.title = h.t.en; if (h.d && h.d.en && !isFR(h.d.en)) x.detail = h.d.en; else if (isFR(x.detail)) x.detail = ""; }
  }
  const still = S.filter(x => isFR(x.title) || isFR(x.detail));
  if (still.length) { const tr = await toEnglish(still); if (tr) still.forEach((x, k) => { x.title = tr[k].title; x.detail = tr[k].detail || ""; }); }
  const drop = S.filter(x => isFR(x.title) || isFR(x.detail));
  if (drop.length) console.log(`video: ${drop.length} French stor${drop.length > 1 ? "ies" : "y"} left out (no English version): ${drop.map(x => x.title.slice(0, 50)).join(" | ")}`);
  S = S.filter(x => !drop.includes(x));
}
// ---- BREAKING: strikes or war involving Iran, Israel, the US or the Gulf lead the report — they move oil and the world economy ----
const BRK_A = /\b(iran\w*|israel\w*|hezbollah|hormuz|tehran|persian gulf|gulf states)\b/i, BRK_B = /\b(strikes?|struck|attacks?|war|missiles?|retaliat\w*|escalat\w*|bombard\w*|drones?|invasion|troops)\b/i;
let BREAK = null;
if (!WEEK) {
  const pool = [...S, ...(B.news || []).filter(h => (Date.now() - new Date(h.date)) / 36e5 <= 30).map(h => ({ cat: "worldwide", title: (h.t && h.t.en) || h.title, detail: (h.d && h.d.en) || h.desc || "", facts: (h.d && h.d.en) || h.desc || "", impact: "", source: h.source, url: h.url, img: h.img || "" }))];
  const bscore = x => (/\b(united states|u\.s\.|us|american|washington|trump|pentagon|israel\w*)\b/i.test(x.title) ? 3 : 0) + (/\b(reuters|associated press|ap|afp|bbc|al jazeera|france 24|bloomberg|financial times|rfi)\b/i.test(x.source || "") ? 2 : 0)
    - (/£|heating|pump|consumers?|households?|stocks? to buy|\bwe're buying\b/i.test(x.title) ? 4 : 0);
  BREAK = pool.filter(x => BRK_A.test(x.title) && BRK_B.test(x.title) && !isFR(x.title) && !isFR(x.detail)).sort((a, b) => bscore(b) - bscore(a))[0] || null;
  if (BREAK) {
    const sg = WSIG(BREAK.title), same = x => { const g = WSIG(x.title); let n = 0; for (const w of sg) if (g.has(w)) n++; return n >= Math.max(3, Math.min(sg.size, g.size) * 0.5); };
    const n0 = S.length; S = [{ ...BREAK, cat: "worldwide", breaking: true, section: true }, ...S.filter(x => x !== BREAK && !same(x) && !(BRK_A.test(x.title) && BRK_B.test(x.title)))].slice(0, Math.max(n0, 3));
    console.log("video: breaking news first: " + BREAK.title.slice(0, 80));
  }
}
if (S.length < 3) { console.log("video: not enough stories"); process.exit(1); }
// Only when WhatsApp is about to send: the morning edition (once a day, from 08:00 Brazzaville) or a manual / run-now test
{
  let st = {}; try { st = JSON.parse(await fs.readFile(path.join(ROOT, "data", "wa.json"), "utf8")); } catch {}
  const now = new Date(), m = now.getUTCHours() * 60 + now.getUTCMinutes(), today = now.toISOString().slice(0, 10);
  const manual = ["workflow_dispatch", "push"].includes((process.env.BD_EVENT || process.env.GITHUB_EVENT_NAME)) || process.env.BD_FAKE_TTS;
  const fresh = B.summary_at && Date.now() - new Date(B.summary_at) < 8 * 36e5;
  const due = WEEK ? (now.getUTCDay() === 5 && B.edition === "evening" && B.weekly && st.weekSent !== B.weekly.week && m >= 18 * 60 && m < 22 * 60)
    : B.edition === "morning" ? st.sentDay !== today && m >= 7 * 60 && m < 11 * 60 : st.sentEve !== today && m >= 18 * 60 && m < 22 * 60;
  if (WEEK && manual && !process.env.BD_TEST_WEEKLY && !process.env.BD_FAKE_TTS) { console.log("video: weekly not needed now"); process.exit(1); }
  if (!manual && !((fresh || WEEK) && due)) { console.log("video: not needed now"); process.exit(1); }
}
if (process.argv.includes("--check")) process.exit(0);   // the workflow asks "is a video needed?" before installing ffmpeg
await fs.rm(OUT, { recursive: true, force: true }); await fs.mkdir(OUT, { recursive: true });

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "inherit"] });
const dur = (f) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString()) || 0;
const fontFile = (bold) => {
  for (const f of bold ? ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"]
                       : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"])
    try { execFileSync("test", ["-f", f]); return f; } catch {}
  return execFileSync("fc-match", ["-f", "%{file}", bold ? "sans:bold" : "sans"]).toString();
};
const sentence1 = (s) => { s = String(s || "").replace(/\s+/g, " ").trim(); const m = s.match(/^.{30,}?[.!?](\s|$)/); return (m ? m[0] : s).trim(); };
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const tz = "Africa/Brazzaville", when = new Date();   // the day the video is sent, for both the picture and the voice
const day = when.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
const dayShort = when.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz });
const weekday = when.toLocaleDateString("en-GB", { weekday: "long", timeZone: tz });
const hour = +when.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: tz });
const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
const CAT = { congo: "CONGO", cemac: "CEMAC", africa: "AFRICA", worldwide: "WORLD", tech: "TECH", markets: "MARKETS", packaging: "PACKAGING", fmcg: "FMCG" };
const ORD = ["Number one", "Two", "Three", "Four", "And five"];
function figOf(s, a) {
  const f = a && a.ok ? clean(a.fig || "").slice(0, 24) : "", facts = (String(s.facts || "").length >= 300 ? `${s.title} ${s.detail || ""} ${s.facts}` : `${s.title}`).replace(/\s/g, "");
  const digits = (f.match(/\d[\d.,]*/) || [""])[0];
  const quantity = /%|per ?cent|\b(bn|billion|million|trillion|thousand|bp|basis points?|fcfa|cfa|xaf|usd|eur|dollars?|euros?|tonnes?|tons?|barrels?|mt)\b|[$€£]/i.test(f) && !/\b(no\.?|n°|number|quarter|trimestre|q[1-4]|circular|note|decree|décret|law|loi)\b/i.test(f);   // a key figure is a quantity, never a document number or a date
  return digits && quantity && facts.includes(digits) && !/^(19|20)\d\d$/.test(f.trim()) ? { stat: f.toUpperCase() } : stat(s);
}
// The key number of a story, shown huge on its own shot
function stat(s) {
  const txt = `${s.title}. ${s.detail || ""}`;
  const re = /(\$|€)?\b\d[\d,.]*\s?(%|per ?cent|percent|bn|billion|million|trillion|bp|basis points?)?(\s?(FCFA|CFA|dollars|USD|euros|EUR))?/gi;
  let best = null;
  for (const m of txt.matchAll(re)) {
    const v = m[0].trim(); if (/^(19|20)\d\d$/.test(v)) continue;          // skip years
    const score = (m[2] ? 2 : 0) + (m[4] || m[1] ? 1 : 0);
    if (!best || score > best.score) best = { v, score };
  }
  if (!best || best.score === 0) return {};
  const v = best.v.replace(/per ?cent|percent/i, "%").replace(/\s?billion/i, " BN").replace(/\s?million/i, " M").replace(/\s?trillion/i, " TN").replace(/basis points?/i, "BP").toUpperCase().replace(/ %/, "%");
  return { stat: v };
}

// Markets
const FAKE0 = !!process.env.BD_FAKE_TTS;
const M = Object.fromEntries((B.markets || []).map(x => [x.id, x]));
const tiles = [];
const tile = (id, label, fmt) => { const x = M[id]; if (x && isFinite(x.value)) tiles.push({ label, value: x.value, prev: isFinite(x.prev) ? x.prev : null, chg: isFinite(x.change_pct) ? x.change_pct : null, fmt, series: (x.series || []).slice(-30).map(p => p[1]) }); };
tile("usdxaf", "USD / XAF", "{:.1f}"); tile("eurusd", "EUR / USD", "{:.3f}"); tile("brent", "Brent ($/bbl)", "{:.1f}"); tile("gold", "Gold ($/oz)", "{:,.0f}");
const usd = M.usdxaf, chart = ((usd && usd.series) || []).slice(-30).map(p => p[1]);
const dirw = (c) => c == null ? "" : Math.abs(c) < 0.05 ? ", flat" : `, ${c > 0 ? "up" : "down"} ${Math.abs(c).toFixed(1)} percent`;
const mk = [];
if (M.usdxaf) mk.push(`the dollar at ${Math.round(M.usdxaf.value)} CFA francs${dirw(M.usdxaf.change_pct)}`);
if (M.brent) mk.push(`Brent crude at ${M.brent.value.toFixed(0)} dollars a barrel${dirw(M.brent.change_pct)}`);
if (M.gold) mk.push(`gold at ${Math.round(M.gold.value).toLocaleString("en-US")} dollars an ounce`);
// Why the euro, gold and oil moved: today's headlines about each, handed to the scriptwriter (it may only use these)
async function heads(q) {
  try {
    const r = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:1d")}&hl=en-US&gl=US&ceid=US:en`, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
    const x = await r.text();
    return [...x.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].map(m => m[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+-\s+[^-]+$/, "").trim()).slice(0, 5);
  } catch { return []; }
}
const DRV = [["eurusd", "the euro", "euro dollar exchange rate"], ["gold", "gold", "gold price"], ["brent", "Brent crude", "oil prices Brent"]].filter(([id]) => M[id] && isFinite(M[id].value));
const DH = {}; if (!FAKE0) for (const [id, , q] of DRV) DH[id] = await heads(q);
// Edible oils (US dollars a tonne)
const OILS = [["palmoil", "Palm oil"], ["sunoil", "Sunflower oil"], ["soyoil", "Soybean oil"]].map(([id, label]) => M[id] && isFinite(M[id].value) ? { id, label, value: M[id].value, chg: isFinite(M[id].change_pct) ? M[id].change_pct : null, date: M[id].date || "", series: (M[id].series || []).slice(-30).map(p => p[1]) } : null).filter(Boolean);
const oilSay = OILS.length ? "Edible oils, dollars a tonne: " + OILS.map(o => `${o.label.replace(/ oil$/i, "").toLowerCase()} ${Math.round(o.value).toLocaleString("en-US")}`).join(", ") + "." : "";
if (WEEK) {   // the week's moves instead of today's
  const W = Object.fromEntries(((B.weekly && B.weekly.moves) || []).map(x => [x.id, x]));
  for (const t of tiles) { const id = { "USD / XAF": "usdxaf", "EUR / USD": "eurusd", "Brent ($/bbl)": "brent", "Gold ($/oz)": "gold" }[t.label]; const w = W[id]; if (w) { t.prev = w.from; t.value = w.to; t.chg = w.pct; } }
  mk.length = 0;
  for (const [id, name] of [["usdxaf", "the dollar"], ["brent", "Brent crude"], ["gold", "gold"], ["eurusd", "the euro"]]) { const w = W[id]; if (w) mk.push(`${name} ${w.pct >= 0 ? "up" : "down"} ${Math.abs(w.pct).toFixed(1)} percent`); }
}

// Events
const today = new Date().toISOString().slice(0, 10);
const AALL = (B.agenda || []).filter(a => !a.date || a.date >= today).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
const A = AALL.slice(B.edition === "evening" && !WEEK && AALL.length >= 5 ? 2 : 0).slice(0, 3);
const events = A.map(a => {
  const dt = a.date ? new Date(a.date + "T12:00:00Z") : null;
  const label = clean(String(a.en).split(/ — | – |: | \(/)[0]);
  return { d: dt ? String(dt.getUTCDate()) : "?", m: dt ? dt.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }).toUpperCase() : "TBA",
    text: label, when: a.tz && /Brazzaville/.test(a.tz) ? (a.tz.match(/\(([^)]*)\)/)?.[1] || "") : (a.date ? "" : "Date to be announced"),
    say: `${dt ? dt.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : "date to be announced"}, ${label}` };
});

// On this day (Congo first, else world)
const O = (B.on_this_day && B.on_this_day.en) || {};
const FRENCH = /(^|\s)(à|le|la|les|des|du|est|sont|été|ancien|président|condamné|avec|pour|une?|dans)(\s|$)/gi;
const OTDS = [...(O.congo || []), ...(O.world || []), ...(O.business || [])].filter(x => x && x.text && (String(x.text).match(FRENCH) || []).length < 2);   // the English edition never speaks or shows a French entry
const otdRaw = OTDS[B.edition === "evening" && OTDS.length > 1 ? 1 : 0];
const otd = otdRaw ? { year: otdRaw.year, text: clean(String(otdRaw.text).replace(/\s*\((pictured|illustrated)\)/gi, "")), img: otdRaw.img || "" } : null;

// ---- Habit hooks: headlines tease, number of the day, a question answered in the next edition ----
const EVE0 = B.edition === "evening";
const nextEd = WEEK ? "Monday morning" : EVE0 ? "tomorrow morning" : "tonight";
const shortT = (s) => clean(s.short || s.title).replace(/[.!?]+$/, "");
const tease = S.slice(0, 3).map(s => ({ title: shortT(s), kicker: "", img: s.img || "", cat: s.cat }));
// Number of the day: the market that moved most, else the key figure of the lead story
const NUMS = [["usdxaf", "USD / XAF", "the dollar against the CFA franc", 1], ["eurusd", "EUR / USD", "the euro against the dollar", 3], ["brent", "BRENT", "Brent crude, dollars a barrel", 1], ["gold", "GOLD", "gold, dollars an ounce", 0], ["cocoa", "COCOA", "cocoa, dollars a tonne", 0], ["palmoil", "PALM OIL", "palm oil, dollars a tonne", 0]]
  .map(([id, label, what, dp]) => M[id] && isFinite(M[id].change_pct) && !M[id].static ? { id, label, what, dp, v: M[id].value, c: M[id].change_pct } : null).filter(Boolean);
const top = NUMS.slice().sort((a, b) => Math.abs(b.c) - Math.abs(a.c))[0];
const number = WEEK ? null : top && Math.abs(top.c) >= 0.3 ? { big: `${top.c > 0 ? "+" : "−"}${Math.abs(top.c).toFixed(1)}%`, label: top.label, line: `${top.what.split(", ")[1] ? top.what.split(", ")[1].charAt(0).toUpperCase() + top.what.split(", ")[1].slice(1) + ", now at " : "Now at "}${top.v.toLocaleString("en-US", { maximumFractionDigits: top.dp, minimumFractionDigits: top.dp })}`,
    say: `Today's number: ${Math.abs(top.c).toFixed(1)} percent. That is how far ${top.what.split(",")[0]} ${top.c > 0 ? "rose" : "fell"}, the biggest move on our board.` }
  : (() => { const st = stat(S[0]).stat; return st ? { big: st, label: "THE KEY FIGURE", line: shortT(S[0]), say: `Today's number: ${st}. It comes from our lead story: ${shortT(S[0])}.` } : null; })();
// The question: asked now, answered at the start of the next edition
const QF = path.join(ROOT, "data", "video-q.json");
let prevQ = null; try { prevQ = JSON.parse(await fs.readFile(QF, "utf8")); } catch {}
const QS = [["brent", "Brent crude", "dollars a barrel", 1], ["usdxaf", "the dollar", "CFA francs", 1], ["gold", "gold", "dollars an ounce", 0], ["eurusd", "the euro", "dollars", 3]];
let answer = null, question = null;
if (!WEEK && prevQ && prevQ.asked_at && Date.now() - new Date(prevQ.asked_at) < 30 * 36e5 && Date.now() - new Date(prevQ.asked_at) > 3 * 36e5) {
  const x = M[prevQ.id];
  if (x && isFinite(x.value)) {
    const up = x.value > prevQ.value, same = Math.abs(x.value - prevQ.value) < Math.pow(10, -prevQ.dp) / 2;
    const fmtv = (v) => v.toLocaleString("en-US", { maximumFractionDigits: prevQ.dp, minimumFractionDigits: prevQ.dp });
    answer = { q: `Will ${prevQ.name} be above ${fmtv(prevQ.value)} ${prevQ.unit}?`, a: same ? "UNCHANGED" : up ? "YES" : "NO", line: `${prevQ.name.charAt(0).toUpperCase() + prevQ.name.slice(1)} is at ${fmtv(x.value)} ${prevQ.unit}`,
      say: `The answer to last edition's question: would ${prevQ.name} be above ${fmtv(prevQ.value)} ${prevQ.unit}? ${same ? "It hasn't moved" : up ? "Yes" : "No"}: it is at ${fmtv(x.value)}.` };
  }
}
if (!WEEK) {
  const pick = QS.filter(([id]) => M[id] && isFinite(M[id].value));
  const dayN = Math.floor(Date.now() / 864e5) * 2 + (EVE0 ? 1 : 0);
  const q = pick.length ? pick[dayN % pick.length] : null;
  if (q) {
    const [id, name, unit, dp] = q, v = M[id].value, fmtv = v.toLocaleString("en-US", { maximumFractionDigits: dp, minimumFractionDigits: dp });
    question = { q: `Will ${name} be above ${fmtv} ${unit} ${nextEd}?`, name, unit, v: fmtv, when: nextEd.toUpperCase(),
      say: `And the question for ${nextEd}: will ${name} still be above ${fmtv} ${unit}? Make your call. The answer opens the next edition.` };
    if (false) await fs.writeFile(QF, JSON.stringify({ id, name, unit, dp, value: v, edition: B.edition, asked_at: new Date().toISOString() }) + "\n");
  }
}

// The report: a flowing script written by the AI (falls back to a fixed template)
const LOC = { lebanon: "Beirut, Lebanon", bev: "Consumer goods", cfo: "Finance", congo: "Brazzaville, Congo", cemac: "CEMAC region", africa: "Africa", worldwide: "World", tech: "Technology", markets: "Markets" };
const KICK = { lebanon: "LEBANON", bev: "FMCG", cfo: "TREASURY", congo: "CONGO", cemac: "CEMAC", africa: "AFRICA", worldwide: "WORLD", tech: "TECH", markets: "MARKETS" };
const LINKS = ["Now to the news", "Also this morning", "Meanwhile", "In the region", "Elsewhere", "In business", "In technology", "On the global stage", "And finally"];
// markets shut today (weekend or exchange holiday): the report says so, so a price that does not move is understood
const MKT_CLOSED = (() => { const d = new Date(), wd = d.getUTCDay(), md = d.toISOString().slice(5, 10); return md === "01-01" || md === "12-25" ? (wd === 0 || wd === 6 ? "weekend and the holiday" : "holiday") : wd === 0 || wd === 6 ? "weekend" : ""; })();
function fallbackScript() {
  return {
    intro: "",
    stories: S.map((s, i) => ({ text: `${s.breaking ? "Breaking news" : LINKS[i]} — ${clean(s.title)}. ${clean(s.detail)}${s.impact ? " " + sentence1(String(s.impact).replace(/^\s*(?:impact[^:]{0,30})\s*:\s*/i, "")) : ""}`, location: LOC[s.cat] || "" })),
    markets: mk.length ? `We start with the markets${MKT_CLOSED ? `, which are closed for the ${MKT_CLOSED}, so these are the last closing prices` : ""}: ${mk.join(", ")}.` : "",
    events: events.length ? `Looking ahead: ${events.map(e => e.say).join(". ")}.` : "",
    onthisday: otd ? `And on this day in ${otd.year}: ${otd.text}` : "",
    outro: "That's the report. Have a good day."
  };
}
async function aiScript() {
  const key = process.env.GEMINI_API_KEY; if (!key) return null;
  const facts = S.map((s, i) => `${i + 1}. [${s.breaking ? "BREAKING NEWS — open the report with it, calmly, as breaking news" : s.cat}] ${s.title} — ${clean(s.detail)}${s.facts ? "\n   ARTICLE: " + clean(s.facts).slice(0, 2500) : ""} (Why it matters: ${clean(s.impact)}) Source: ${s.source || "?"}`).join("\n");
  const prompt = `You are the scriptwriter of the ${WEEK ? "WEEK IN REVIEW edition (Friday evening: the five stories that mattered most this week, and what to watch next week)" : B.edition === "evening" ? "EVENING edition (a recap of today's news, said in the evening)" : "MORNING edition"} of a short TV business reportage for Rayan, a CFO in Brazzaville (Republic of Congo). Write the voice-over as one flowing report, calm and professional like a BBC or France 24 news package — NOT a numbered list. Link stories with natural transitions ("Meanwhile, in Brazzaville…", "Across the CEMAC region…", "On the global stage…"). Use only the facts below; do not invent numbers. Say numbers the way a presenter would ("eighteen point two billion CFA francs"). About ${WEEK ? "230-260" : "320-350"} words in total.

STORIES:\n${facts}
MARKETS${WEEK ? " (change over the week)" : ""}${MKT_CLOSED ? ` (MARKETS ARE CLOSED for the ${MKT_CLOSED}: say so in the markets sentence — these are the last closing prices)` : ""}: ${mk.join("; ")}
HEADLINES ABOUT THE MARKET MOVES (use ONLY these to explain why; if they don't explain it, leave that one empty):
${DRV.map(([id, name]) => `${name} (${dirw(M[id].change_pct).replace(/^, /, "") || "no change"}): ${(DH[id] || []).join(" | ") || "no headlines"}`).join("\n")}
COMING UP: ${events.map(e => e.say).join("; ") || "none"}
ON THIS DAY: ${otd ? otd.year + ": " + otd.text : "none"}

STRICT: for a story without ARTICLE text, say only what its title and description say; never add a figure, a cause or a market direction that is not written there.
Return ONLY JSON: {"intro": "${WEEK ? "one sentence on the week's big theme, no greeting" : "one short sentence saying we start with the markets, then the news, no greeting"}", "stories": [{"text": "${WEEK ? "40-48" : "42-52"} words for story 1, in 3 parts: WHAT happened; WHY it happened (the cause) and HOW it works (the mechanism, who does what, what changes concretely); and WHAT it means for business, prices or cash in Congo and CEMAC (or the region concerned). Take every fact from its ARTICLE text; if the article does not say why or how, say what is known and never invent", "n": the story's number as given (1 for story 1), "headline": "the story's headline in English, max 10 words, faithful to the facts, numbers in digits (2027, 23, 5%)", "tag": "the 1-2 words shown before a colon on screen: the country or institution the story is about (e.g. Congo, BEAC, China, Oil)", "hi": "the 2-5 word punch phrase shown after the colon, in red, from the facts only, numbers in digits, lowercase start unless a name (e.g. 2027 budget at 14 billion FCFA, debt bulletin published)", "location": "short place tag, e.g. Brazzaville, Congo", "broll": "2-4 word English search term for stock video footage of the THING the story is about, never people or portraits (e.g. oil tanker sea, oil pump field, bottling factory line, container port cranes, Beirut city street); a different scene for every story, no brand or person names", "why": "why it matters for business in Congo/CEMAC (or the region concerned), max 18 words, from the facts only", "fig": "the single most striking number in the story's facts, copied exactly with its unit (e.g. 35%, 50.24 BN FCFA), or empty"}, ... one per story, same order, ${S.length} items], "markets": "12-18 words, brisk, opening the report (start with We start with the markets), only the biggest moves", "why": {"eurusd": "one short clause, 6-11 words, why the euro moved, from the headlines only, or empty", "gold": "same for gold", "brent": "same for Brent crude"}, "events": "15-25 words", "onthisday": "one sentence, 15-25 words, starting \"And on this day in <year>\"", "outro": "short sign-off"}
Rules: never mention any person's name, never greet, and never mention a weekday or a date (the opening line is added separately).`;
  for (const model of [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"].filter(Boolean)) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", { method: "POST", signal: AbortSignal.timeout(180000),
        headers: { authorization: "Bearer " + key, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 5000, ...(/2\.0/.test(model) ? {} : { reasoning_effort: "low" }), messages: [{ role: "user", content: prompt }] }) });
      if (!r.ok) { console.log(`video ai ${model}: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`); continue; }
      const txt = (await r.json()).choices?.[0]?.message?.content || "";
      const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
      if (j.intro && Array.isArray(j.stories) && j.stories.length === S.length && j.stories.every(x => x.text)) return j;
      console.log(`video ai ${model}: incomplete JSON`);
    } catch (e) { console.log(`video ai ${model}: ${String(e.message).slice(0, 120)}`); }
  }
  return null;
}
const ai = await aiScript().catch(() => null);
const SC = ai || fallbackScript();
// Each AI story text must be about its own story (an AI that skips or reorders one would put the voice on the
// wrong pictures for every story after it): if a text shares too few words with its story, use the plain version
{ const FB = fallbackScript().stories, STOP = new Set("the a an of to in on for and or with by at from as is are was were be its it this that will has have after over into new says said".split(" "));
  const kw = (t) => new Set(String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9%]{3,}/g)?.filter(w => !STOP.has(w)) || []);
  SC.stories = S.map((st, i) => {
    const a = SC.stories && SC.stories[i]; if (!a || !a.text) return FB[i];
    const k1 = kw(st.title + " " + st.detail + " " + (st.facts || "")), k2 = kw(a.text); let hit = 0; for (const w of k2) if (k1.has(w)) hit++;
    const own = (+a.n === i + 1 && st.facts) || hit >= (String(st.detail || "").length > 40 ? Math.max(3, k2.size * 0.15) : Math.min(2, kw(st.title).size));   // a story with only a title shares fewer words
    const other = S.some((o, j) => { if (j === i) return false; const ko = kw(o.title); let h = 0; for (const w of kw(st.title)) if (ko.has(w)) h++; let h2 = 0; for (const w of ko) if (k2.has(w)) h2++; return h2 > hit + 2 && h2 >= 4; });
    if (!own || other) { console.log(`video: story ${i + 1} script did not match its story, using the plain text`); return { ...FB[i], broll: a.broll || "" }; }
    a.ok = true;
    return a;
  }); }
// the breaking story ends with what it means for markets (from the last settled prices; markets may be closed)
if (BREAK && SC.stories && SC.stories[0]) {
  const d = new Date(), wd = d.getUTCDay(), md = d.toISOString().slice(5, 10), hol = md >= "12-24" || md <= "01-04";
  const closed = wd === 0 || wd === 6 || ["01-01", "12-25"].includes(md), br = (B.markets || []).find(x => x.id === "brent");
  const last = br && isFinite(br.value) ? ` Brent last settled at ${(+br.value).toFixed(1)} dollars a barrel${isFinite(br.change_pct) && Math.abs(br.change_pct) >= 0.05 ? `, ${br.change_pct > 0 ? "up" : "down"} ${Math.abs(br.change_pct).toFixed(1)} percent on its last session` : ""}.` : "";
  const eff = `For markets, oil is the first thing to watch: tension around Iran and the Gulf usually pushes crude higher.${last}${closed ? ` Markets are closed for the ${hol ? "weekend and the holidays" : "weekend"}, so the real reaction will come when trading reopens.` : ""} For Congo, an oil exporter, dearer crude lifts state revenue, while fuel and import costs rise for businesses.`;
  SC.stories[0].text = clean(String(SC.stories[0].text || "").replace(/^(Now to the news|Also this morning)\s*[—-]\s*/i, "Breaking news — ")) + " " + eff;
}
if (MKT_CLOSED && SC.markets && !/closed/i.test(SC.markets)) SC.markets = `Markets are closed for the ${MKT_CLOSED}, so these are the last closing prices. ` + SC.markets;
const WHY = (SC.why && typeof SC.why === "object") ? SC.why : {};
const drivers = WEEK ? [] : DRV.map(([id, name]) => { const why = clean(WHY[id] || "").replace(/[.]+$/, ""); const x = M[id]; const c = x.change_pct;
  return why && why.split(/\s+/).length >= 4 ? { id, name: name.charAt(0).toUpperCase() + name.slice(1), why, value: x.value, chg: isFinite(c) ? c : null, label: { eurusd: "EUR / USD", gold: "GOLD ($/oz)", brent: "BRENT ($/bbl)" }[id], fmt: { eurusd: "{:.3f}", gold: "{:,.0f}", brent: "{:.1f}" }[id], dirw: !isFinite(c) || Math.abs(c) < 0.05 ? "held steady" : c > 0 ? `rose ${Math.abs(c).toFixed(1)} percent` : `fell ${Math.abs(c).toFixed(1)} percent` } : null; }).filter(Boolean);
// Fixed opening line: the day comes from the calendar, never from the AI, and no names
{ const WD = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|rayan)\b/i;
  const keep = (t) => clean(t).split(/(?<=[.!?])\s+/).filter(x => x && !WD.test(x)).join(" ");
  const dm = when.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: tz });
  SC.intro = `${greet}. This is Business Desk${WEEK ? ", the week in review" : ""}, ${weekday} ${dm}. ${keep(SC.intro || "")}`.trim();
  SC.outro = keep(SC.outro || "") || (WEEK ? "That was the week. See you Monday." : B.edition === "evening" ? "That's the evening edition. Good night." : "That's the report. Have a good day."); }
// Fact check of the spoken text: a sentence that gives a market a direction opposite to today's data is removed
{ const MW = [["gold", /\bgold\b/i], ["brent", /\b(oil|brent|crude)\b/i], ["eurusd", /\beuro\b/i], ["silver", /\bsilver\b/i]];
  const UP = /\b(rose|rises|rising|gain\w*|climb\w*|jump\w*|higher|up|advanc\w*|rall\w*|firm\w*|held (a |its )?gains?)\b/i, DOWN = /\b(fell|falls|falling|drop\w*|declin\w*|lower|down|slid|slump\w*|loss(es)?|retreat\w*|held (a |its )?declines?)\b/i;
  const fix = (t, where) => clean(t).split(/(?<=[.!?])\s+/).filter(x => {
    for (const [id, re] of MW) { const c = M[id] && M[id].change_pct; if (!re.test(x) || !isFinite(c) || Math.abs(c) < 0.1) continue;
      if ((c > 0 && DOWN.test(x) && !UP.test(x)) || (c < 0 && UP.test(x) && !DOWN.test(x))) { console.log(`video: fact check removed (${where}, ${id} ${c > 0 ? "up" : "down"} today): ${x.slice(0, 90)}`); return false; } }
    return true; }).join(" ");
  SC.intro = fix(SC.intro || "", "intro");
  (SC.stories || []).forEach((st, i) => { if (st && st.text && !(S[i] && String(S[i].facts || "").length >= 300)) st.text = fix(st.text, "story " + (i + 1)) || st.text; });
}
console.log("video: script by " + (ai ? "AI" : "template"));
// Order: opening, markets (with the number of the day and last edition's answer), the news, the week ahead,
// on this day, then the question for the next edition
const segs = [
  { kind: "intro", say: SC.intro },
  ...(tiles.length && SC.markets ? [{ kind: "markets", closed: !!MKT_CLOSED, tiles, chart, chart_label: "USD / XAF · last 30 days", chart_last: usd ? usd.value.toFixed(1) : "", say: clean(SC.markets) }] : []),
  ...(OILS.length ? [{ kind: "oils", oils: OILS, say: oilSay }] : []),
  ...S.map((s, i) => ({ kind: "story", i, title: (SC.stories[i] && SC.stories[i].ok && clean(SC.stories[i].headline || "").slice(0, 110)) || clean(s.title), source: s.source || "", kicker: s.breaking ? "BREAKING NEWS" : (KICK[s.cat] || String(s.cat || "").toUpperCase()), breaking: !!s.breaking, location: clean(SC.stories[i].location) || LOC[s.cat] || "",
    section: !!s.section, ...(SC.stories[i] && SC.stories[i].ok && SC.stories[i].tag && SC.stories[i].hi ? { tag: clean(SC.stories[i].tag).slice(0, 24), hi: clean(SC.stories[i].hi).slice(0, 48) } : {}), img: s.img || "", url: s.url || "", broll: clean((SC.stories[i] && SC.stories[i].broll) || ""), cat: s.cat, ...figOf(s, SC.stories[i]), whyOff: (SC.stories[i] && SC.stories[i].ok && clean(SC.stories[i].why || "").slice(0, 170)) || sentence1(String(s.impact || "").replace(/^\s*(?:impact[^:]{0,30})\s*:\s*/i, "")).slice(0, 170), say: clean(SC.stories[i].text) })),
  ...(events.length && SC.events ? [{ kind: "events", events, say: clean(SC.events) }] : []),
  ...(otd && !WEEK ? [{ kind: "otd", year: String(otd.year), text: otd.text, img: otd.img, say: clean(SC.onthisday) || `And on this day in ${otd.year}: ${otd.text}` }] : []),
  { kind: "outro", say: clean(SC.outro) || "That's the report." }
];
const tickerText = () => tiles.map(m => `${m.label} ${pyfmt(m.fmt, m.value)}${m.chg == null ? "" : (m.chg >= 0 ? "  ▲ +" : "  ▼ ") + m.chg.toFixed(1) + "%"}`);
const pyfmt = (f, v) => f.includes(",.0f") ? Math.round(v).toLocaleString("en-US") : v.toFixed(+(f.match(/\.(\d)f/) || [0, 1])[1]);

// Narration with word timings
const FAKE = process.env.BD_FAKE_TTS;
const { MsEdgeTTS, OUTPUT_FORMAT } = FAKE ? {} : await import("msedge-tts");
async function speak(text, file, vo = { voice: "en-GB-RyanNeural", rate: "+4%", pitch: "+0Hz" }) {
  // Intonation: each sentence is voiced on its own with a different pitch and pace, then joined with a short breath
  const sents = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (!FAKE && sents.length > 1) try {
    const PV = [["+4%", "-2%"], ["-2%", "+4%"], ["+2%", "+1%"], ["-3%", "+6%"], ["+3%", "-1%"]];
    const parts = [], all = []; let off = 0;
    for (const [k, x] of sents.entries()) {
      const f = `${file}.${k}.mp3`, w = `${file}.${k}.wav`;
      const pr = (a, b) => `${(parseFloat(a) + parseFloat(b)) >= 0 ? "+" : ""}${parseFloat(a) + parseFloat(b)}${a.replace(/[-+\d.]/g, "")}`;
      const got = await speak1(x, f, { ...vo, pitch: pr(vo.pitch === "+0Hz" ? "+0%" : "+0%", PV[k % 5][0]), rate: pr(vo.rate, PV[k % 5][1]) });
      ff(["-i", f, "-ac", "1", "-ar", "24000", "-af", "apad=pad_dur=0.2", "-c:a", "pcm_s16le", w]);
      for (const g of got) all.push({ ...g, t: g.t + off });
      off += dur(w); parts.push(w);
    }
    ff([...parts.flatMap(w => ["-i", w]), "-filter_complex", parts.map((_, k) => `[${k}:a]`).join("") + `concat=n=${parts.length}:v=0:a=1[a]`, "-map", "[a]", "-c:a", "libmp3lame", "-b:a", "64k", file]);
    return all;
  } catch (e) { console.log("tts per sentence: " + e.message.slice(0, 80)); }
  for (const v of [vo, { voice: "en-GB-RyanNeural", rate: "+4%", pitch: "+0Hz" }]) {
    try { return await speak1(text, file, v); } catch (e) { console.log(`tts ${v.voice} ${v.rate} ${v.pitch}: ${e.message.slice(0, 80)}`); }
  }
  throw new Error("tts failed");
}
async function speak1(text, file, vo) {
  if (FAKE) { ff(["-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", String((text.split(/\s+/).length / 2.8).toFixed(2)), "-c:a", "libmp3lame", file]); return []; }
  const tts = new MsEdgeTTS();
  try { await tts.setMetadata(vo.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true }); }
  catch { await tts.setMetadata("en-GB-RyanNeural", OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true }); }
  // Intonation: each sentence gets its own pitch and pace, with a short breath between sentences
  let body = text.replace(/[<>&]/g, " ");
  if (vo.ssml) {
    const sents = body.split(/(?<=[.!?])\s+/).filter(Boolean);
    const PV = [["+5%", "-3%"], ["-2%", "+4%"], ["+2%", "+0%"], ["-3%", "+6%"], ["+3%", "-1%"]];
    body = sents.map((x, k) => `<prosody pitch="${PV[k % PV.length][0]}" rate="${PV[k % PV.length][1]}">${x}</prosody>`).join(' <break time="220ms"/> ');
  }
  const { audioStream, metadataStream } = tts.toStream(body, { rate: vo.rate, pitch: vo.pitch });
  const chunks = [], meta = [];
  if (metadataStream) metadataStream.on("data", c => meta.push(c.toString()));
  await new Promise((res, rej) => { audioStream.on("data", c => chunks.push(c)); audioStream.on("end", res); audioStream.on("close", res); audioStream.on("error", rej); setTimeout(() => rej(new Error("tts timeout")), 45000); });
  tts.close();
  const b = Buffer.concat(chunks); if (b.length < 2000) throw new Error("tts too short");
  await fs.writeFile(file, b);
  const words = [];
  for (const m of meta) {
    for (const part of m.split(/(?<=\})\s*(?=\{"Metadata")/)) {
      try { for (const x of JSON.parse(part).Metadata || []) if (x.Type === "WordBoundary") words.push({ t: x.Data.Offset / 1e7, d: x.Data.Duration / 1e7, w: x.Data.text.Text }); } catch {}
    }
  }
  return words;
}
function timings(text, got, d) {
  const toks = text.split(/\s+/).filter(Boolean);
  if (got.length && got.length === toks.length) return got.map((g, k) => ({ ...g, w: toks[k] }));   // keep punctuation
  if (got.length >= toks.length * 0.6) return got;
  const lens = toks.map(t => t.length + 2), sum = lens.reduce((a, b) => a + b, 0); let acc = 0;   // estimate
  return toks.map((w, k) => { const t = (acc / sum) * (d - 0.2); acc += lens[k]; return { t, d: (lens[k] / sum) * d, w }; });
}
function groups(words) {   // subtitle lines: up to ~60 characters, breaking at sentence ends
  const out = []; let a = 0, len = 0;
  for (let k = 0; k < words.length; k++) {
    len += words[k].w.length + 1;
    const end = /[.!?]$/.test(words[k].w), comma = /[,;:—]$/.test(words[k].w);
    if (len > 62 || (end && len > 12) || (comma && len > 40) || k === words.length - 1) { out.push([a, k]); a = k + 1; len = 0; }
  }
  return out;
}
// Voices: a warm anchor for the desk, two reporters taking turns on the stories (like a real bulletin),
// each line delivered a little differently so it never sounds flat
const ANCHOR = "en-US-GuyNeural", REP = ["en-GB-SoniaNeural", "en-US-ChristopherNeural"];
function VOICE(s) {
  if (s.kind === "story") { const r = s.i % 2; return { voice: REP[r], rate: ["+6%", "+3%", "+8%", "+4%", "+5%"][s.i % 5], pitch: ["+2Hz", "-1Hz", "+3Hz", "+0Hz", "+1Hz"][s.i % 5] }; }
  if (s.kind === "intro") return { voice: ANCHOR, rate: "+8%", pitch: "+3Hz" };
  if (s.kind === "markets" || s.kind === "drivers" || s.kind === "oils") return { voice: ANCHOR, rate: "+13%", pitch: "+1Hz" };
  if (s.kind === "outro") return { voice: ANCHOR, rate: "+2%", pitch: "-1Hz" };
  return { voice: ANCHOR, rate: "+5%", pitch: "+0Hz" };
}
let timed = 0;
async function voice(s, k) {
  const mp3 = path.join(OUT, `a${k}.mp3`);
  const got = await speak(s.say, mp3, VOICE(s));
  // Decode to PCM and measure the real length: the probed length of a headerless MP3 stream is only an
  // estimate from its bitrate, and a small error on each of ~14 clips added up to a growing voice/picture drift
  s.mp3 = path.join(OUT, `a${k}.wav`);
  ff(["-i", mp3, "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", s.mp3]);
  const d = dur(s.mp3);
  s.words = timings(s.say, got, d); s.groups = groups(s.words);
  s.dur = Math.ceil((d + (s.kind === "outro" ? 1.2 : 0.35)) * 25) / 25;   // whole video frames (25 fps), so cuts land exactly on a frame
  return got.length > 0;
}
for (const [k, s] of segs.entries()) if (await voice(s, k)) timed++;
// Keep it to about a minute: the longest stories lose their extra sentence until it fits
const LIMIT = WEEK ? 160 : 165, sum = () => segs.reduce((a, s) => a + s.dur, 0);
// over time: drop "on this day" first, then trim the longest stories by a sentence at a time (never to a bare headline)
if (sum() > LIMIT) { const k = segs.findIndex(s => s.kind === "otd"); if (k >= 0) segs.splice(k, 1); }
while (sum() > LIMIT) {
  const st = segs.filter(s => s.kind === "story" && s.say.split(/(?<=[.!?])\s+/).length > 1).sort((a, b) => b.dur - a.dur)[0];
  if (!st) break;
  st.say = st.say.split(/(?<=[.!?])\s+/).slice(0, -1).join(" ");
  await voice(st, segs.indexOf(st));
}
while (sum() > LIMIT) {
  const st = segs.filter(s => s.kind === "story" && !s.short).sort((a, b) => b.dur - a.dur)[0];
  if (!st) break;
  st.short = true; st.say = `${st.title}.`;
  await voice(st, segs.indexOf(st));
}
// "Why the moves": each card lights up when the voice reaches it
for (const sg of segs.filter(x => x.kind === "drivers")) {
  let from = 0;
  for (const d of sg.drivers) {
    const key = d.name.toLowerCase().split(/\s+/).pop();
    const k = (sg.words || []).findIndex((w, j) => j >= from && String(w.w).toLowerCase().replace(/[^a-z]/g, "") === key.replace(/[^a-z]/g, ""));
    if (k >= 0) { d.at = sg.words[k].t; from = k + 1; }
  }
}
const total = sum();

// Story photos: the image itself (as a browser from the article's site would ask for it), else the article page's own
// share image (og:image / twitter:image), else the first large image of the page
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
async function grab(u, ref) {
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { "user-agent": UA, accept: "image/avif,image/webp,image/*,*/*;q=0.8", ...(ref ? { referer: ref } : {}) } });
    if (!r.ok || !/image\//.test(r.headers.get("content-type") || "image/")) return null;
    const b = Buffer.from(await r.arrayBuffer()); return b.length > 8000 ? b : null;
  } catch { return null; }
}
const BROLL = { congo: "Brazzaville city", cemac: "Central Africa city traffic", bev: "bottling factory line", tech: "data center servers", cfo: "stock market screens", lebanon: "Beirut city", africa: "African port containers", worldwide: "world city skyline", fmcg: "supermarket shelves", pet: "plastic bottle production" };
const MARKET_RE = /\b(oil|crude|brent|wti|opec|gas|lng|pétrole|petrole|brut|gold|or\b|copper|cuivre|cocoa|cacao|coffee|café|wheat|blé|sugar|sucre|palm|palme|soy|soja|sunflower|tournesol|commodit|matières premières|freight|fret|tanker|pétrolier|barrel|baril|price|prix|tarif)/i;
const USED_IMG = new Set(), USED_CLIP = new Set(), USED_SRC = new Set();
const sig = (b) => b.length + ":" + b.subarray(0, 64).toString("hex");
async function commonsPhoto(q) {
  if (!q || FAKE) return null;
  try {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=10&gsrsearch=${encodeURIComponent("filetype:bitmap " + q)}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280`;
    const r = await (await fetch(u, { headers: { "user-agent": "BusinessDesk/1.0 (personal news app)" }, signal: AbortSignal.timeout(15000) })).json();
    for (const p of Object.values((r.query && r.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0))) {
      const ii = (p.imageinfo || [])[0]; if (!ii || ii.width < 900 || ii.width < ii.height || !/jpeg|png/.test(ii.mime || "") || USED_SRC.has(ii.url) || /portrait|minister|ministre|president|président|official photo|headshot|meeting|conference|sommet|summit/i.test(p.title || "")) continue; USED_SRC.add(ii.url);
      const res = await fetch(ii.thumburl || ii.url, { headers: { "user-agent": "BusinessDesk/1.0 (personal news app)" }, signal: AbortSignal.timeout(20000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    }
  } catch {}
  return null;
}
async function getPhoto(img, url) {
  let ref = ""; try { ref = url ? new URL(url).origin + "/" : ""; } catch {}
  if (img) { const b = await grab(img, ref) || await grab(img, ""); if (b) return b; }
  if (!url) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow" });
    if (!r.ok) return null;
    const html = (await r.text()).slice(0, 400000);
    const cands = [...html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]*>/gi)].map(m => (m[0].match(/content=["']([^"']+)["']/i) || [])[1])
      .concat([...html.matchAll(/<img[^>]+src=["']([^"']+\.(?:jpe?g|webp|png)[^"']*)["']/gi)].map(m => m[1]).slice(0, 4)).filter(Boolean);
    for (const c of cands) { let u2; try { u2 = new URL(c.replace(/&amp;/g, "&"), r.url).href; } catch { continue; } if (/logo|icon|sprite|avatar|placeholder/i.test(u2)) continue; const b = await grab(u2, new URL(r.url).origin + "/"); if (b) return b; }
  } catch {}
  return null;
}
for (const [k, s] of segs.entries()) {
  if (s.kind === "cold") continue;
  if (!["story", "otd"].includes(s.kind) || !(s.img || s.url)) continue;
  // a market or commodity story shows the thing itself (oil, tankers, fields, ports), never the article's photo of a person
  const thing = s.kind === "story" && MARKET_RE.test(s.title + " " + (s.broll || ""));
  let buf = thing ? null : await getPhoto(s.img, s.url);
  if (buf && USED_IMG.has(sig(buf))) buf = null;
  if (!buf && s.kind === "story") for (const q of [s.broll, BROLL[s.cat], s.title].filter(Boolean)) { buf = await commonsPhoto(q); if (buf) break; }   // every story gets a picture, each a different one
  if (buf) USED_IMG.add(sig(buf));
  if (buf) { s.img = path.join(OUT, `img${k}`); await fs.writeFile(s.img, buf); } else s.img = "";
}

// Living footage for each story: a short real video clip (Pexels with PEXELS_KEY, else Wikimedia Commons)
async function clipFor(q, k) {
  const out = path.join(OUT, `clip${k}.mp4`);
  const save = async (u) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(40000), headers: { "user-agent": "BusinessDesk/1.0 (personal news app)" } }); if (!r.ok) return false; const b = Buffer.from(await r.arrayBuffer()); if (b.length < 150000 || b.length > 60e6) return false; await fs.writeFile(out + ".src", b); ff(["-i", out + ".src", "-t", "14", "-an", "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,fps=25", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", out]); return true; } catch { return false; } };
  if (process.env.PEXELS_KEY) try {
    const r = await (await fetch(`https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&orientation=landscape&size=medium&per_page=8`, { headers: { Authorization: process.env.PEXELS_KEY }, signal: AbortSignal.timeout(15000) })).json();
    for (const v of (r.videos || []).filter(v => v.duration >= 5)) {
      const f = (v.video_files || []).filter(f => f.width >= 960 && f.width <= 1920 && /mp4/.test(f.file_type)).sort((a, b) => Math.abs(a.width - 1280) - Math.abs(b.width - 1280))[0];
      if (f && !USED_CLIP.has(v.id) && await save(f.link)) { USED_CLIP.add(v.id); return out; }
    }
  } catch {}
  try {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent("filetype:video " + q)}&prop=videoinfo&viprop=url|derivatives|size`;
    const r = await (await fetch(u, { headers: { "user-agent": "BusinessDesk/1.0 (personal news app)" }, signal: AbortSignal.timeout(15000) })).json();
    for (const p of Object.values((r.query && r.query.pages) || {})) {
      const vi = (p.videoinfo || [])[0]; if (!vi || (vi.duration && vi.duration < 5)) continue;
      const d = (vi.derivatives || []).filter(x => /720p|480p/.test(x.transcodekey || "")).sort((a, b) => (/720p/.test(b.transcodekey) ? 1 : 0) - (/720p/.test(a.transcodekey) ? 1 : 0))[0];
      if (d && !USED_CLIP.has(p.title) && await save(d.src)) { USED_CLIP.add(p.title); return out; }
    }
  } catch {}
  return "";
}
if ((!FAKE || process.env.BD_CLIPS) && process.env.BD_TV) {   // live clips are only used by the 16:9 TV layout
  let got = 0;
  for (const [k, s] of segs.entries()) {
    if (s.kind !== "story") continue;
    for (const q of [s.broll, BROLL[s.cat]].filter(Boolean)) { s.clip = await clipFor(q, k); if (s.clip) { got++; break; } }
  }
  console.log(`video: ${got} live clips`);
}
// Cold open reuses the first story photos
{ const c = segs.find(x => x.kind === "cold"); if (c) { const st = segs.filter(x => x.kind === "story"); c.tease.forEach((x, k) => { x.img = st[k] && st[k].img && !/^https?:/.test(st[k].img) ? st[k].img : ""; }); } }
// Render frames, then add the narration
const EVE = B.edition === "evening";
const plan = { edition_label: WEEK ? "WEEK IN REVIEW" : EVE ? "EVENING EDITION" : "MORNING EDITION", time_label: WEEK ? "FRIDAY EVENING" : EVE ? "19:30 BRAZZAVILLE" : "08:30 BRAZZAVILLE", next: WEEK ? "Back Monday at 08:30" : EVE ? "Back tomorrow at 08:30" : "Back tonight at 19:30", fonts: { bold: fontFile(true), regular: fontFile(false) }, day, day_short: dayShort, n: S.length, teasers: S.slice(0, 3).map(x => clean(x.short || x.title).replace(/[.]+$/, "")).filter(Boolean), ticker: tickerText(), segments: segs.map(({ mp3, ...x }) => x) };
await fs.writeFile(path.join(OUT, "plan.json"), JSON.stringify(plan));
// remember the video's stories, so no later edition (morning, evening, next days) repeats them
if (!process.env.BD_FAKE_TTS && !process.env.BD_TRIAL) { try { const now = new Date().toISOString(), mine = S.map(x => ({ title: x.title, url: x.url || "", ed: "video-" + now.slice(0, 13), at: now }));
  await fs.writeFile(path.join(ROOT, "data", "shown.json"), JSON.stringify([...SHOWN.filter(x => Date.now() - new Date(x.at) < 4 * 864e5), ...mine], null, 1)); } catch (e) { console.log("shown: " + e.message); } }
execFileSync("python3", [path.join(ROOT, "scripts", process.env.BD_TV ? "render_tv.py" : "render_fort.py"), path.join(OUT, "plan.json"), path.join(OUT, "video.mp4"), path.join(OUT, "music.wav")], { stdio: ["ignore", "inherit", "inherit"] });
const ains = segs.flatMap(s => ["-i", s.mp3]);
const n = segs.length;
// each voice clip is padded AND trimmed to exactly its segment's length, so no error can carry into the next one
const af = segs.map((s, k) => `[${k}:a]aresample=44100,apad=whole_dur=${s.dur},atrim=end=${s.dur},asetpts=N/SR/TB[a${k}]`).join(";") + ";" + segs.map((s, k) => `[a${k}]`).join("") + `concat=n=${n}:v=0:a=1,volume=1.6[voice];` +
  `[${n}:a]aresample=44100,volume=0.22[music];[voice][music]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]`;
ff([...ains, "-i", path.join(OUT, "music.wav"), "-filter_complex", af, "-map", "[a]", "-c:a", "aac", "-b:a", "128k", path.join(OUT, "audio.m4a")]);
ff(["-i", path.join(OUT, "video.mp4"), "-i", path.join(OUT, "audio.m4a"), "-map", "0:v", "-map", "1:a", "-c", "copy", "-t", total.toFixed(2), "-movflags", "+faststart", path.join(OUT, "brief.mp4")]);

// jsDelivr (the app's video host) refuses files over 20 MB: re-encode to fit when needed
{ const f = path.join(OUT, "brief.mp4"); if ((await fs.stat(f)).size > 18.5 * 1048576) { const d = dur(f), vb = Math.floor((17 * 8 * 1048576 / d - 140000) / 1000);
    ff(["-i", f, "-c:v", "libx264", "-preset", "veryfast", "-b:v", vb + "k", "-maxrate", vb + "k", "-bufsize", 2 * vb + "k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", f + ".s.mp4"]);
    await fs.rename(f + ".s.mp4", f); } }
const size = (await fs.stat(path.join(OUT, "brief.mp4"))).size;
console.log(`video: ${Math.round(total)} s, ${(size / 1048576).toFixed(1)} MB, ${segs.filter(s => s.kind === "story" && s.img).length} photos, word timing ${timed}/${segs.length}`);
