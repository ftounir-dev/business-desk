// Business Desk — the French and Arabic editions of the video report.
// Takes the finished English edition (/tmp/bd-video/plan.json: its stories, pictures, markets and script),
// translates every spoken and written line, voices it with French or Lebanese Arabic voices, and renders it
// with the same map template. Usage: node scripts/video_lang.mjs fr|ar   → /tmp/bd-video-<lang>/brief.mp4
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LG = process.argv[2];
if (!["fr", "ar"].includes(LG)) { console.log("video_lang: fr or ar"); process.exit(1); }
const SRC = "/tmp/bd-video", OUT = `/tmp/bd-video-${LG}`;
let P; try { P = JSON.parse(await fs.readFile(path.join(SRC, "plan.json"), "utf8")); } catch { console.log("video_lang: no English edition to translate"); process.exit(1); }
await fs.rm(OUT, { recursive: true, force: true }); await fs.mkdir(OUT, { recursive: true });
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "inherit"] });
const dur = (f) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString()) || 0;
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const NAME = { fr: "French", ar: "Arabic" }[LG];

// ---- 1. every line to translate ----
const KEYS = new Set(["say", "title", "kicker", "whyOff", "text", "when", "line", "q", "a", "name", "why", "tag", "hi", "stat_label", "chart_label", "label", "short"]);
const KEEP = /^(USD|EUR|XAF|BRENT|GOLD|WTI|[A-Z]{2,5}) ?(\/|·)? ?(USD|XAF|EUR)?( ?\(.*\))?$/;   // market codes stay as they are
const slots = [];   // [object, key]
function walk(o) {
  if (Array.isArray(o)) { o.forEach(walk); return; }
  if (!o || typeof o !== "object") return;
  for (const [k, v] of Object.entries(o)) {
    if (k === "words" || k === "groups" || k === "series" || k === "chart" || k === "fonts" || k === "img" || k === "url" || k === "broll" || k === "location" || k === "source" || k === "cat") continue;
    if (typeof v === "string" && KEYS.has(k) && /[A-Za-z]{2}/.test(v) && !KEEP.test(v.trim())) slots.push([o, k]);
    else if (v && typeof v === "object") walk(v);
  }
}
walk(P.segments);
for (const k of ["edition_label", "time_label", "next"]) if (P[k]) slots.push([P, k]);
if (Array.isArray(P.teasers)) P.teasers.forEach((_, i) => slots.push([P.teasers, i]));
if (Array.isArray(P.ticker)) P.ticker.forEach((_, i) => { if (typeof P.ticker[i] === "string") slots.push([P.ticker, i]); });
const texts = slots.map(([o, k]) => String(o[k]));

// ---- 2. translate (one batch; the best model available) ----
const SPOKEN = LG === "ar" ? "Lebanese Arabic (اللهجة اللبنانية) as a relaxed, fluent Beirut news presenter would say it on air — natural colloquial phrasing (مثلاً: هيدا، هلّق، عم، رح، منيح، كتير، بس), short flowing sentences, no stiff formal MSA; written in Arabic script; numbers as Western digits; 'برنت', 'الدولار', 'الفرنك الأفريقي'" : null;
const STYLE = LG === "fr" ? "natural French as spoken on France 24 or RFI; use 'francs CFA', 'le Brent', 'le baril', 'pour cent'; keep it concise"
  : "Modern Standard Arabic as read on a Lebanese news channel (LBCI, Al Jadeed): clear, formal but warm; write numbers as Western digits; 'الفرنك الأفريقي' for CFA franc, 'برنت' for Brent";
