// Business Desk — a ~1-minute vertical video of the Morning Brief (top 5 stories, narrated), for WhatsApp.
// Output: /tmp/bd-video/brief.mp4 (not committed). Uses ffmpeg + Microsoft Edge neural voice (same as the audio brief).
//   node scripts/video.mjs            → build if there is a fresh morning edition (or on a manual run)
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = "/tmp/bd-video", W = 1080, H = 1920, FPS = 30;
const B = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
const S = ((B.summary && B.summary.en) || []).slice(0, 5);
if (S.length < 3) { console.log("video: not enough stories"); process.exit(0); }
// Only when WhatsApp is about to send: the morning edition (once a day) or a manual / run-now test
{
  let st = {}; try { st = JSON.parse(await fs.readFile(path.join(ROOT, "data", "wa.json"), "utf8")); } catch {}
  const now = new Date(), m = now.getUTCHours() * 60 + now.getUTCMinutes(), today = now.toISOString().slice(0, 10);
  const manual = ["workflow_dispatch", "push"].includes(process.env.GITHUB_EVENT_NAME) || process.env.BD_FAKE_TTS;
  const fresh = B.summary_at && Date.now() - new Date(B.summary_at) < 8 * 36e5;
  if (!manual && !(B.edition === "morning" && fresh && st.videoDay !== today && m >= 4 * 60 + 30 && m < 11 * 60)) { console.log("video: not needed now"); process.exit(1); }
}
if (process.argv.includes("--check")) process.exit(0);   // workflow asks "is a video needed?" before installing ffmpeg
await fs.rm(OUT, { recursive: true, force: true }); await fs.mkdir(OUT, { recursive: true });

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "inherit"] });
const dur = (f) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString()) || 0;
const font = (bold) => {
  const c = bold ? ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"]
                 : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"];
  for (const f of c) try { execFileSync("test", ["-f", f]); return f; } catch {}
  return execFileSync("fc-match", ["-f", "%{file}", bold ? "sans:bold" : "sans"]).toString();
};
const FB = font(true), FR = font(false);
const wrap = (s, n) => { const out = []; let line = ""; for (const w of String(s).split(/\s+/)) { if ((line + " " + w).trim().length > n) { if (line) out.push(line); line = w; } else line = (line + " " + w).trim(); } if (line) out.push(line); return out; };
const first = (s) => { s = String(s || "").replace(/\s+/g, " ").trim(); const m = s.match(/^.{40,}?[.!?](\s|$)/); return (m ? m[0] : s).trim(); };
const tz = "Africa/Brazzaville", when = new Date(B.summary_at || Date.now());
const dayLong = when.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
const weekday = when.toLocaleDateString("en-GB", { weekday: "long", timeZone: tz });
const hour = +when.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: tz });
const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
const CAT = { congo: "CONGO", cemac: "CEMAC", africa: "AFRICA", worldwide: "WORLD", tech: "TECH", markets: "MARKETS", packaging: "PACKAGING", fmcg: "FMCG" };

// 1) Narration, one part per slide
const parts = [
  { kind: "intro", say: `${greet}, Rayan. Here is your one-minute Business Desk brief for ${weekday}.` },
  ...S.map((s, i) => ({ kind: "story", i, s, say: `${["First", "Second", "Third", "Fourth", "Fifth"][i]}: ${s.title}. ${String(s.detail || "").replace(/\s+/g, " ").trim()}` })),
  { kind: "outro", say: `That's your brief. Open Business Desk for every story and the full audio.` }
];
const FAKE = process.env.BD_FAKE_TTS;   // local testing without network: silent narration of a realistic length
const { MsEdgeTTS, OUTPUT_FORMAT } = FAKE ? {} : await import("msedge-tts");
async function speak(text, file) {
  if (FAKE) { ff(["-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", String((text.split(/\s+/).length / 2.7).toFixed(2)), "-c:a", "libmp3lame", file]); return; }
  const tts = new MsEdgeTTS();
  await tts.setMetadata("en-GB-RyanNeural", OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text.replace(/[<>&]/g, " "), { rate: "+8%" });
  const chunks = [];
  await new Promise((res, rej) => { audioStream.on("data", c => chunks.push(c)); audioStream.on("end", res); audioStream.on("close", res); audioStream.on("error", rej); setTimeout(() => rej(new Error("tts timeout")), 45000); });
  tts.close();
  const b = Buffer.concat(chunks); if (b.length < 2000) throw new Error("tts too short");
  await fs.writeFile(file, b);
}
let total = 0;
for (const [k, p] of parts.entries()) {
  p.mp3 = path.join(OUT, `a${k}.mp3`);
  await speak(p.say, p.mp3);
  p.d = dur(p.mp3) + 0.45; total += p.d;
}
// Keep it to about a minute: drop the detail sentence if the narration runs long
if (total > 72) {
  total = 0;
  for (const [k, p] of parts.entries()) {
    if (p.kind === "story") { p.say = `${["First", "Second", "Third", "Fourth", "Fifth"][p.i]}: ${p.s.title}. ${first(p.s.detail)}`; await speak(p.say, p.mp3); }
    p.d = dur(p.mp3) + 0.45; total += p.d;
  }
}

