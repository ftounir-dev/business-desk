// Business Desk — the daily WhatsApp package, 08:30 Brazzaville (07:30 UTC), via Meta's WhatsApp Cloud API.
//   1. Top stories   2. Markets & events   3. The 1-minute video (narrated)   4. The full audio brief
// GitHub secrets: WA_TOKEN (permanent System User token), WA_PHONE_ID, WA_WABA_ID, WA_TO (your number).
// Meta only delivers business-started messages that use an approved template. Templates are submitted
// automatically; until Meta approves one, the same content goes out as a normal message, which WhatsApp
// delivers only if you wrote to the number in the last 24 hours.
//   node scripts/whatsapp.mjs           → the daily send (once a day, from 07:30 UTC), or a test on a manual run
//   node scripts/whatsapp.mjs --failed  → tell WhatsApp the morning build failed and will retry
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = (process.env.WA_TOKEN || "").trim(), PHONE_ID = (process.env.WA_PHONE_ID || "").trim(), WABA = (process.env.WA_WABA_ID || "").trim();
const TO = (process.env.WA_TO || "").replace(/\D/g, "");
if (!TOKEN || !PHONE_ID || !WABA || !TO) { console.log("whatsapp: not set up (WA_TOKEN / WA_PHONE_ID / WA_WABA_ID / WA_TO secrets missing)"); process.exit(0); }
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, "config.json"), "utf8"));
const APP = cfg.app_url || "https://ftounir-dev.github.io/business-desk/", G = "https://graph.facebook.com/v23.0";
const APP_ID = (cfg.whatsapp && cfg.whatsapp.app_id) || "";
const SEND_AT = 7 * 60 + 30, SEND_UNTIL = 11 * 60;   // 08:30 → 12:00 Brazzaville
const STATE = path.join(ROOT, "data", "wa.json");
let st = {}; try { st = JSON.parse(await fs.readFile(STATE, "utf8")); } catch {}
const NONCE = (await fs.readFile(path.join(ROOT, ".github", "run-now"), "utf8").catch(() => "")).trim();   // each touch = one test send
const now = new Date(); let m = now.getUTCHours() * 60 + now.getUTCMinutes(), today = now.toISOString().slice(0, 10);
const VIDEO = "/tmp/bd-video/brief.mp4", AUDIO = path.join(ROOT, "data", "brief-en.mp3");

const api = async (p, body) => {
  const r = await fetch(G + p, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(60000),
    headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.error_user_msg || j.error.message)) || "HTTP " + r.status);
  return j;
};
const msg = (o) => api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, ...o });

// The sending number must be registered with the Cloud API once (error #133010 otherwise)
async function ensureRegistered() {
  if (st.registered === PHONE_ID) return;
  const pin = String(parseInt(crypto.createHash("sha256").update("bd-wa-pin:" + PHONE_ID).digest("hex").slice(0, 8), 16) % 900000 + 100000);
  try { await api(`/${PHONE_ID}/register`, { messaging_product: "whatsapp", pin }); st.registered = PHONE_ID; console.log("whatsapp: number registered"); }
  catch (e) { console.log("whatsapp: register: " + e.message); }
}