const prompt = (arr, spoken) => `You translate ${spoken ? "the spoken voice-over of a business news video" : "a business news video (headlines and on-screen labels)"} from English to ${NAME}. Style: ${spoken && SPOKEN ? SPOKEN : STYLE}.
Rules: keep every number, percentage, currency and proper name exactly; translate the meaning, not word by word; keep labels short, and keep a label in CAPITALS if it is in capitals (for Arabic, just short); never add or drop facts; "Business Desk" stays "Business Desk".
Return ONLY JSON: an array of ${arr.length} strings, in the same order.
INPUT: ${JSON.stringify(arr)}`;
async function call(u, key, model, ask, extra = {}) {
  const r = await fetch(u, { method: "POST", signal: AbortSignal.timeout(180000), headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: "user", content: ask }], ...extra }) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).replace(/\s+/g, " ").slice(0, 160)}`);
  return (await r.json()).choices?.[0]?.message?.content || "";
}
async function anthropic(ask) {
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(180000),
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5", max_tokens: 8000, messages: [{ role: "user", content: ask }] }) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 100)}`);
  return ((await r.json()).content || []).map(x => x.text || "").join("");
}
const tries = [];
if (process.env.ANTHROPIC_API_KEY) tries.push(["anthropic", anthropic]);
if (process.env.GROQ_API_KEY) for (const m of [process.env.GROQ_MODEL || "openai/gpt-oss-120b", "openai/gpt-oss-20b"]) tries.push([m, ask => call("https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, m, ask, { reasoning_effort: "low" })]);
if (process.env.GEMINI_API_KEY) for (const m of ["gemini-flash-latest", "gemini-flash-lite-latest"]) tries.push([m, ask => call("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", process.env.GEMINI_API_KEY, m, ask, { reasoning_effort: "low" })]);
// small batches (free tiers cap tokens per minute); each batch tries the models in order
const isSay = i => slots[i][1] === "say";
const chunks = []; for (const kind of [true, false]) { let cur = [], len = 0; texts.forEach((t, i) => { if (isSay(i) !== kind) return; if (cur.length && (len + t.length > 1600 || cur.length >= 18)) { chunks.push(cur); cur = []; len = 0; } cur.push(i); len += t.length; }); if (cur.length) chunks.push(cur); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let out = new Array(texts.length).fill(null), dead = new Set();
for (const [ci, idx] of chunks.entries()) {
  const arr = idx.map(i => texts[i]); let done = false;
  for (const [name, fn] of tries) {
    if (dead.has(name)) continue;
    for (let attempt = 0; attempt < 2 && !done; attempt++) {
      try { const t = await fn(prompt(arr, isSay(idx[0]))); const j = JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1));
        if (Array.isArray(j) && j.length === arr.length && j.every(x => typeof x === "string" && x.trim())) { idx.forEach((i, k) => { out[i] = j[k]; }); done = true; break; }
        console.log(`video_lang ${LG} ${name}: batch ${ci + 1} gave ${Array.isArray(j) ? j.length : "no"} of ${arr.length}`);
      } catch (e) { const m = String(e.message); console.log(`video_lang ${LG} ${name}: ${m.slice(0, 140)}`);
        if (/HTTP 429/.test(m) && /day|daily|quota/i.test(m)) { dead.add(name); break; }
        if (/HTTP 429|HTTP 413|rate/i.test(m)) { await sleep(12000); continue; }
        if (/HTTP 4\d\d/.test(m)) { dead.add(name); break; } }
    }
    if (done) break;
  }
  if (!done) break;
  await sleep(2500);
}
if (out.some(x => x == null)) out = null; else console.log(`video_lang ${LG}: translated (${chunks.length} batches)`);
if (!out && process.env.BD_FAKE_TTS) out = texts.map(t => (LG === "ar" ? "نص تجريبي " : "Texte d'essai ") + t);   // offline test only
if (!out) { console.log(`video_lang ${LG}: no translation, this edition is skipped (the app keeps English)`); process.exit(1); }
slots.forEach(([o, k], i) => { o[k] = clean(out[i]); });
// agenda months in the language
{ const MO = { fr: ["JANV", "FÉVR", "MARS", "AVR", "MAI", "JUIN", "JUIL", "AOÛT", "SEPT", "OCT", "NOV", "DÉC"], ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"] }[LG];
  const EN = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  for (const s of P.segments) for (const e of s.events || []) { const k = EN.indexOf(String(e.m || "").toUpperCase()); if (k >= 0) e.m = MO[k]; } }
// the English red highlight does not exist in the other languages
for (const s of P.segments) { delete s.tag; delete s.hi; delete s.words; delete s.groups; }
P.lang = LG;
const tz = "Africa/Brazzaville", now = new Date(), loc = LG === "fr" ? "fr-FR" : "ar-LB";
P.day = now.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long", timeZone: tz });
P.day_short = now.toLocaleDateString(loc, { weekday: "short", day: "numeric", month: "short", timeZone: tz, numberingSystem: "latn" });

// ---- 3. voices: French (France) or Lebanese Arabic ----
const FAKE = process.env.BD_FAKE_TTS;
const { MsEdgeTTS, OUTPUT_FORMAT } = FAKE ? {} : await import("msedge-tts");
const V = LG === "fr" ? { anchor: "fr-FR-HenriNeural", rep: ["fr-FR-DeniseNeural", "fr-FR-RemyMultilingualNeural"], back: "fr-FR-HenriNeural" }
  : { anchor: "ar-LB-LaylaNeural", rep: ["ar-LB-LaylaNeural", "ar-LB-RamiNeural"], back: "ar-LB-RamiNeural" };
function VOICE(s) {
  if (s.kind === "story") return { voice: V.rep[s.i % 2], rate: LG === "ar" ? "-4%" : "+5%", pitch: LG === "ar" ? "+1Hz" : "+0Hz" };
  if (s.kind === "markets" || s.kind === "drivers" || s.kind === "oils") return { voice: V.anchor, rate: LG === "ar" ? "+0%" : "+10%", pitch: "+0Hz" };
  return { voice: V.anchor, rate: LG === "ar" ? "-3%" : "+5%", pitch: "+0Hz" };
}
async function speak1(text, file, vo) {
  if (FAKE) { ff(["-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", String((text.split(/\s+/).length / 2.6).toFixed(2)), "-c:a", "libmp3lame", file]); return []; }
  const tts = new MsEdgeTTS();
  await tts.setMetadata(vo.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
  const { audioStream, metadataStream } = tts.toStream(text.replace(/[<>&]/g, " "), { rate: vo.rate, pitch: vo.pitch });
  const chunks = [], meta = [];
  if (metadataStream) metadataStream.on("data", c => meta.push(c.toString()));
  await new Promise((res, rej) => { audioStream.on("data", c => chunks.push(c)); audioStream.on("end", res); audioStream.on("close", res); audioStream.on("error", rej); setTimeout(() => rej(new Error("tts timeout")), 60000); });
  tts.close();
  const b = Buffer.concat(chunks); if (b.length < 2000) throw new Error("tts too short");
  await fs.writeFile(file, b);
  const words = [];
  for (const m of meta) for (const part of m.split(/(?<=\})\s*(?=\{"Metadata")/)) {
    try { for (const x of JSON.parse(part).Metadata || []) if (x.Type === "WordBoundary") words.push({ t: x.Data.Offset / 1e7, d: x.Data.Duration / 1e7, w: x.Data.text.Text }); } catch {}
  }
  return words;
}
async function speak(text, file, vo) {
  for (const v of [vo, { ...vo, voice: V.back }]) { try { return await speak1(text, file, v); } catch (e) { console.log(`tts ${v.voice}: ${String(e.message).slice(0, 80)}`); } }
  throw new Error("tts failed");
}
function timings(text, got, d) {
  const toks = text.split(/\s+/).filter(Boolean);
  if (got.length && got.length === toks.length) return got.map((g, k) => ({ ...g, w: toks[k] }));
  if (got.length >= toks.length * 0.6) return got;
  const lens = toks.map(t => t.length + 2), sum = lens.reduce((a, b) => a + b, 0); let acc = 0;
  return toks.map((w, k) => { const t = (acc / sum) * (d - 0.2); acc += lens[k]; return { t, d: (lens[k] / sum) * d, w }; });
}
function groups(words) {
  const out = []; let a = 0, len = 0;
  for (let k = 0; k < words.length; k++) {
    len += words[k].w.length + 1;
    const end = /[.!?؟]$/.test(words[k].w), comma = /[,;:—،]$/.test(words[k].w);
    if (len > 60 || (end && len > 12) || (comma && len > 40) || k === words.length - 1) { out.push([a, k]); a = k + 1; len = 0; }
  }
  return out;
}
async function voice(s, k) {
  const mp3 = path.join(OUT, `a${k}.mp3`); const got = await speak(s.say || ".", mp3, VOICE(s));
  s.mp3 = path.join(OUT, `a${k}.wav`); ff(["-i", mp3, "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", s.mp3]);
  const d = dur(s.mp3); s.words = timings(s.say || "", got, d); s.groups = groups(s.words);
  s.dur = Math.ceil((d + (s.kind === "outro" ? 1.2 : 0.35)) * 25) / 25;
}
const segs = P.segments.filter(s => s.say);
for (const [k, s] of segs.entries()) await voice(s, k);
const sum = () => segs.reduce((a, s) => a + s.dur, 0), LIMIT = 175;
if (sum() > LIMIT) { const k = segs.findIndex(s => s.kind === "otd"); if (k >= 0) segs.splice(k, 1); }
while (sum() > LIMIT) {
  const st = segs.filter(s => s.kind === "story" && s.say.split(/(?<=[.!?؟])\s+/).length > 2).sort((a, b) => b.dur - a.dur)[0]; if (!st) break;
  st.say = st.say.split(/(?<=[.!?؟])\s+/).slice(0, -1).join(" "); await voice(st, segs.indexOf(st));
}
for (const sg of segs.filter(x => x.kind === "drivers")) for (const d of sg.drivers || []) delete d.at;
P.segments = segs;
const total = sum();

// ---- 4. render with the same template, then mix voice and music ----
await fs.writeFile(path.join(OUT, "plan.json"), JSON.stringify({ ...P, segments: segs.map(({ mp3, ...x }) => x) }));
execFileSync("python3", [path.join(ROOT, "scripts", "render_fort.py"), path.join(OUT, "plan.json"), path.join(OUT, "video.mp4"), path.join(OUT, "music.wav")], { stdio: ["ignore", "inherit", "inherit"] });
const n = segs.length;
const af = segs.map((s, k) => `[${k}:a]aresample=44100,apad=whole_dur=${s.dur},atrim=end=${s.dur},asetpts=N/SR/TB[a${k}]`).join(";") + ";" + segs.map((s, k) => `[a${k}]`).join("") + `concat=n=${n}:v=0:a=1,volume=1.6[voice];` +
  `[${n}:a]aresample=44100,volume=0.22[music];[voice][music]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]`;
ff([...segs.flatMap(s => ["-i", s.mp3]), "-i", path.join(OUT, "music.wav"), "-filter_complex", af, "-map", "[a]", "-c:a", "aac", "-b:a", "128k", path.join(OUT, "audio.m4a")]);
ff(["-i", path.join(OUT, "video.mp4"), "-i", path.join(OUT, "audio.m4a"), "-map", "0:v", "-map", "1:a", "-c", "copy", "-t", total.toFixed(2), "-movflags", "+faststart", path.join(OUT, "brief.mp4")]);

// jsDelivr (the app's video host) refuses files over 20 MB: re-encode to fit when needed
{ const f = path.join(OUT, "brief.mp4"); if ((await fs.stat(f)).size > 18.5 * 1048576) { const d = dur(f), vb = Math.floor((17 * 8 * 1048576 / d - 140000) / 1000);
    ff(["-i", f, "-c:v", "libx264", "-preset", "veryfast", "-b:v", vb + "k", "-maxrate", vb + "k", "-bufsize", 2 * vb + "k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", f + ".s.mp4"]);
    await fs.rename(f + ".s.mp4", f); } }
const size = (await fs.stat(path.join(OUT, "brief.mp4"))).size;
console.log(`video_lang ${LG}: ${Math.round(total)} s, ${(size / 1048576).toFixed(1)} MB`);
