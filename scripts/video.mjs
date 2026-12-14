// Business Desk — the animated 1-minute video brief for WhatsApp: top 5 stories, markets, what's coming up.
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
const S = WEEK ? ((B.weekly && B.weekly.stories) || []).slice(0, 5).map(x => ({ cat: x.cat, title: (x.t && x.t.en) || "", detail: (x.why && x.why.en) || "", impact: "", source: x.source || "", img: x.img || "" }))
               : ((B.summary && B.summary.en) || []).slice(0, 9);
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
const tz = "Africa/Brazzaville", when = new Date(B.summary_at || Date.now());
const day = when.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
const dayShort = when.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz });
const weekday = when.toLocaleDateString("en-GB", { weekday: "long", timeZone: tz });
const hour = +when.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: tz });
const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
const CAT = { congo: "CONGO", cemac: "CEMAC", africa: "AFRICA", worldwide: "WORLD", tech: "TECH", markets: "MARKETS", packaging: "PACKAGING", fmcg: "FMCG" };
const ORD = ["Number one", "Two", "Three", "Four", "And five"];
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
const OTDS = [...(O.congo || []), ...(O.world || []), ...(O.business || [])];
const otdRaw = OTDS[B.edition === "evening" && OTDS.length > 1 ? 1 : 0];
const otd = otdRaw ? { year: otdRaw.year, text: clean(String(otdRaw.text).replace(/\s*\((pictured|illustrated)\)/gi, "")), img: otdRaw.img || "" } : null;

