// Analyst notes for the news: for every story shown (up to 10 per section), "what happened", "why it matters" for
// businesses in Congo and the CEMAC, and "what to watch". Written by AI from the story's own headline and summary only;
// any figure not found in them is refused. Notes are kept per link, so each story is written once.
import fs from "node:fs";
import { placeOf } from "./rules.mjs";

const B = JSON.parse(fs.readFileSync("data/brief.json", "utf8"));
const T0 = Date.now(), BUDGET = +(process.env.NOTES_BUDGET_MS || 240e3), left = () => BUDGET - (Date.now() - T0);
const log = (...a) => console.log("notes:", ...a);
const V = 2;

const CS = [process.env.GEMINI_API_KEY && { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: process.env.GEMINI_API_KEY, models: [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest"] },
  process.env.GROQ_API_KEY && { url: "https://api.groq.com/openai/v1/chat/completions", key: process.env.GROQ_API_KEY, models: [process.env.GROQ_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b"] }].filter(Boolean);
const DEAD = new Set();
async function llm(prompt, maxTokens = 3500) {
  if (process.env.ANTHROPIC_API_KEY) {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(Math.min(120e3, left())),
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }) });
    if (r.ok) return (await r.json()).content?.map(c => c.text || "").join("");
  }
  let last = "no AI key";
  for (const C of CS) for (const model of C.models.filter(Boolean)) {
    if (DEAD.has(model) || left() < 20e3) continue;
    try {
      const r = await fetch(C.url, { method: "POST", signal: AbortSignal.timeout(Math.min(120e3, left())), headers: { authorization: "Bearer " + C.key, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }) });
      if (r.ok) { const t = (await r.json()).choices?.[0]?.message?.content || ""; if (t) return t; }
      const body = r.ok ? "" : await r.text().catch(() => ""); last = model + " " + r.status;
      if (r.status === 404 || r.status === 429 && /quota|per day|RPD|TPD/i.test(body)) { DEAD.add(model); log(`${model} skipped (${r.status})`); }
      else if (r.status === 429) await new Promise(res => setTimeout(res, 8000));
    } catch (e) { last = model + " " + e.message; }
  }
  throw new Error(last);
}

