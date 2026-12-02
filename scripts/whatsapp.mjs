// Business Desk — the Morning Brief on WhatsApp (CallMeBot free personal API).
// Needs two GitHub secrets: WA_PHONE (your WhatsApp number with country code, e.g. +242061234567)
// and WA_APIKEY (the key CallMeBot sends you after activation).
//   node scripts/whatsapp.mjs           → send the morning edition once, from 05:40 Brazzaville
//   node scripts/whatsapp.mjs --failed  → tell WhatsApp the morning build failed and will retry
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PHONE = (process.env.WA_PHONE || "").replace(/[^\d+]/g, ""), KEY = process.env.WA_APIKEY;
if (!PHONE || !KEY) { console.log("whatsapp: not set up (WA_PHONE / WA_APIKEY secrets missing)"); process.exit(0); }
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, "config.json"), "utf8"));
const W = cfg.whatsapp || {}, lang = W.lang || "en", APP = cfg.app_url || "https://ftounir-dev.github.io/business-desk/";
const STATE = path.join(ROOT, "data", "wa.json");
let st = {}; try { st = JSON.parse(await fs.readFile(STATE, "utf8")); } catch {}

async function send(text) {
  const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(PHONE)}&apikey=${encodeURIComponent(KEY)}&text=${encodeURIComponent(text)}`;
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) }), t = await r.text();
      if (r.ok && !/error|invalid|not (allowed|activated)/i.test(t.replace(/<[^>]+>/g, " ").slice(0, 600))) return true;
      console.log(`whatsapp: attempt ${a + 1} refused (${r.status})`);
    } catch (e) { console.log(`whatsapp: attempt ${a + 1} failed: ${e.message}`); }
    await new Promise(r => setTimeout(r, 8000));
  }
  return false;
}

const now = new Date(), m = now.getUTCHours() * 60 + now.getUTCMinutes(), today = now.toISOString().slice(0, 10);
if (process.argv.includes("--failed")) {
  if (m >= 4 * 60 + 40 && m < 7 * 60 && st.failed !== today && st.sentDay !== today) {
    if (await send("⚠️ *Business Desk*\nThis morning's brief is delayed. It will retry automatically and arrive here shortly.")) { st.failed = today; console.log("whatsapp: delay notice sent"); }
  }
} else {
  const B = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
  const S = (B.summary && (B.summary[lang] || B.summary.en)) || [], fresh = B.summary_at && Date.now() - new Date(B.summary_at) < 8 * 36e5;
  // Morning edition only, once a day, not before 05:40 Brazzaville (04:40 UTC) and not after noon
  if (B.edition === "morning" && fresh && S.length && st.sentDay !== today && m >= 4 * 60 + 40 && m < 11 * 60) {
    const L = (e, f) => lang === "fr" ? f : e, cut = (s, n) => (s = String(s || "").trim()).length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s;
    const day = new Date(B.summary_at).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Brazzaville" });
    const tk = B.takeaway && (B.takeaway[lang] || B.takeaway.en);
    const mins = B.podcast && B.podcast.audio_secs ? Math.max(1, Math.round((B.podcast.audio_secs[lang] || B.podcast.audio_secs.en || 0) / 60)) : null;
    const items = S.slice(0, 5).map((x, k) => `*${k + 1}. ${cut(x.title, 110)}*\n${cut(x.detail, 170)}`).join("\n\n");
    const text = [`☀️ *${L("Morning Brief", "Morning Brief")}* · ${day}`, tk ? `_${cut(tk, 220)}_` : "", items,
      mins ? `🎧 ${L(`Listen (${mins} min)`, `Écouter (${mins} min)`)}: ${APP}#listen` : "",
      `📱 ${L(`All ${S.length} stories and Today's 15`, `Les ${S.length} sujets et les 15 du jour`)}: ${APP}`].filter(Boolean).join("\n\n");
    if (await send(text.slice(0, 3500))) { st.sentDay = today; st.sentAt = now.toISOString(); console.log(`whatsapp: morning brief sent (${text.length} chars)`); }
    else console.log("whatsapp: could not send, will retry next run");
  } else console.log("whatsapp: nothing to send now");
}
await fs.writeFile(STATE, JSON.stringify(st) + "\n");
