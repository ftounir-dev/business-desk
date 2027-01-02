// Writes data/video.json: the English video and, when they were made, its French and Arabic editions (the app plays the one in its language)
import fs from "node:fs";
const CDN = process.env.BD_CDN, b = JSON.parse(fs.readFileSync("data/brief.json", "utf8"));
const st = (dir) => { try { return JSON.parse(fs.readFileSync(dir + "/plan.json", "utf8")).segments.filter(x => x.kind === "story").map(x => ({ title: x.title || "", kicker: x.kicker || "", location: x.location || "" })); } catch { return []; } };
const out = { at: new Date().toISOString(), edition: b.edition || "", stories: st("/tmp/bd-video"), url: `${CDN}/business-desk.mp4`, langs: {} };
for (const L of ["fr", "ar"]) if (fs.existsSync(`/tmp/media/business-desk-${L}.mp4`)) out.langs[L] = { url: `${CDN}/business-desk-${L}.mp4`, stories: st(`/tmp/bd-video-${L}`) };
fs.writeFileSync("data/video.json", JSON.stringify(out, null, 1));
console.log("video.json: en" + Object.keys(out.langs).map(l => " " + l).join(""));
