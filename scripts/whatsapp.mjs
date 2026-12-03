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

// Profile picture and description of the sending number (set once; again whenever assets/whatsapp-avatar.jpg changes)
async function ensureProfile() {
  try {
    const buf = await fs.readFile(path.join(ROOT, "assets", "whatsapp-avatar.jpg"));
    const h = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12);
    if (st.profilePic === h) return;
    const handle = await exampleHandle(buf, "image/jpeg", "business-desk.jpg");
    await api(`/${PHONE_ID}/whatsapp_business_profile`, { messaging_product: "whatsapp", profile_picture_handle: handle,
      about: "☀️ 08:30 · 🌙 19:30 — your business news, video and markets",
      description: "Business Desk: Congo & CEMAC business, FMCG & PET, tech & AI, Lebanon, markets and the week ahead — twice a day.", vertical: "OTHER" });
    st.profilePic = h; console.log("whatsapp: profile picture set");
  } catch (e) { console.log("whatsapp: profile: " + e.message); }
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
  daily: { name: "business_desk_daily_v5", header: "VIDEO",
    text: "☀️ *Good morning, Rayan!* · {{1}}\n\n📰 *TOP STORIES*\n1️⃣ {{2}}\n2️⃣ {{3}}\n3️⃣ {{4}}\n4️⃣ {{5}}\n5️⃣ {{6}}\n6️⃣ {{7}}\n7️⃣ {{8}}\n8️⃣ {{9}}\n9️⃣ {{10}}\n\n📊 *MARKETS*\n{{11}}\n\n🎬 The full video report is above. Tap a link to read the original article.",
    example: ["Thursday 3 December", "🇨🇬 *Congo raises 18.2bn FCFA* — misses its 25bn target 🔗 is.gd/bd1a2b", "🥤 *Coca-Cola bets on emerging markets* — Africa leads 2027 growth 🔗 is.gd/bd3c4d", "💻 *Apple and Anthropic urge encryption overhaul* — AI weakens old codes 🔗 is.gd/bd5e6f", "🏦 *COBAC fines a bank 195m FCFA* — two executives dismissed 🔗 is.gd/bd7g8h", "🇱🇧 *Lebanon rebuild bill tops $11bn* — World Bank estimate 🔗 is.gd/bd9i0j", "🥤 *PET resin prices rise in Asia* — feedstock up 3% 🔗 is.gd/bdk1l2", "🇨🇬 *Pointe-Noire port traffic up 8%* — record containers 🔗 is.gd/bdm3n4", "💻 *Nvidia keeps key tech abroad* — clears Chinese approval 🔗 is.gd/bdo5p6", "💼 *BEAC injects 800bn FCFA* — banks still short of cash 🔗 is.gd/bdq7r8", "💵 USD/XAF 605.1 ▲0.4% · 💶 EUR/USD 1.084 ▼0.4% · 🛢️ Brent $92.7 ▼2.2% · 🥇 Gold $3,691 ▲1.7%"] },
  part2: { name: "business_desk_report_part2",
    text: "📰 *MORE STORIES*\n\n6️⃣ *{{1}}*\n• {{2}}\n\n7️⃣ *{{3}}*\n• {{4}}\n\n8️⃣ *{{5}}*\n• {{6}}\n\n9️⃣ *{{7}}*\n• {{8}}\n\n📊 *MARKETS*\n💵 {{9}}\n💶 {{10}}\n🛢️ {{11}}\n🥇 {{12}}\n\n🗓️ *COMING UP*\n📌 {{13}}\n📌 {{14}}\n\n📜 *ON THIS DAY*\n{{15}}\n\n📲 Full stories and the audio brief are in Business Desk.",
    example: ["🇨🇬 CAR cuts its budget deficit to 9.3% of GDP", "Growth slowed but spending cuts narrowed the gap.", "🥤 PET resin prices rise in Asia", "Feedstock costs pushed bottle-grade PET up 3% this month.",
      "💻 Nvidia keeps key tech abroad for Mellanox approval", "The concession cleared the way for Chinese approval.", "💼 BEAC injects 800bn FCFA into banks", "Banks keep bidding heavily for central bank liquidity.",
      "USD/XAF 605.1 ▲ +0.4%", "EUR/USD 1.084 ▼ -0.4%", "Brent $92.7 ▼ -2.2%", "Gold $3,691 ▲ +1.7%", "9 Dec · Fed rate decision (20:00 Brazzaville)", "BEAC policy committee · date to be announced",
      "1989 · Malaysia and the Malayan Communist Party sign a peace accord"] },
  alert: { name: "business_desk_alert",
    text: "🚨 *Business Desk alert*\n\n*{{1}}*\n{{2}}\n\nMore in Business Desk.",
    example: ["USD/XAF jumps 1.3% today", "The dollar is at 613.4 CFA francs, its strongest level this month."] },
  weekly: { name: "business_desk_week_review", header: "VIDEO",
    text: "📅 *Week in review* · {{1}}\n\n💡 _{{2}}_\n\n🏆 *THE WEEK'S TOP 5*\n1️⃣ {{3}}\n2️⃣ {{4}}\n3️⃣ {{5}}\n4️⃣ {{6}}\n5️⃣ {{7}}\n\n📊 *THE WEEK IN MARKETS*\n{{8}}\n\n🎬 Your week-in-review video is above. Have a good weekend!",
    example: ["Week of 23–27 November", "Regional borrowing costs climbed as CEMAC states raced to refinance.", "🇨🇬 BDEAC cleared to raise 298bn FCFA more", "🥤 Coca-Cola bets on emerging markets", "💻 Nvidia keeps key tech abroad",
      "🏦 COBAC fines a bank 195m FCFA", "🇱🇧 Lebanon reconstruction bill tops $11bn", "USD/XAF +0.3% · EUR/USD -0.3% · Brent -2.5% · Gold +4.1%"] },
  notice: { name: "business_desk_notice", text: "Business Desk update: {{1}} We will send the Morning Brief here as soon as it is ready.",
    example: ["this morning's brief is delayed and will retry automatically."] }
};
T.evening = { ...T.daily, name: "business_desk_evening_v5",
  text: T.daily.text.replace("☀️ *Good morning, Rayan!*", "🌙 *Good evening, Rayan!*").replace("📰 *TOP STORIES*", "📰 *TODAY'S STORIES*") };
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
const O = (B.on_this_day && B.on_this_day.en) || {}, OTDS = [...(O.congo || []), ...(O.world || []), ...(O.business || [])];
const od = OTDS[B.edition === "evening" && OTDS.length > 1 ? 1 : 0];   // evening: a different anniversary
const otdLine = (n) => od ? `${od.year} · ${clean(String(od.text).replace(/\s*\((pictured|illustrated)\)/gi, ""), n)}` : "—";
const mUsd = mv("usdxaf", "USD/XAF", v => v.toFixed(1)), mBrent = mv("brent", "Brent", v => "$" + v.toFixed(1)), mGold = mv("gold", "Gold", v => "$" + Math.round(v).toLocaleString("en-US"));
const today0 = today;
const EVALL = (B.agenda || []).filter(a => !a.date || a.date >= today0).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
const EV = EVALL.slice(B.edition === "evening" && EVALL.length >= 4 ? 2 : 0).slice(0, 2).map(a => {   // evening: the next items on the calendar
  const d = a.date ? new Date(a.date + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "Date TBA";
  const time = a.tz && /Brazzaville/.test(a.tz) ? ` (${a.tz.match(/\(([^)]*)\)/)?.[1] || a.tz})` : "";
  return `${d} · ${clean(String(a.en).split(/ — | – |: | \(/)[0], 70)}${time}`;
});
while (EV.length < 2) EV.push("—");
const tk = (B.takeaway && B.takeaway.en) || (S[0] && (S[0].detail || S[0].title)) || "";
const storyLine = (s) => s ? `${EMO[s.cat] || "📰"} ${clean(s.title, 80)}` : "—";

const bullet = (s, n) => { const d = String(s && s.detail || "").replace(/\s+/g, " ").trim(); const m = d.match(/^.{30,}?[.!?](\s|$)/); return clean(m ? m[0] : d, n); };
const head = (s, n) => s ? `${EMO[s.cat] || "📰"} ${clean(s.title, n)}` : "—";

// One message (WhatsApp allows 1,024 characters with a video): 9 stories, each a bold title + a short gist, and the markets
const len = (t) => t.length;   // strict count (an emoji counts as 2) so WhatsApp never rejects the message
// Short links (is.gd) so 9 links fit in one message; cached so the same article keeps the same link
async function shortLink(url) {
  if (!url) return APP;
  st.links = st.links || {};
  if (st.links[url]) return st.links[url];
  try {
    const r = await fetch("https://is.gd/create.php?format=simple&url=" + encodeURIComponent(url), { signal: AbortSignal.timeout(15000) });
    const t = (await r.text()).trim();
    if (r.ok && /^https:\/\/is\.gd\/\w+$/.test(t)) { st.links[url] = t; const k = Object.keys(st.links); if (k.length > 120) delete st.links[k[0]]; return t; }
  } catch {}
  return APP;
}
const pc = (x) => { const v = (x.match(/[▲▼] [+-]?([\d.]+%)/) || [])[0]; return v ? v.replace(" +", "").replace(" -", "").replace(" ", "") : ""; };
async function dailyPackage(slot) {
  const TPL = slot.tpl;
  const mk = [["💵", mUsd], ["💶", mEur], ["🛢️", mBrent], ["🥇", mGold]].map(([e, x]) => `${e} ${x.replace(/ ([▲▼]) [+-]?/, " $1")}`).join(" · ");
  const line = (s, n, g) => !s ? "—" : s.gist ? `${EMO[s.cat] || "📰"} *${clean(s.short || s.title, n)}* — ${clean(s.gist, g)}` : `${EMO[s.cat] || "📰"} *${clean(s.title, Math.round((n + g) * 0.8))}*`;
  const links = [];
  for (let k = 0; k < 9; k++) links.push(S[k] ? (await shortLink(S[k].url)).replace(/^https:\/\/(is\.gd)/, "$1") : APP);   // WhatsApp still makes is.gd/… tappable
  // template: story and link in one field (Meta limits the number of fields); normal message: link on its own line
  let n = 60, g = 60, params, text;
  for (; n >= 16; n -= 3, g -= 3) {
    params = [day, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => `${line(S[k], n, g)} 🔗 ${links[k]}`), mk];
    text = fill(TPL, params).replace(/ 🔗 (is\.gd\/\w+|https?:\S+)/g, "\n🔗 $1");
    if (len(text) <= 1024 && len(fill(TPL, params)) <= 1024) break;
  }
  let buf = null; try { buf = await fs.readFile(VIDEO); } catch { console.log("whatsapp: no video, sending text only"); }
  let status = "?"; try { status = await templateStatus(TPL, buf && { buf, type: "video/mp4", name: "business-desk-report.mp4" }); } catch (e) { console.log("whatsapp: template: " + e.message); }
  const id = buf ? await uploadMedia(buf, "video/mp4", "business-desk-report.mp4") : null;
  if (status === "APPROVED" && id) {
    await msg({ type: "template", template: { name: TPL.name, language: { code: "en" }, components: [
      { type: "header", parameters: [{ type: "video", video: { id } }] },
      { type: "body", parameters: params.map(text => ({ type: "text", text })) }] } });
    console.log("whatsapp: report sent (template)");
  } else {
    if (id) await msg({ type: "video", video: { id, caption: text } }); else await msg({ type: "text", text: { body: text + `\n${APP}`, preview_url: false } });
    console.log(`whatsapp: report sent as one message (template ${status}, ${len(text)} chars)`);
  }
  st.videoDay = today;
}