// The report: a flowing script written by the AI (falls back to a fixed template)
const LOC = { lebanon: "Beirut, Lebanon", bev: "Consumer goods", cfo: "Finance", congo: "Brazzaville, Congo", cemac: "CEMAC region", africa: "Africa", worldwide: "World", tech: "Technology", markets: "Markets" };
const KICK = { lebanon: "LEBANON", bev: "FMCG", cfo: "TREASURY", congo: "CONGO", cemac: "CEMAC", africa: "AFRICA", worldwide: "WORLD", tech: "TECH", markets: "MARKETS" };
const LINKS = ["We begin", "Also this morning", "Meanwhile", "In the region", "Elsewhere", "In business", "In technology", "On the global stage", "And finally"];
function fallbackScript() {
  return {
    intro: `${greet}, Rayan. This is your Business Desk report for ${weekday}.`,
    stories: S.map((s, i) => ({ text: `${LINKS[i]} ${i === 0 ? "with" : "—"} ${clean(s.title)}. ${sentence1(s.detail)}`, location: LOC[s.cat] || "" })),
    markets: mk.length ? `On the markets ${B.edition === "evening" ? "this evening" : "this morning"}: ${mk.join(", ")}.` : "",
    events: events.length ? `Looking ahead: ${events.map(e => e.say).join(". ")}.` : "",
    onthisday: otd ? `And on this day in ${otd.year}: ${otd.text}` : "",
    outro: "That's the report. Have a good day."
  };
}
async function aiScript() {
  const key = process.env.GEMINI_API_KEY; if (!key) return null;
  const facts = S.map((s, i) => `${i + 1}. [${s.cat}] ${s.title} — ${clean(s.detail)} (Why it matters: ${clean(s.impact)}) Source: ${s.source || "?"}`).join("\n");
  const prompt = `You are the scriptwriter of the ${WEEK ? "WEEK IN REVIEW edition (Friday evening: the five stories that mattered most this week, and what to watch next week)" : B.edition === "evening" ? "EVENING edition (a recap of today's news, said in the evening)" : "MORNING edition"} of a short TV business reportage for Rayan, a CFO in Brazzaville (Republic of Congo). Write the voice-over as one flowing report, calm and professional like a BBC or France 24 news package — NOT a numbered list. Link stories with natural transitions ("Meanwhile, in Brazzaville…", "Across the CEMAC region…", "On the global stage…"). Use only the facts below; do not invent numbers. Say numbers the way a presenter would ("eighteen point two billion CFA francs"). About ${WEEK ? "230-260" : "320-350"} words in total.

STORIES:\n${facts}
MARKETS${WEEK ? " (change over the week)" : ""}: ${mk.join("; ")}
COMING UP: ${events.map(e => e.say).join("; ") || "none"}
ON THIS DAY: ${otd ? otd.year + ": " + otd.text : "none"}

Return ONLY JSON: {"intro": "${WEEK ? "greet Rayan, say this is the week in review, one sentence on the week's big theme" : "greet Rayan by name, name the day (${weekday}), one sentence teasing the main story"}", "stories": [{"text": "${WEEK ? "35-42" : "25-32"} words for story 1", "location": "short place tag, e.g. Brazzaville, Congo"}, ... one per story, same order, ${S.length} items], "markets": "20-30 words", "events": "15-25 words", "onthisday": "one sentence, 15-25 words, starting \"And on this day in <year>\"", "outro": "short sign-off"}`;
  for (const model of [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-flash-lite-latest"].filter(Boolean)) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", { method: "POST", signal: AbortSignal.timeout(60000),
        headers: { authorization: "Bearer " + key, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 2000, reasoning_effort: "low", messages: [{ role: "user", content: prompt }] }) });
      if (!r.ok) continue;
      const txt = (await r.json()).choices?.[0]?.message?.content || "";
      const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
      if (j.intro && Array.isArray(j.stories) && j.stories.length === S.length && j.stories.every(x => x.text)) return j;
    } catch {}
  }
  return null;
}
// Daily editions: markets + on this day only (no stories); the Friday week-in-review keeps its full format
const LITE = !WEEK;
const ai = LITE ? null : await aiScript().catch(() => null);
const SC = ai || fallbackScript();
console.log("video: script by " + (ai ? "AI" : "template"));
const segs = LITE ? [
  { kind: "intro", say: `${greet}, Rayan. Here are the markets for ${weekday}${otd ? ", and a look back on this day" : ""}.` },
  ...(tiles.length && SC.markets ? [{ kind: "markets", tiles, chart, chart_label: "USD / XAF · last 30 days", chart_last: usd ? usd.value.toFixed(1) : "", say: clean(SC.markets) }] : []),
  ...(otd ? [{ kind: "otd", year: String(otd.year), text: otd.text, img: otd.img, say: clean(SC.onthisday) || `And on this day in ${otd.year}: ${otd.text}` }] : []),
  { kind: "outro", say: B.edition === "evening" ? "That's the evening update. Good night." : "That's the update. Have a good day." }
] : [
  { kind: "intro", say: SC.intro },
  ...S.map((s, i) => ({ kind: "story", i, title: clean(s.title), source: s.source || "", kicker: KICK[s.cat] || String(s.cat || "").toUpperCase(), location: clean(SC.stories[i].location) || LOC[s.cat] || "",
    img: s.img || "", ...stat(s), say: clean(SC.stories[i].text) })),
  ...(tiles.length && SC.markets ? [{ kind: "markets", tiles, chart, chart_label: "USD / XAF · last 30 days", chart_last: usd ? usd.value.toFixed(1) : "", say: clean(SC.markets) }] : []),
  ...(events.length && SC.events ? [{ kind: "events", events, say: clean(SC.events) }] : []),
  ...(otd && !WEEK ? [{ kind: "otd", year: String(otd.year), text: otd.text, img: otd.img, say: clean(SC.onthisday) || `And on this day in ${otd.year}: ${otd.text}` }] : []),
  { kind: "outro", say: clean(SC.outro) || "That's the report." }
];
const tickerText = () => tiles.map(m => `${m.label} ${pyfmt(m.fmt, m.value)}${m.chg == null ? "" : (m.chg >= 0 ? "  ▲ +" : "  ▼ ") + m.chg.toFixed(1) + "%"}`);
const pyfmt = (f, v) => f.includes(",.0f") ? Math.round(v).toLocaleString("en-US") : v.toFixed(+(f.match(/\.(\d)f/) || [0, 1])[1]);