// figures: every number the note writes must be in the story's own text
const nums = t => (String(t || "").match(/\d{1,3}(?:[,\u202f\u00a0 ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g) || []).map(n => parseFloat(n.replace(/[\u202f\u00a0 ]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".")));
const unsupported = (t, src) => { const have = nums(src); return nums(t).filter(v => isFinite(v) && !(v < 10 && Number.isInteger(v)) && !(v >= 1990 && v <= 2035) && !have.some(h => Math.abs(h - v) <= Math.max(0.01, Math.abs(v) * 0.01))); };
const BAD = /\b(ITE|the company|your company|our company|we |notre entreprise|votre entreprise|l'entreprise)\b|\b(may|might|could) (possibly )?lead to (uncertainty|volatility)\b|it remains to be seen|reste à voir/i;

const SEC_NAME = { congo: "Congo (Republic of Congo)", official: "Congo (official notices)", lebanon: "Lebanon", diaspora: "Lebanese business people in Africa", africa: "Africa and the CEMAC", industry: "FMCG, beverages, food inputs and packaging", worldwide: "World news", markets: "Economy", finance: "Finance (treasury, banks, credit, rates)", accounting: "Accounting and IFRS", tech: "Technology for business", ideas: "Ideas and analysis" };


/* models sometimes wrap JSON in prose, add trailing commas or a second object: take the first balanced object and clean it */
function looseJSON(t) { t = String(t).replace(/```(?:json)?/g, ""); const a = t.indexOf("{"); if (a < 0) throw new Error("no JSON");
  let d = 0, q = false, esc = false, e = -1; for (let i = a; i < t.length; i++) { const c = t[i]; if (q) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') q = false; continue; }
    if (c === '"') q = true; else if (c === "{") d++; else if (c === "}" && --d === 0) { e = i; break; } }
  let j = t.slice(a, e < 0 ? t.lastIndexOf("}") + 1 : e + 1); try { return JSON.parse(j); } catch {}
  j = j.replace(/,\s*([}\]])/g, "$1").replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":').replace(/[\u201c\u201d]/g, '\\"'); return JSON.parse(j); }
let CACHE = {}; try { CACHE = JSON.parse(fs.readFileSync("data/notes.json", "utf8")); } catch {}
const txtOf = h => `${(h.t && h.t.en) || h.title}${((h.d && h.d.en) || h.desc) ? " — " + ((h.d && h.d.en) || h.desc) : ""}`;
// the stories the app shows: per section, in order, up to 10
const bySec = {};
for (const h of B.news || []) { const c = placeOf(h); (bySec[c] = bySec[c] || []).push(h); }
let done = 0, refused = 0, kept = 0;
for (const [sec, list] of Object.entries(bySec)) {
  const todo = [];
  for (const h of list.slice(0, 12)) { const c = CACHE[h.url]; if (c && c.v === V) { h.note = c.note; kept++; } else todo.push(h); }
  for (let i = 0; i < todo.length && left() > 30e3; i += 6) {
    const chunk = todo.slice(i, i + 6);
    const GUIDE = { lebanon: "For Lebanon stories, 'why' is about what it means for Lebanon's economy, banks and depositors, the Lebanese pound, security and Lebanese businesses (including Lebanese-owned businesses in Africa) — do NOT stretch it to the CEMAC.", diaspora: "'why' is about what it means for Lebanese-owned businesses and business people in Africa.", ideas: "'why' is the practical lesson for a finance director in a manufacturing business.", accounting: "'why' is what changes in financial statements, reporting or audit work, and for SYSCOHADA/IFRS reporters." }[sec] || "'why' is what it means for businesses in Congo and the CEMAC.";
    const prompt = `You write short analyst notes for the finance director (CFO) of a food and beverage manufacturer in Brazzaville, Republic of Congo. Section: ${SEC_NAME[sec] || sec}.
Facts you must reason with (do not quote them as news): the Republic of Congo is an oil EXPORTER — oil pays for most of the state budget, so lower oil prices cut state revenue (risk of payment delays and arrears) while higher oil prices help public finances; pump prices in Congo are set by the state, so world oil moves reach local fuel prices only slowly, but freight, plastics and PET (made from oil) follow them. The franc CFA (XAF) is pegged to the euro at 655.957, so a weaker euro against the dollar makes every dollar-priced import (sugar, edible oils, PET, packaging, machinery) dearer in XAF. The BEAC sets interest rates and exchange controls for the CEMAC; COBAC supervises banks.
${GUIDE}
For each story below write, in English AND French:
- "happened": one sentence saying what happened, using ONLY facts in the story text.
- "why": one or two sentences on why it matters for businesses in Congo and the CEMAC (costs, prices, demand, financing, currency, taxes, rules, security, supply). Be concrete and practical. If the link to Congo/CEMAC business is weak, say what it signals in one sentence. Never invent facts, figures, dates or names that are not in the story text.
- "watch": one short, concrete thing to watch next (a decision, a publication, a price, a vote), without inventing dates.
Never name any company as "the company", never write "we" or "your". No generic filler ("it remains to be seen", "could lead to uncertainty").
Return ONLY JSON: {"items":[{"id":"s0","en":{"happened":"","why":"","watch":""},"fr":{"happened":"","why":"","watch":""}}]}
Stories:
${chunk.map((h, k) => `s${k}: ${txtOf(h)} (source: ${h.source || ""})`).join("\n")}`;
    let J = null;
    try { J = looseJSON(await llm(prompt)); } catch (e) { try { J = looseJSON(await llm(prompt + "\n\nReturn ONLY valid JSON: double-quoted keys and strings, no comments, no trailing commas.")); } catch (e2) { log(`${sec}: ${e2.message.slice(0, 80)}`); break; } }
    for (const it of (J && J.items) || []) {
      const h = chunk[+String(it.id || "").replace(/\D/g, "")]; if (!h || !it.en || !it.fr) continue;
      const src = txtOf(h) + " " + h.title + " " + ((h.d && h.d.fr) || "");
      const all = ["happened", "why", "watch"].map(k => `${it.en[k] || ""} ${it.fr[k] || ""}`).join(" ");
      const un = unsupported(all, src);
      if (un.length || BAD.test(all) || !it.en.happened || !it.en.why) { refused++; log(`${sec}: note refused «${h.title.slice(0, 50)}» ${un.length ? "(figures not in the story: " + un.slice(0, 3).join(", ") + ")" : "(wording)"}`); continue; }
      const note = { en: { happened: it.en.happened, why: it.en.why, watch: it.en.watch || "" }, fr: { happened: it.fr.happened, why: it.fr.why, watch: it.fr.watch || "" } };
      h.note = note; CACHE[h.url] = { v: V, note, at: Date.now() }; done++;
    }
  }
}
// forget notes of stories no longer shown (keep 3 days)
const live = new Set((B.news || []).map(h => h.url));
for (const [u, c] of Object.entries(CACHE)) if (!live.has(u) && Date.now() - (c.at || 0) > 3 * 864e5) delete CACHE[u];
log(`${done} written, ${kept} kept, ${refused} refused`);
B.notes_at = new Date().toISOString();
fs.writeFileSync("data/brief.json", JSON.stringify(B, null, 1));
fs.writeFileSync("data/notes.json", JSON.stringify(CACHE));