// Breaking alerts between the two reports: big market moves, a BEAC rate change, a major Congo / PET story.
// At most 3 a day, 07:00-21:00 Brazzaville, never in the 20 minutes around a report.
const MOVES = { usdxaf: ["USD/XAF", 1, v => v.toFixed(1)], eurusd: ["EUR/USD", 1, v => v.toFixed(4)], brent: ["Brent", 5, v => "$" + v.toFixed(2)], gold: ["Gold", 3, v => "$" + Math.round(v).toLocaleString("en-US")] };
const MAJOR = /\b((BEAC|BCE|ECB|Fed)\b[^.]{0,40}\b(raises|cuts|hikes|lowers|rel[èe]ve|baisse|abaisse|rel[èe]vement|r[ée]duit)|taux directeur|policy rate|IMF (program|programme|deal|agreement|mission)|FMI|programme avec le FMI|d[ée]valuation|devaluation|loi de finances|finance law|collectif budg[ée]taire|default|d[ée]faut de paiement|[ée]tat d'urgence|state of emergency|coup d'[ée]tat|coup attempt|PET (resin )?prices?|prix du PET|r[ée]sine PET|p[ée]nurie|shortage|gr[èe]ve g[ée]n[ée]rale|general strike|droits de douane|customs dut(y|ies)|hausse de la TVA|VAT (rise|hike|increase)|prix (du|des) carburants?|fuel prices?)\b/i;
async function alerts() {
  if (m < 6 * 60 || m >= 20 * 60) return;
  if (Object.values(SLOTS).some(x => Math.abs(m - x.at) < 20)) return;
  if (!st.alerts || st.alerts.day !== today) st.alerts = { day: today, n: 0, keys: [] };
  const A = st.alerts, out = [];
  for (const x of B.markets || []) {
    const r = MOVES[x.id]; if (!r || !isFinite(x.change_pct)) continue;
    const c = x.change_pct, key = "m:" + x.id;
    if (Math.abs(c) >= r[1] && !A.keys.includes(key))
      out.push({ key, title: `${r[0]} ${c > 0 ? "jumps" : "drops"} ${Math.abs(c).toFixed(1)}% today`, text: `Now at ${r[2](x.value)}${isFinite(x.prev) ? `, from ${r[2](x.prev)} at the last close` : ""}.` });
  }
  const beac = (B.static_rates || []).find(x => x.id === "beac");
  if (beac) {
    if (st.beacRate != null && beac.value !== st.beacRate && !A.keys.includes("beac"))
      out.push({ key: "beac", title: `BEAC ${beac.value > st.beacRate ? "raises" : "cuts"} its policy rate to ${beac.value}%`, text: `The TIAO moves from ${st.beacRate}% to ${beac.value}%. Watch bank lending rates and treasury costs.` });
    st.beacRate = beac.value;
  }
  if (!A.keys.some(k => k.startsWith("n:"))) {
    const seen = st.alertUrls || [];
    const hit = (B.news || []).filter(x => ["congo", "cfo", "bev", "lebanon"].includes(x.cat) && Date.now() - new Date(x.date) < 3 * 36e5 && MAJOR.test(x.title) && !seen.includes(x.url))
      .sort((a, b) => (+b.score || 0) - (+a.score || 0))[0];
    if (hit) { out.push({ key: "n:" + hit.id, title: `${EMO[hit.cat] || "📰"} ${clean((hit.t && hit.t.en) || hit.title, 120)}`, text: `${hit.source || ""}${hit.source ? " · " : ""}${new Date(hit.date).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Brazzaville" })} Brazzaville` });
      st.alertUrls = [hit.url, ...seen].slice(0, 60); }
  }
  for (const a of out) {
    if (A.n >= 3) break;
    try { await send(T.alert, [a.title, a.text]); A.n++; A.keys.push(a.key); console.log("whatsapp: alert sent — " + a.title); }
    catch (e) { console.log("whatsapp: alert: " + e.message); }
  }
}

