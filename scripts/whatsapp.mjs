// Business Desk — the Morning Brief on WhatsApp.
// Meta WhatsApp Cloud API (official, free test number). GitHub secrets:
//   WA_TOKEN     permanent System User access token
//   WA_PHONE_ID  the test number's "Phone number ID"
//   WA_WABA_ID   the "WhatsApp Business Account ID"
//   WA_TO        your own WhatsApp number with country code (e.g. +242061234567), added to the test recipients
// The message templates are created automatically on the first run and sent once Meta approves them.
//   node scripts/whatsapp.mjs           → send the morning edition once a day, from 05:40 Brazzaville
//   node scripts/whatsapp.mjs --failed  → tell WhatsApp the morning build failed and will retry
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = process.env.WA_TOKEN, PHONE_ID = (process.env.WA_PHONE_ID || "").trim(), WABA = (process.env.WA_WABA_ID || "").trim();
const TO = (process.env.WA_TO || "").replace(/\D/g, "");
if (!TOKEN || !PHONE_ID || !WABA || !TO) { console.log("whatsapp: not set up (WA_TOKEN / WA_PHONE_ID / WA_WABA_ID / WA_TO secrets missing)"); process.exit(0); }
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, "config.json"), "utf8"));
const APP = cfg.app_url || "https://ftounir-dev.github.io/business-desk/", G = "https://graph.facebook.com/v23.0";
const STATE = path.join(ROOT, "data", "wa.json");
let st = {}; try { st = JSON.parse(await fs.readFile(STATE, "utf8")); } catch {}

const api = async (p, body) => {
  const r = await fetch(G + p, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(30000),
    headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.error_user_msg || j.error.message)) || "HTTP " + r.status);
  return j;
};

// The sending number must be registered with the Cloud API once (error #133010 "Account not registered" otherwise).
import crypto from "node:crypto";
async function ensureRegistered() {
  if (st.registered === PHONE_ID) return;
  const pin = String(parseInt(crypto.createHash("sha256").update("bd-wa-pin:" + PHONE_ID).digest("hex").slice(0, 8), 16) % 900000 + 100000);
  try { await api(`/${PHONE_ID}/register`, { messaging_product: "whatsapp", pin }); st.registered = PHONE_ID; console.log("whatsapp: number registered with the Cloud API"); }
  catch (e) { console.log("whatsapp: register: " + e.message); }
}

