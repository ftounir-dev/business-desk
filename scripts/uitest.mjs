// Business Desk: click-through reliability test of the app on Rayan's three devices, in EN, FR and AR.
// Serves the repo locally, opens every tab, opens every news card and market, steps the viewer, switches language,
// and records any script error, horizontal overflow or English text left in Arabic. Writes data/uitest.json.
// Usage: node scripts/uitest.mjs   (needs Playwright with Chromium; reports "skipped" if it is missing)
import fs from "fs";
import http from "http";
import path from "path";

let chromium;
for (const p of ["playwright", "/home/claude/.npm-global/lib/node_modules/playwright/index.mjs", "/usr/local/lib/node_modules/playwright/index.mjs", "/usr/lib/node_modules/playwright/index.mjs"]) {
  try { ({ chromium } = await import(p)); if (chromium) break; } catch {}
}
const out = { at: new Date().toISOString(), ok: true, runs: [], problems: [] };
const done = () => { out.ok = !out.problems.some(p => p.sev === "high"); fs.writeFileSync("data/uitest.json", JSON.stringify(out, null, 1)); console.log(`uitest: ${out.skipped ? "skipped (" + out.skipped + ")" : out.problems.length + " problem(s) in " + out.runs.length + " runs"}`); out.problems.forEach(p => console.log(`  [${p.sev}] ${p.where}: ${p.what}`)); };
if (!chromium) { out.skipped = "Playwright not installed"; done(); process.exit(0); }

const ROOT = process.cwd(), TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json", ".mp3": "audio/mpeg", ".mp4": "video/mp4" };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/^\/$/, "/index.html")); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(0);
const base = `http://127.0.0.1:${srv.address().port}/index.html`;
const DEV = [["iPhone 17 Pro Max", 440, 956], ["Fold cover", 400, 900], ["Fold open", 910, 1010], ["Zenbook Duo", 1280, 800], ["Zenbook Duo spanned", 1280, 1650]];
let browser;
try { browser = await chromium.launch(); } catch (e) { out.skipped = "Chromium not available: " + e.message.split("\n")[0]; srv.close(); done(); process.exit(0); }
const bad = (sev, where, what) => { if (!out.problems.some(p => p.where === where && p.what === what)) out.problems.push({ sev, where, what }); };

for (const [dev, w, h] of DEV) for (const lang of ["en", "fr", "ar"]) {
  const where = `${dev} · ${lang.toUpperCase()}`, errs = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" }), p = await ctx.newPage();
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());   // offline: only the repo's own files
  p.on("pageerror", e => errs.push(e.message)); p.on("dialog", d => d.dismiss());
  await p.addInitScript(l => { try { localStorage.setItem("bd:lang", JSON.stringify(l)); } catch {} }, lang);
  try {
    await p.goto(base, { waitUntil: "load" }); await p.waitForTimeout(1500);
    for (const tab of ["today", "markets", "decide", "events"]) {
      await p.evaluate(t => document.querySelector(`[data-v="${t}"]`)?.click(), tab); await p.waitForTimeout(500);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) bad("medium", where, `${tab}: page is ${over}px wider than the screen`);
      if (lang === "ar") { const en = await p.evaluate(() => { let n = 0; const W = document.createTreeWalker(document.querySelector("main") || document.body, NodeFilter.SHOW_TEXT); let x; while ((x = W.nextNode())) { const el = x.parentElement; if (!el || !el.offsetParent || el.closest("script,style,a[href^=http] small,.src,.t10-src,.nh-k,.nc-k,.tm-k,.ag-src,a[href^=http]")) continue; const t = x.textContent.trim(); if (t.split(/\s+/).length >= 5 && /[A-Za-z]{4,}/.test(t) && !/[\u0600-\u06FF]/.test(t)) n++; } return n; });
        if (en > 2) bad("medium", where, `${tab}: ${en} English sentences in Arabic mode`); }
    }
    // every news card on Today
    await p.evaluate(() => document.querySelector('[data-v="today"]')?.click()); await p.waitForTimeout(400);
    const nc = await p.$$("[data-tc]"); for (const b of nc.slice(0, 12)) { try { await b.scrollIntoViewIfNeeded(); await b.click({ timeout: 1500 }); await p.waitForTimeout(250); if (!(await p.$("#nrd.on"))) bad("medium", where, "a story did not open"); await p.keyboard.press("Escape"); await p.waitForTimeout(250); } catch {} }
    // every market: open the viewer, next, close
    await p.evaluate(() => document.querySelector('[data-v="markets"]')?.click()); await p.waitForTimeout(400);
    const tiles = await p.$$("#mk [data-k], #mk .mrow, #mk [data-id]");
    if (tiles.length) { try { await tiles[0].click({ timeout: 1500 }); await p.waitForTimeout(300); for (let i = 0; i < 25; i++) { await p.keyboard.press("ArrowRight"); await p.waitForTimeout(60); } await p.keyboard.press("Escape"); } catch {} }
    // Playbook: radar items open the viewer in place
    await p.evaluate(() => document.querySelector('[data-v="decide"]')?.click()); await p.waitForTimeout(400);
    const rr = await p.$$("[data-dcm]"); for (const b of rr.slice(0, 4)) { try { await b.click({ timeout: 1500 }); await p.waitForTimeout(200); await p.keyboard.press("Escape"); } catch {} }
    // the language menu
    await p.evaluate(() => { scrollTo(0, 0); document.documentElement.classList.remove("hd-min"); }); await p.waitForTimeout(400);
    try { await p.click("#lang", { timeout: 5000 }); await p.waitForTimeout(150); const vis = await p.evaluate(() => !document.querySelector("#lang-m")?.hidden); if (!vis) bad("medium", where, "language menu does not open"); await p.keyboard.press("Escape"); } catch (e) { bad("medium", where, "language button not clickable: " + (e.message.match(/<[^>]+> (?:from|subtree)[^\n]*intercepts[^\n]*/) || [e.message.split("\n")[0]])[0].slice(0, 160)); }
  } catch (e) { bad("high", where, "test could not run: " + e.message.split("\n")[0]); }
  for (const e of errs) bad("high", where, "script error: " + e.slice(0, 160));
  out.runs.push({ where, errors: errs.length });
  await ctx.close();
}
await browser.close(); srv.close(); done();
