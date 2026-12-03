// Business Desk — the daily WhatsApp package, 08:30 Brazzaville (07:30 UTC), via Meta's WhatsApp Cloud API.
//   1. Top stories   2. Markets & events   3. The animated 1-minute video with voice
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
  daily: { name: "business_desk_daily_report_v3", header: "VIDEO",
    text: "☀️ *Good morning, Rayan!* · {{1}}\n\n💡 _{{2}}_\n\n📰 *TOP STORIES*\n1️⃣ {{3}}\n2️⃣ {{4}}\n3️⃣ {{5}}\n4️⃣ {{6}}\n5️⃣ {{7}}\n6️⃣ {{8}}\n7️⃣ {{9}}\n8️⃣ {{10}}\n9️⃣ {{11}}\n\n📊 *MARKETS*\n💵 {{12}}\n💶 {{13}}\n🛢️ {{14}}\n🥇 {{15}}\n\n🗓️ *COMING UP*\n📌 {{16}}\n📌 {{17}}\n\n📜 *ON THIS DAY*\n{{18}}\n\n🎬 Watch your video report above 👆",
    example: ["Wednesday 2 December", "Markets weigh a possible Fed hike while CEMAC debt keeps rising.", "🌐 Fed rate hikes expected in 2027", "🌍 Nigeria growth approaches 5% in Q3",
      "🇨🇬 Congo misses target despite raising 18.2bn FCFA", "🏦 COBAC fines a bank and dismisses executives", "🌐 Euro zone banks face oil shock risks", "💻 Chipmakers lift 2027 outlook", "🥤 Coca-Cola bets on emerging markets", "🇨🇬 Congo customs revenue rises 12%", "💼 BEAC keeps its key rate at 4.5%",
      "USD/XAF 605.1 ▲ +0.4%", "EUR/USD 1.084 ▼ -0.4%", "Brent $92.7 ▼ -2.2%", "Gold $3,691 ▲ +1.7%", "9 Dec · Fed rate decision (20:00 Brazzaville)", "BEAC policy committee · date to be announced",
      "1989 · Malaysia and the Malayan Communist Party sign a peace accord"] },
  notice: { name: "business_desk_notice", text: "Business Desk update: {{1}} We will send the Morning Brief here as soon as it is ready.",
    example: ["this morning's brief is delayed and will retry automatically."] }
};
T.evening = { ...T.daily, name: "business_desk_evening_report",
  text: T.daily.text.replace("☀️ *Good morning, Rayan!*", "🌙 *Good evening, Rayan!*").replace("📰 *TOP STORIES*", "📰 *TODAY'S STORIES*").replace("🎬 Watch your video report above 👆", "🎬 Watch tonight's video report above 👆") };
// Two editions a day, each covering its own period
const SLOTS = {
  morning: { at: 7 * 60 + 30, until: 11 * 60, key: "sentDay", tpl: T.daily, hhmm: "08:30" },
  evening: { at: 18 * 60 + 30, until: 22 * 60, key: "sentEve", tpl: T.evening, hhmm: "19:30" }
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
const EMO = { lebanon: "🇱🇧", bev: "🥤", cfo: "💼", congo: "🇨🇬", cemac: "🏦", africa: "🌍", worldwide: "🌐", tech: "💻", markets: "📈", packaging: "📦", fmcg: "🛒" };
const M = Object.fromEntries((B.markets || []).map(x => [x.id, x]));
const mv = (id, label, fmt) => { const x = M[id]; if (!x || !isFinite(x.value)) return "—"; const c = x.change_pct;
  return `${label} ${fmt(x.value)}${c == null || !isFinite(c) ? "" : (c >= 0 ? " ▲ +" : " ▼ ") + c.toFixed(1) + "%"}`; };
const mEur = mv("eurusd", "EUR/USD", v => v.toFixed(3));
const O = (B.on_this_day && B.on_this_day.en) || {}, od = (O.congo || [])[0] || (O.world || [])[0];
const otdLine = (n) => od ? `${od.year} · ${clean(String(od.text).replace(/\s*\((pictured|illustrated)\)/gi, ""), n)}` : "—";
const mUsd = mv("usdxaf", "USD/XAF", v => v.toFixed(1)), mBrent = mv("brent", "Brent", v => "$" + v.toFixed(1)), mGold = mv("gold", "Gold", v => "$" + Math.round(v).toLocaleString("en-US"));
const today0 = today;
const EV = (B.agenda || []).filter(a => !a.date || a.date >= today0).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999")).slice(0, 2).map(a => {
  const d = a.date ? new Date(a.date + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "Date TBA";
  const time = a.tz && /Brazzaville/.test(a.tz) ? ` (${a.tz.match(/\(([^)]*)\)/)?.[1] || a.tz})` : "";
  return `${d} · ${clean(String(a.en).split(/ — | – |: | \(/)[0], 70)}${time}`;
});
while (EV.length < 2) EV.push("—");
const tk = (B.takeaway && B.takeaway.en) || (S[0] && (S[0].detail || S[0].title)) || "";
const storyLine = (s) => s ? `${EMO[s.cat] || "📰"} ${clean(s.title, 80)}` : "—";