// The 1-minute video brief (built by video.mjs into /tmp/bd-video)
const VID = "/tmp/bd-video/brief.mp4", APP_ID = (cfg.whatsapp && cfg.whatsapp.app_id) || "";
async function uploadMedia(buf) {
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp"); fd.append("type", "video/mp4");
  fd.append("file", new Blob([buf], { type: "video/mp4" }), "brief.mp4");
  const r = await fetch(`${G}/${PHONE_ID}/media`, { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body: fd, signal: AbortSignal.timeout(120000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error("media upload: " + ((j.error && j.error.message) || r.status));
  return j.id;
}
async function exampleHandle(buf) {   // Meta needs a sample file to review a template with a video header
  const a = await fetch(`${G}/${APP_ID}/uploads?file_name=brief.mp4&file_length=${buf.length}&file_type=video/mp4`, { method: "POST", headers: { authorization: "Bearer " + TOKEN } }).then(r => r.json());
  if (!a.id) throw new Error("upload session: " + JSON.stringify(a.error || a).slice(0, 200));
  const b = await fetch(`${G}/${a.id}`, { method: "POST", headers: { authorization: "OAuth " + TOKEN, file_offset: "0" }, body: buf }).then(r => r.json());
  if (!b.h) throw new Error("upload: " + JSON.stringify(b.error || b).slice(0, 200));
  return b.h;
}
const TV = { name: "business_desk_video_brief", text: "🎬 Your 1-minute video brief for {{1}}." };
async function videoTemplateStatus(buf) {
  const found = await api(`/${WABA}/message_templates?name=${TV.name}&fields=name,status,language`);
  const tp = (found.data || []).find(x => x.name === TV.name && x.language === "en");
  if (tp) return tp.status;
  if (!APP_ID) return "MISSING";
  const h = await exampleHandle(buf);
  await api(`/${WABA}/message_templates`, { name: TV.name, language: "en", category: "UTILITY", components: [
    { type: "HEADER", format: "VIDEO", example: { header_handle: [h] } },
    { type: "BODY", text: TV.text, example: { body_text: [["Wednesday 2 December"]] } },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Open Business Desk", url: APP }] }] });
  console.log(`whatsapp: template ${TV.name} submitted to Meta for approval`);
  return "PENDING";
}
async function sendVideo(day) {
  let buf; try { buf = await fs.readFile(VID); } catch { console.log("whatsapp: no video this run"); return false; }
  const id = await uploadMedia(buf);
  let status = "?"; try { status = await videoTemplateStatus(buf); } catch (e) { console.log("whatsapp: video template: " + e.message); }
  if (status === "APPROVED") {
    await api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, type: "template", template: { name: TV.name, language: { code: "en" },
      components: [{ type: "header", parameters: [{ type: "video", video: { id } }] }, { type: "body", parameters: [{ type: "text", text: day }] }] } });
  } else {
    // Until Meta approves it, a plain video message (arrives only inside WhatsApp's 24 h window)
    await api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, type: "video", video: { id, caption: `🎬 Your 1-minute video brief · ${day}` } });
  }
  st.videoDay = today; console.log(`whatsapp: video brief sent (${status === "APPROVED" ? "template" : "plain, template " + status})`);
  return true;
}

// Templates: Meta only allows business-initiated messages that use an approved template.
const T = {
  brief: { name: "business_desk_morning_brief", text: "☀️ *Morning Brief* · {{1}}\n\n_{{2}}_\n\nToday's top stories:\n1. {{3}}\n2. {{4}}\n3. {{5}}\n4. {{6}}\n5. {{7}}\n\nOpen Business Desk to read every story and listen to the audio brief.",
    example: ["Wednesday 2 December", "Markets weigh a possible Fed hike while CEMAC debt keeps rising.", "Brokerages expect a Fed rate hike in 2027", "CEMAC Treasury bonds outstanding reach 9,251 bn FCFA", "Holmarcom takes control of BMCI in Morocco", "250 bn FCFA syndicated loan for a Cameroon bank", "ECB warns euro zone banks on fuel cost risks"] },
  notice: { name: "business_desk_notice", text: "Business Desk update: {{1}} We will send the Morning Brief here as soon as it is ready.",
    example: ["this morning's brief is delayed and will retry automatically."] }
};
async function ensureTemplate(t) {
  const found = await api(`/${WABA}/message_templates?name=${t.name}&fields=name,status,language`);
  const tp = (found.data || []).find(x => x.name === t.name && x.language === "en");
  if (tp) return tp.status;
  await api(`/${WABA}/message_templates`, { name: t.name, language: "en", category: "UTILITY", components: [
    { type: "BODY", text: t.text, example: { body_text: [t.example] } },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Open Business Desk", url: APP }] }] });
  console.log(`whatsapp: template ${t.name} submitted to Meta for approval`);
  return "PENDING";
}
const clean = (s, n) => { s = String(s || "").replace(/\s+/g, " ").replace(/[{}]/g, "").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s || "—"; };
async function sendTemplate(t, params) {
  const status = await ensureTemplate(t);
  if (status !== "APPROVED") {
    console.log(`whatsapp: template ${t.name} is ${status}`);
    // Meta's pre-approved hello_world always delivers; replying to it opens WhatsApp's 24 h window for plain text
    if (st.helloDay !== today) {
      try { await api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, type: "template", template: { name: "hello_world", language: { code: "en_US" } } });
        st.helloDay = today; console.log("whatsapp: hello_world sent"); }
      catch (e2) { console.log("whatsapp: hello_world: " + e2.message); }
    }
    // Plain text only arrives if Rayan wrote to the number in the last 24 h (Meta accepts it either way)
    const body = t.text.replace(/\{\{(\d+)\}\}/g, (_, i) => params[i - 1] ?? "") + "\n\n" + APP;
    try {
      await api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, type: "text", text: { body, preview_url: true } });
      console.log("whatsapp: sent as plain text (service window open)"); return true;
    } catch (e) {
      console.log("whatsapp: plain text not possible yet: " + e.message);
      // Meta's pre-approved hello_world opens the chat; a reply to it opens the 24 h window
      if (st.helloDay !== today) {
        try { await api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, type: "template", template: { name: "hello_world", language: { code: "en_US" } } });
          st.helloDay = today; console.log("whatsapp: hello_world sent — reply to it to open the chat"); }
        catch (e2) { console.log("whatsapp: hello_world: " + e2.message); }
      }
      return false;
    }
  }
  await api(`/${PHONE_ID}/messages`, { messaging_product: "whatsapp", to: TO, type: "template",
    template: { name: t.name, language: { code: "en" }, components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] } });
  return true;
}