// 2) Slides
async function bg(p, k) {
  if (p.kind !== "story" || !p.s.img) return null;
  try {
    const r = await fetch(p.s.img, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 5000) return null;
    const f = path.join(OUT, `img${k}`); await fs.writeFile(f, buf); return f;
  } catch { return null; }
}
const esc = (f) => f.replace(/\\/g, "/").replace(/:/g, "\\:");
async function slide(p, k) {
  const frames = Math.ceil(p.d * FPS), lines = [];
  const txt = async (name, text) => { const f = path.join(OUT, `${name}${k}.txt`); await fs.writeFile(f, text); return esc(f); };
  const dt = (file, fontf, size, color, x, y, extra = "") => `drawtext=fontfile=${esc(fontf)}:textfile=${file}:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}:expansion=none:line_spacing=${Math.round(size * 0.28)}${extra}`;
  const center = async (name, arr, fontf, size, color, y0) => { for (const [j, t] of arr.entries()) lines.push(dt(await txt(name + j + "_", t), fontf, size, color, "(w-text_w)/2", `${y0}+${Math.round(j * size * 1.22)}`)); };
  if (p.kind === "intro") {
    await center("t", ["BUSINESS DESK"], FB, 54, "0xF2C14E", "h*0.30");
    await center("m", ["Morning", "Brief"], FB, 150, "white", "h*0.35");
    await center("d", [dayLong], FR, 52, "0xDDE3EA", "h*0.56");
    await center("s", ["Top 5 stories · 1 minute"], FR, 44, "0x9FB0C3", "h*0.61");
  } else if (p.kind === "outro") {
    await center("m", ["That's your", "brief."], FB, 120, "white", "h*0.34");
    await center("d", ["Open Business Desk", "for every story & the audio"], FR, 50, "0xDDE3EA", "h*0.52");
    await center("t", ["BUSINESS DESK"], FB, 46, "0xF2C14E", "h*0.78");
  } else {
    const s = p.s, tl = wrap(s.title, 22).slice(0, 4), xl = wrap(String(s.detail || "").replace(/\s+/g, " "), 38).slice(0, 5);
    lines.push(dt(await txt("n", `${p.i + 1}/${S.length}`), FB, 64, "0xF2C14E", "80", "h*0.49"));
    lines.push(dt(await txt("c", `${CAT[s.cat] || String(s.cat || "").toUpperCase()}${s.source ? "  ·  " + s.source : ""}`), FB, 38, "0x9FB0C3", "80", "h*0.49+92"));
    lines.push(dt(await txt("h", tl.join("\n")), FB, 80, "white", "80", "h*0.49+165"));
    lines.push(dt(await txt("x", xl.join("\n")), FR, 46, "0xDDE3EA", "80", `h*0.49+${205 + tl.length * 102}`));
    p.noImgMark = `${p.i + 1}`;
  }
  // progress bar
  lines.push(`drawbox=x=0:y=ih-14:w=iw*${((k + 1) / parts.length).toFixed(3)}:h=14:color=0xF2C14E@0.9:t=fill`);
  const img = await bg(p, k), out = path.join(OUT, `v${k}.mp4`);
  const base = "[0:v]";
  let filt;
  if (img) {
    filt = `${base}scale=${W * 1.25}:${H * 1.25}:force_original_aspect_ratio=increase,crop=${W * 1.25}:${H * 1.25},` +
      `zoompan=z='min(zoom+0.0007,1.12)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${FPS},` +
      `drawbox=x=0:y=0:w=iw:h=ih:color=black@0.35:t=fill,drawbox=x=0:y=ih*0.45:w=iw:h=ih*0.55:color=0x0B1622@0.82:t=fill,` + lines.join(",") + ",format=yuv420p[v]";
    ff(["-loop", "1", "-i", img, "-filter_complex", filt, "-map", "[v]", "-frames:v", String(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-r", String(FPS), out]);
  } else {
    const col = p.kind === "story" ? "0x13263A" : "0x0B1622";
    const big = p.kind === "story" ? `,drawtext=fontfile=${esc(FB)}:text='${p.noImgMark}':fontsize=620:fontcolor=0xF2C14E@0.18:x=(w-text_w)/2:y=h*0.06` : "";
    filt = `${base}drawbox=x=0:y=0:w=iw:h=ih*${p.kind === "story" ? 0.45 : 0}:color=0x1B3A57@0.9:t=fill${big},` + lines.join(",") + ",format=yuv420p[v]";
    ff(["-f", "lavfi", "-i", `color=c=${col}:s=${W}x${H}:r=${FPS}:d=${p.d.toFixed(2)}`, "-filter_complex", filt, "-map", "[v]", "-frames:v", String(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", out]);
  }
  p.mp4 = out;
}
for (const [k, p] of parts.entries()) await slide(p, k);

// 3) Join slides and narration (each part padded to its slide length)
const list = parts.map(p => `file '${p.mp4}'`).join("\n");
await fs.writeFile(path.join(OUT, "list.txt"), list);
ff(["-f", "concat", "-safe", "0", "-i", path.join(OUT, "list.txt"), "-c", "copy", path.join(OUT, "video.mp4")]);
const ains = parts.flatMap(p => ["-i", p.mp3]);
const af = parts.map((p, k) => `[${k}:a]aresample=44100,apad=whole_dur=${p.d.toFixed(2)}[a${k}]`).join(";") + ";" + parts.map((p, k) => `[a${k}]`).join("") + `concat=n=${parts.length}:v=0:a=1[a]`;
ff([...ains, "-filter_complex", af, "-map", "[a]", "-c:a", "aac", "-b:a", "96k", path.join(OUT, "audio.m4a")]);
ff(["-i", path.join(OUT, "video.mp4"), "-i", path.join(OUT, "audio.m4a"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "copy", "-shortest", "-movflags", "+faststart", path.join(OUT, "brief.mp4")]);
const size = (await fs.stat(path.join(OUT, "brief.mp4"))).size;
await fs.writeFile(path.join(OUT, "meta.json"), JSON.stringify({ day: dayLong, secs: Math.round(total), at: B.summary_at, edition: B.edition }));
console.log(`video: ${Math.round(total)} s, ${(size / 1048576).toFixed(1)} MB`);