async function dailyPackage(slot) {
  const TPL = slot.tpl;
  // fit everything in one message (WhatsApp caption limit: 1024 characters) by shortening titles if needed
  let n = 80, params, plain;
  for (; n >= 34; n -= 4) {
    params = [day, clean(tk, n * 2.4), ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => S[k] ? `${EMO[S[k].cat] || "📰"} ${clean(S[k].title, n)}` : "—"), mUsd, mEur, mBrent, mGold, EV[0], EV[1], otdLine(n + 30)];
    plain = fill(TPL, params).replace("🎬 Watch your video report above 👆", `📲 ${APP}`);
    if (plain.length <= 1024) break;
  }
  let buf = null; try { buf = await fs.readFile(VIDEO); } catch { console.log("whatsapp: no video, sending text only"); }
  let status = "?"; try { status = await templateStatus(TPL, buf && { buf, type: "video/mp4", name: "business-desk-report.mp4" }); } catch (e) { console.log("whatsapp: template: " + e.message); }
  const id = buf ? await uploadMedia(buf, "video/mp4", "business-desk-report.mp4") : null;
  if (status === "APPROVED" && id) {
    await msg({ type: "template", template: { name: TPL.name, language: { code: "en" }, components: [
      { type: "header", parameters: [{ type: "video", video: { id } }] },
      { type: "body", parameters: params.map(text => ({ type: "text", text })) }] } });
    console.log("whatsapp: daily report sent (template)"); return;
  }
  if (id && plain.length <= 1024) await msg({ type: "video", video: { id, caption: plain } });       // one message: video + text
  else { if (id) await msg({ type: "video", video: { id } }); await msg({ type: "text", text: { body: plain, preview_url: false } }); }
  st.videoDay = today;
  console.log(`whatsapp: daily report sent as normal message (template ${status}, ${plain.length} chars)`);
}

try {
  await ensureRegistered();
  const manual = ["workflow_dispatch", "push"].includes(process.env.GITHUB_EVENT_NAME);
  const slot = SLOTS[B.edition] || SLOTS.morning;
  if (process.argv.includes("--failed")) {
    if (m >= slot.at && m < slot.until && st.failed !== today + B.edition && st[slot.key] !== today) {
      await send(T.notice, [`the ${B.edition} report is delayed and will retry automatically.`]); st.failed = today + B.edition;
    }
  } else {
    const fresh = B.summary_at && Date.now() - new Date(B.summary_at) < 8 * 36e5;
    const due = fresh && S.length && st[slot.key] !== today;
    // Ready early (the 08:05 / 19:05 run): wait and send on the dot
    if (due && m >= slot.at - 28 && m < slot.at) {
      const wait = (slot.at * 60 - (now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds())) * 1000;
      console.log(`whatsapp: waiting ${Math.round(wait / 1000)} s for ${slot.hhmm}`); await new Promise(r => setTimeout(r, wait));
      m = slot.at;
    }
    if (due && m >= slot.at && m < slot.until) {
      st[slot.key] = today; st[slot.key + "At"] = new Date().toISOString();   // marked first: never send twice
      await dailyPackage(slot); console.log(`whatsapp: ${B.edition} report done`);
    } else if (manual && S.length && st.testNonce !== NONCE) {
      st.testNonce = NONCE; await dailyPackage(slot); console.log(`whatsapp: test ${B.edition} report done`);
    } else {
      for (const t of [T.notice]) await templateStatus(t).catch(e => console.log("whatsapp: " + e.message));
      const sts = [];
      for (const t of [T.daily, T.evening]) sts.push(`${t.name}=${await templateStatus(t).catch(() => "?")}`);
      st.templates = sts.join(" "); st.templatesAt = new Date().toISOString();
      console.log("whatsapp: nothing to send now · templates: " + st.templates);
    }
  }
} catch (e) { console.log("whatsapp: " + e.message); }
await fs.writeFile(STATE, JSON.stringify(st) + "\n");