// Each touch of .github/run-now allows one test send
const NONCE = (await fs.readFile(path.join(ROOT, ".github", "run-now"), "utf8").catch(() => "")).trim();
const now = new Date(), m = now.getUTCHours() * 60 + now.getUTCMinutes(), today = now.toISOString().slice(0, 10);
try {
  await ensureRegistered();
  if (process.argv.includes("--failed")) {
    if (m >= 4 * 60 + 40 && m < 7 * 60 && st.failed !== today && st.sentDay !== today &&
        await sendTemplate(T.notice, ["this morning's brief is delayed and will retry automatically."])) { st.failed = today; console.log("whatsapp: delay notice sent"); }
  } else {
    await ensureTemplate(T.notice).catch(e => console.log("whatsapp: notice template: " + e.message));
    const B = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
    const S = (B.summary && B.summary.en) || [], fresh = B.summary_at && Date.now() - new Date(B.summary_at) < 8 * 36e5;
    // Morning edition only, once a day, not before 05:40 Brazzaville (04:40 UTC) and not after noon
    if (B.edition === "morning" && fresh && S.length && st.sentDay !== today && m >= 4 * 60 + 40 && m < 11 * 60) {
      const day = new Date(B.summary_at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Brazzaville" });
      const tk = (B.takeaway && B.takeaway.en) || S[0].detail || S[0].title;
      const top = [0, 1, 2, 3, 4].map(k => S[k] ? clean(S[k].title, 95) : "—");
      if (await sendTemplate(T.brief, [day, clean(tk, 230), ...top])) { st.sentDay = today; st.sentAt = now.toISOString(); console.log("whatsapp: morning brief sent"); }
      await sendVideo(day).catch(e => console.log("whatsapp: video: " + e.message));
    } else if (["workflow_dispatch", "push"].includes(process.env.GITHUB_EVENT_NAME) && S.length && st.testDay2 !== NONCE) {
      // Manual run: send the latest brief once as a test, whatever the time
      const day = new Date(B.summary_at || Date.now()).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Brazzaville" });
      const tk = (B.takeaway && B.takeaway.en) || S[0].detail || S[0].title;
      const top = [0, 1, 2, 3, 4].map(k => S[k] ? clean(S[k].title, 95) : "—");
      if (await sendTemplate(T.brief, [day, clean(tk, 230), ...top])) { st.testDay2 = NONCE; console.log("whatsapp: test brief sent"); }
      await sendVideo(day).catch(e => console.log("whatsapp: video: " + e.message));
    } else {
      await ensureTemplate(T.brief);
      console.log("whatsapp: nothing to send now");
    }
  }
} catch (e) { console.log("whatsapp: " + e.message); }
await fs.writeFile(STATE, JSON.stringify(st) + "\n");