// Media
async function uploadMedia(buf, type, name) {
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp"); fd.append("type", type);
  fd.append("file", new Blob([buf], { type }), name);
  const r = await fetch(`${G}/${PHONE_ID}/media`, { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body: fd, signal: AbortSignal.timeout(120000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error("media upload: " + ((j.error && j.error.message) || r.status));
  return j.id;
}
async function exampleHandle(buf, type, name) {   // a sample file Meta reviews for templates with a video/document header
  const a = await fetch(`${G}/${APP_ID}/uploads?file_name=${name}&file_length=${buf.length}&file_type=${encodeURIComponent(type)}`, { method: "POST", headers: { authorization: "Bearer " + TOKEN } }).then(r => r.json());
  if (!a.id) throw new Error("upload session: " + JSON.stringify(a.error || a).slice(0, 200));
  const b = await fetch(`${G}/${a.id}`, { method: "POST", headers: { authorization: "OAuth " + TOKEN, file_offset: "0" }, body: buf }).then(r => r.json());
  if (!b.h) throw new Error("upload: " + JSON.stringify(b.error || b).slice(0, 200));
  return b.h;
}

// Templates (variables can't contain line breaks and can't start or end the text)
const T = {
  brief: { name: "business_desk_morning_brief", text: "☀️ *Morning Brief* · {{1}}\n\n_{{2}}_\n\nToday's top stories:\n1. {{3}}\n2. {{4}}\n3. {{5}}\n4. {{6}}\n5. {{7}}\n\nOpen Business Desk to read every story and listen to the audio brief.",
    example: ["Wednesday 2 December", "Markets weigh a possible Fed hike while CEMAC debt keeps rising.", "Brokerages expect a Fed rate hike in 2027", "CEMAC Treasury bonds outstanding reach 9,251 bn FCFA", "Holmarcom takes control of BMCI in Morocco", "250 bn FCFA syndicated loan for a Cameroon bank", "ECB warns euro zone banks on fuel cost risks"] },
  markets: { name: "business_desk_markets_events", text: "📊 *Markets & events* · {{1}}\n\n📈 Markets: {{2}}\n\n🗓 Coming up: {{3}}\n\nCharts and the full calendar are in Business Desk.",
    example: ["Wednesday 2 December", "USD/XAF 605.1 (+0.4%) · EUR/USD 1.084 (-0.4%) · Brent $92.6 (-2.3%) · Gold $3,691 (+1.8%)", "9 Dec, Fed rate decision (20:00 Brazzaville) · BEAC policy committee, date to be announced"] },
  video: { name: "business_desk_video_brief", header: "VIDEO", text: "🎬 Your 1-minute video brief for {{1}} is ready.", example: ["Wednesday 2 December"] },
  audio: { name: "business_desk_audio_brief", header: "DOCUMENT", text: "🎧 The full audio brief for {{1}} is attached.", example: ["Wednesday 2 December"] },
  notice: { name: "business_desk_notice", text: "Business Desk update: {{1}} We will send the Morning Brief here as soon as it is ready.",
    example: ["this morning's brief is delayed and will retry automatically."] }
};
async function templateStatus(t, sample) {
  const found = await api(`/${WABA}/message_templates?name=${t.name}&fields=name,status,language,rejected_reason`);
  const tp = (found.data || []).find(x => x.name === t.name && x.language === "en");
  if (tp) { if (tp.status === "REJECTED") console.log(`whatsapp: template ${t.name} REJECTED (${tp.rejected_reason || "no reason"})`); return tp.status; }
  const comps = [];
  if (t.header) {
    if (!sample || !APP_ID) return "MISSING";
    comps.push({ type: "HEADER", format: t.header, example: { header_handle: [await exampleHandle(sample.buf, sample.type, sample.name)] } });
  }
  comps.push({ type: "BODY", text: t.text, example: { body_text: [t.example] } });
  comps.push({ type: "BUTTONS", buttons: [{ type: "URL", text: "Open Business Desk", url: APP }] });
  await api(`/${WABA}/message_templates`, { name: t.name, language: "en", category: "UTILITY", components: comps });
  console.log(`whatsapp: template ${t.name} submitted to Meta for approval`);
  return "PENDING";
}
const clean = (s, n) => { s = String(s || "").replace(/\s+/g, " ").replace(/[{}]/g, "").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s || "—"; };
const fill = (t, params) => t.text.replace(/\{\{(\d+)\}\}/g, (_, i) => params[i - 1] ?? "");

// Send one part: approved template if possible, otherwise a normal message (delivered only inside the 24 h window)
async function send(t, params, media, plainText) {
  let status = "?"; try { status = await templateStatus(t, media && media.sample); } catch (e) { console.log(`whatsapp: template ${t.name}: ${e.message}`); }
  const id = media ? await uploadMedia(media.sample.buf, media.sample.type, media.sample.name) : null;
  if (status === "APPROVED") {
    const comps = [];
    if (t.header === "VIDEO") comps.push({ type: "header", parameters: [{ type: "video", video: { id } }] });
    if (t.header === "DOCUMENT") comps.push({ type: "header", parameters: [{ type: "document", document: { id, filename: media.sample.name } }] });
    comps.push({ type: "body", parameters: params.map(text => ({ type: "text", text })) });
    await msg({ type: "template", template: { name: t.name, language: { code: "en" }, components: comps } });
    console.log(`whatsapp: ${t.name} sent (template)`); return true;
  }
  if (media && media.kind === "video") await msg({ type: "video", video: { id, caption: fill(t, params) } });
  else if (media && media.kind === "audio") await msg({ type: "audio", audio: { id } });
  else await msg({ type: "text", text: { body: (plainText || fill(t, params)) + "\n\n" + APP, preview_url: false } });
  console.log(`whatsapp: ${t.name} sent as normal message (template ${status})`); return true;
}

// Content
const B = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
const S = (B.summary && B.summary.en) || [];
const day = new Date(B.summary_at || Date.now()).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Brazzaville" });
const pct = (x) => (x == null || !isFinite(x)) ? "" : ` (${x >= 0 ? "+" : ""}${x.toFixed(1)}%)`;
function marketsLine(sep) {
  const M = Object.fromEntries((B.markets || []).map(x => [x.id, x]));
  const out = [];
  const f = (id, label, fmt) => { const x = M[id]; if (x && isFinite(x.value)) out.push(`${label} ${fmt(x.value)}${pct(x.change_pct)}`); };
  f("usdxaf", "USD/XAF", v => v.toFixed(1)); f("eurusd", "EUR/USD", v => v.toFixed(3));
  f("brent", "Brent", v => "$" + v.toFixed(1)); f("gold", "Gold", v => "$" + Math.round(v).toLocaleString("en-US"));
  const beac = (B.static_rates || []).find(x => x.id === "beac"); if (beac) out.push(`BEAC rate ${beac.value}%`);
  return out.join(sep) || "—";
}
function eventsList() {
  const t0 = today, out = [];
  const A = (B.agenda || []).filter(a => !a.date || a.date >= t0).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  for (const a of A.slice(0, 3)) {
    const d = a.date ? new Date(a.date + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "Date TBA";
    const time = a.tz && /Brazzaville/.test(a.tz) ? ` (${a.tz.match(/\(([^)]*)\)/)?.[1] || a.tz})` : "";
    out.push(`${d}, ${clean(a.en.split(/ — | – |: /)[0], 70)}${time}`);
  }
  return out;
}
const top = [0, 1, 2, 3, 4].map(k => S[k] ? clean(S[k].title, 95) : "—");
const tk = (B.takeaway && B.takeaway.en) || (S[0] && (S[0].detail || S[0].title)) || "";

async function dailyPackage() {
  // 1. Top stories
  await send(T.brief, [day, clean(tk, 230), ...top], null,
    `☀️ *Morning Brief* · ${day}\n\n_${clean(tk, 300)}_\n\n*Top stories*\n` + S.slice(0, 5).map((s, k) => `${k + 1}. *${clean(s.title, 110)}*\n${clean(s.detail, 200)}`).join("\n\n"));
  // 2. Markets & events
  const ev = eventsList();
  try { await send(T.markets, [day, marketsLine(" · "), ev.join(" · ") || "nothing scheduled this week"], null,
    `📊 *Markets & events* · ${day}\n\n📈 *Markets*\n${marketsLine("\n")}\n\n🗓 *Coming up*\n${ev.map(e => "• " + e).join("\n") || "Nothing scheduled this week"}`); }
  catch (e) { console.log("whatsapp: markets: " + e.message); }
  // 3. Video
  try { const buf = await fs.readFile(VIDEO); await send(T.video, [day], { kind: "video", sample: { buf, type: "video/mp4", name: "business-desk-brief.mp4" } }); st.videoDay = today; }
  catch (e) { console.log("whatsapp: video: " + e.message); }
  // 4. Full audio brief
  try { const buf = await fs.readFile(AUDIO); await send(T.audio, [day], { kind: "audio", sample: { buf, type: "audio/mpeg", name: "business-desk-brief.mp3" } }); }
  catch (e) { console.log("whatsapp: audio: " + e.message); }
}

try {
  await ensureRegistered();
  const manual = ["workflow_dispatch", "push"].includes(process.env.GITHUB_EVENT_NAME);
  if (process.argv.includes("--failed")) {
    if (m >= SEND_AT && m < SEND_UNTIL && st.failed !== today && st.sentDay !== today) {
      await send(T.notice, ["this morning's brief is delayed and will retry automatically."]); st.failed = today;
    }
  } else {
    const fresh = B.summary_at && Date.now() - new Date(B.summary_at) < 8 * 36e5;
    // Ready early (the 08:05 run): wait and send at 08:30 sharp
    if (B.edition === "morning" && fresh && S.length && st.sentDay !== today && m >= SEND_AT - 28 && m < SEND_AT) {
      const wait = (SEND_AT * 60 - (now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds())) * 1000;
      console.log(`whatsapp: waiting ${Math.round(wait / 1000)} s for 08:30`); await new Promise(r => setTimeout(r, wait));
      m = SEND_AT;
    }
    if (B.edition === "morning" && fresh && S.length && st.sentDay !== today && m >= SEND_AT && m < SEND_UNTIL) {
      st.sentDay = today; st.sentAt = now.toISOString();   // marked first: never send the package twice
      await dailyPackage(); console.log("whatsapp: daily package done");
    } else if (manual && S.length && st.testNonce !== NONCE) {
      st.testNonce = NONCE; await dailyPackage(); console.log("whatsapp: test package done");
    } else {
      for (const t of [T.brief, T.markets, T.notice]) await templateStatus(t).catch(e => console.log("whatsapp: " + e.message));
      console.log("whatsapp: nothing to send now");
    }
  }
} catch (e) { console.log("whatsapp: " + e.message); }
await fs.writeFile(STATE, JSON.stringify(st) + "\n");