// Narration with word timings
const FAKE = process.env.BD_FAKE_TTS;
const { MsEdgeTTS, OUTPUT_FORMAT } = FAKE ? {} : await import("msedge-tts");
async function speak(text, file) {
  if (FAKE) { ff(["-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", String((text.split(/\s+/).length / 2.8).toFixed(2)), "-c:a", "libmp3lame", file]); return []; }
  const tts = new MsEdgeTTS();
  await tts.setMetadata("en-GB-RyanNeural", OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
  const { audioStream, metadataStream } = tts.toStream(text.replace(/[<>&]/g, " "), { rate: "+4%" });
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
let timed = 0;
async function voice(s, k) {
  const mp3 = path.join(OUT, `a${k}.mp3`);
  const got = await speak(s.say, mp3);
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
const LIMIT = 170, sum = () => segs.reduce((a, s) => a + s.dur, 0);
while (sum() > LIMIT) {
  const st = segs.filter(s => s.kind === "story" && !s.short).sort((a, b) => b.dur - a.dur)[0];
  if (!st) break;
  st.short = true; st.say = `${st.title}.`;
  await voice(st, segs.indexOf(st));
}
const total = sum();

// Story photos
for (const [k, s] of segs.entries()) {
  if (!["story", "otd"].includes(s.kind) || !s.img) continue;
  try {
    const r = await fetch(s.img, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
    const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    if (buf && buf.length > 5000) { s.img = path.join(OUT, `img${k}`); await fs.writeFile(s.img, buf); } else s.img = "";
  } catch { s.img = ""; }
}

// Render frames, then add the narration
const EVE = B.edition === "evening";
const plan = { edition_label: WEEK ? "WEEK IN REVIEW" : EVE ? "EVENING EDITION" : "MORNING EDITION", time_label: WEEK ? "FRIDAY EVENING" : EVE ? "19:30 BRAZZAVILLE" : "08:30 BRAZZAVILLE", next: WEEK ? "Back Monday at 08:30" : EVE ? "Back tomorrow at 08:30" : "Back tonight at 19:30", fonts: { bold: fontFile(true), regular: fontFile(false) }, day, day_short: dayShort, n: S.length, ticker: tickerText(), segments: segs.map(({ mp3, say, ...x }) => x) };
await fs.writeFile(path.join(OUT, "plan.json"), JSON.stringify(plan));
execFileSync("python3", [path.join(ROOT, "scripts", "render_tv.py"), path.join(OUT, "plan.json"), path.join(OUT, "video.mp4"), path.join(OUT, "music.wav")], { stdio: ["ignore", "inherit", "inherit"] });
const ains = segs.flatMap(s => ["-i", s.mp3]);
const n = segs.length;
// each voice clip is padded AND trimmed to exactly its segment's length, so no error can carry into the next one
const af = segs.map((s, k) => `[${k}:a]aresample=44100,apad=whole_dur=${s.dur},atrim=end=${s.dur},asetpts=N/SR/TB[a${k}]`).join(";") + ";" + segs.map((s, k) => `[a${k}]`).join("") + `concat=n=${n}:v=0:a=1,volume=1.6[voice];` +
  `[${n}:a]aresample=44100,volume=0.22[music];[voice][music]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]`;
ff([...ains, "-i", path.join(OUT, "music.wav"), "-filter_complex", af, "-map", "[a]", "-c:a", "aac", "-b:a", "128k", path.join(OUT, "audio.m4a")]);
ff(["-i", path.join(OUT, "video.mp4"), "-i", path.join(OUT, "audio.m4a"), "-map", "0:v", "-map", "1:a", "-c", "copy", "-t", total.toFixed(2), "-movflags", "+faststart", path.join(OUT, "brief.mp4")]);
const size = (await fs.stat(path.join(OUT, "brief.mp4"))).size;
console.log(`video: ${Math.round(total)} s, ${(size / 1048576).toFixed(1)} MB, ${segs.filter(s => s.kind === "story" && s.img).length} photos, word timing ${timed}/${segs.length}`);