// Friday evening: the week-in-review video, right after the 19:30 report
async function weeklyPackage() {
  const Wk = B.weekly; if (!Wk || !(Wk.stories || []).length) return false;
  let buf; try { buf = await fs.readFile("/tmp/bd-week/brief.mp4"); } catch { console.log("whatsapp: no weekly video"); return false; }
  const days = (() => { const e = new Date(Wk.at), s0 = new Date(e - 4 * 864e5); const f = d => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Brazzaville" }); return `Week of ${f(s0)} – ${f(e)}`; })();
  const moves = (Wk.moves || []).map(x => `${x.name} ${x.pct >= 0 ? "▲ +" : "▼ "}${x.pct.toFixed(1)}%`).join(" · ") || "—";
  const params = [days, clean((Wk.takeaway && Wk.takeaway.en) || "", 220), ...[0, 1, 2, 3, 4].map(k => { const x = Wk.stories[k]; return x ? `${EMO[x.cat] || "📰"} ${clean(x.t && x.t.en, 90)}` : "—"; }), moves];
  await send(T.weekly, params, { kind: "video", sample: { buf, type: "video/mp4", name: "business-desk-week.mp4" } });
  st.weekSent = Wk.week; return true;
}

try {
  await ensureRegistered();
  await ensureProfile();
  const manual = ["workflow_dispatch", "push"].includes((process.env.BD_EVENT || process.env.GITHUB_EVENT_NAME));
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
      if (B.edition === "evening" && now.getUTCDay() === 5 && B.weekly && st.weekSent !== B.weekly.week && await weeklyPackage()) console.log("whatsapp: week in review sent");
    } else if (manual && S.length && st.testNonce !== NONCE) {
      st.testNonce = NONCE; await dailyPackage(slot); console.log(`whatsapp: test ${B.edition} report done`);
      if (process.env.BD_TEST_WEEKLY && await weeklyPackage()) console.log("whatsapp: test week in review sent");
    } else {
      await alerts();
      for (const t of [T.notice, T.alert]) await templateStatus(t).catch(e => console.log("whatsapp: " + e.message));
      const sts = [];
      for (const t of [T.daily, T.evening, T.alert, T.weekly]) sts.push(`${t.name}=${await templateStatus(t).catch(() => "?")}`);
      st.templates = sts.join(" "); st.templatesAt = new Date().toISOString();
      console.log("whatsapp: nothing to send now · templates: " + st.templates);
    }
  }
} catch (e) { console.log("whatsapp: " + e.message); }
await fs.writeFile(STATE, JSON.stringify(st) + "\n");
