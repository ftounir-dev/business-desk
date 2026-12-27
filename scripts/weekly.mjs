// Business Desk: weekly security, settings and reliability check (run every Saturday night by the weekly-check task).
// Deterministic part: secrets, workflow settings, config, data files, code syntax, run history, tests.
// Writes data/weekly.json and prints a report. It changes nothing else.
import fs from "fs";
import path from "path";
import { execSync } from "child_process";

const ROOT = process.cwd(), REPO = "ftounir-dev/business-desk";
const F = [];   // findings: {sev: high|medium|low, area, what, fix}
const add = (sev, area, what, fix = "") => F.push({ sev, area, what, fix });
const sh = (c, o = {}) => { try { return execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300e3, maxBuffer: 256 * 1024 * 1024, ...o }); } catch (e) { return null; } };
const files = (sh("git ls-files") || "").split("\n").filter(Boolean);
const ageH = d => d ? (Date.now() - new Date(d)) / 36e5 : Infinity;
const read = f => { try { return fs.readFileSync(path.join(ROOT, f), "utf8"); } catch { return null; } };

/* 1. Security: secrets in the repository (tracked files and the last 200 commits' added lines) */
const SECRET = [
  [/AKIA[0-9A-Z]{16}/, "AWS key"], [/gh[pousr]_[A-Za-z0-9]{36,}/, "GitHub token"], [/github_pat_[A-Za-z0-9_]{40,}/, "GitHub token"],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic key"], [/sk-[A-Za-z0-9]{32,}/, "OpenAI-style key"], [/AIza[0-9A-Za-z_-]{35}/, "Google API key"],
  [/gsk_[A-Za-z0-9]{40,}/, "Groq key"], [/xox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"], [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, "private key"],
  [/EAA[A-Za-z0-9]{60,}/, "Meta/WhatsApp token"], [/"?(?:api[_-]?key|secret|password|access[_-]?token)"?\s*[:=]\s*"[A-Za-z0-9_\-]{20,}"/i, "hard-coded secret"]
];
for (const f of files) {
  if (/\.(png|jpe?g|gif|webp|mp3|mp4|ttf|otf|woff2?|pyc|ico)$/i.test(f) || f.startsWith("assets/")) continue;
  const t = read(f); if (!t || t.length > 6e6) continue;
  for (const [re, name] of SECRET) { const m = t.match(re); if (m && !/\$\{\{\s*secrets\./.test(t.slice(Math.max(0, m.index - 40), m.index + 40))) add("high", "security", `possible ${name} in ${f}`, "remove it, then Rayan rotates the key in the provider and in GitHub Secrets"); }
}
const hist = sh("git log -200 -p --no-color -U0 -- . ':(exclude)data' ':(exclude)assets'") || "";
for (const [re, name] of SECRET) if (re.test(hist.split("\n").filter(l => l.startsWith("+")).join("\n"))) add("high", "security", `possible ${name} in the last 200 commits' history`, "Rayan rotates that key (history keeps it even if deleted)");
if (files.some(f => /(^|\/)\.env|credentials|\.pem$|\.key$/i.test(f))) add("high", "security", "a credentials-like file is tracked", "remove it from git");
if (files.some(f => f.startsWith("node_modules/"))) add("medium", "security", "node_modules is tracked", "git rm -r --cached node_modules");
const gi = read(".gitignore") || ""; if (!/node_modules/.test(gi)) add("low", "settings", ".gitignore does not list node_modules", "add it");
if (files.some(f => /__pycache__|\.pyc$/.test(f))) add("low", "settings", "Python cache files are tracked", "git rm -r --cached scripts/__pycache__ and ignore it");

/* 2. Workflow settings */
for (const f of files.filter(f => /^\.github\/workflows\/.*\.ya?ml$/.test(f))) {
  const t = read(f) || "";
  if (!/^permissions:/m.test(t)) add("medium", "workflows", `${f}: no top-level permissions block`, "set permissions: contents: write (or read)");
  if (/pull_request_target/.test(t)) add("high", "workflows", `${f}: uses pull_request_target`, "remove it");
  if (/permissions:\s*write-all/.test(t)) add("high", "workflows", `${f}: write-all permissions`, "narrow to contents: write");
  for (const m of t.matchAll(/uses:\s*([^\s@]+)@(\S+)/g)) { if (!/^(actions|github)\//.test(m[1])) add("medium", "workflows", `${f}: third-party action ${m[1]}@${m[2]}`, "pin it to a full commit SHA"); if (/^(main|master|latest)$/.test(m[2])) add("medium", "workflows", `${f}: ${m[1]} not pinned (${m[2]})`, "pin a version"); }
  for (const m of t.matchAll(/npm install[^\n]*?\s([a-z@][\w./-]*)(?:@([\w.^~-]+))?(?=\s|$)/g)) if (!m[2] && !m[1].startsWith("--")) add("low", "workflows", `${f}: npm package ${m[1]} without a version`, "pin a version");
  if (/run:[^\n]*\$\{\{\s*github\.event\.(?:issue|comment|pull_request|head_commit)\.[^}]*\}\}/.test(t)) add("high", "workflows", `${f}: event text used directly in a shell command`, "pass it through env:");
  const jobsNoTimeout = Math.max(0, (t.match(/runs-on:/g) || []).length - (t.match(/^\s{4}timeout-minutes:/gm) || []).length);
  if (jobsNoTimeout) add("low", "workflows", `${f}: ${jobsNoTimeout} job(s) without timeout-minutes`, "add a job timeout");
}

// duplicate keys make GitHub reject a workflow file even though most YAML readers accept it
{ const py = `import sys,yaml
class L(yaml.SafeLoader): pass
def m(loader,node,deep=False):
    ks=[loader.construct_object(k,deep=deep) for k,_ in node.value]
    d=[k for k in ks if ks.count(k)>1]
    if d: raise Exception("duplicate key "+str(d[0])+" line "+str(node.start_mark.line+1))
    return yaml.SafeLoader.construct_mapping(loader,node,deep)
L.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,m)
for f in sys.argv[1:]:
    try: yaml.load(open(f),Loader=L)
    except Exception as e: print(f+": "+str(e).splitlines()[0])`;
  fs.writeFileSync("/tmp/bd-yaml.py", py);
  const wf = files.filter(f => /^\.github\/workflows\/.*\.ya?ml$/.test(f));
  const r = sh(`python3 /tmp/bd-yaml.py ${wf.join(" ")}`);
  if (r === null) add("low", "workflows", "YAML check could not run (python3 + pyyaml)"); else for (const l of r.split("\n").filter(Boolean)) add("high", "workflows", l, "GitHub rejects the file: remove the duplicate"); }

/* 3. Settings: config.json */
let cfg = null; try { cfg = JSON.parse(read("config.json")); } catch (e) { add("high", "settings", "config.json is not valid JSON: " + e.message, "fix it"); }
if (cfg) {
  const ids = new Set();
  for (const m of cfg.markets || []) { if (!m.id || !m.name || !m.unit) add("medium", "settings", `market ${m.id || "?"} lacks id/name/unit`); if (ids.has(m.id)) add("medium", "settings", `duplicate market id ${m.id}`); ids.add(m.id); }
  for (const s of cfg.static_rates || []) { if (!s.date || ageH(s.date) > 24 * 120) add("medium", "settings", `reference ${s.id} dated ${s.date || "?"} (over 4 months)`, "analyst desk refresh"); if (s.url && !/^https:\/\//.test(s.url)) add("low", "settings", `reference ${s.id} url is not https`); }
  const today = new Date().toISOString().slice(0, 10), fut = (cfg.agenda || []).filter(a => a.date && a.date >= today);
  if (fut.length < 2) add("medium", "settings", `only ${fut.length} upcoming agenda event(s)`, "analyst desk adds official dates");
  for (const a of cfg.agenda || []) { if (a.date && !/^\d{4}-\d{2}-\d{2}$/.test(a.date)) add("medium", "settings", `agenda date "${a.date}" is not YYYY-MM-DD`); if (!a.en || !a.fr || !a.ar) add("low", "settings", `agenda ${a.date} ${a.institution || ""} lacks en/fr/ar`); }
  for (const n of cfg.news || []) if (!(n.queries || []).length) add("medium", "settings", `news section ${n.cat} has no queries`);
}

/* 4. Data files: valid, fresh, not too large */
const FRESH = { "data/brief.json": 3, "data/widget.json": 3, "data/health.json": 3, "data/video.json": 14, "data/memo.json": 36, "data/analyst.json": 12, "data/history.json": 30 };
for (const f of files.filter(f => /^data\/.*\.json$/.test(f))) {
  const t = read(f); let j; try { j = JSON.parse(t); } catch (e) { add("high", "data", `${f} is not valid JSON`, "restore the last good version"); continue; }
  const kb = Buffer.byteLength(t) / 1024; if (kb > 4096) add("medium", "data", `${f} is ${Math.round(kb)} KB`, "trim it: the app loads it on phones");
  const at = j.at || j.generated_at || j.prices_at || (f === "data/analyst.json" ? Object.values(j).map(x => x && x.at).filter(Boolean).sort().pop() : null) || (sh(`git log -1 --format=%cI -- ${f}`) || "").trim() || null;
  if (FRESH[f] && ageH(at) > FRESH[f]) add(FRESH[f] <= 3 ? "high" : "medium", "data", `${f} last written ${Math.round(ageH(at))} h ago (limit ${FRESH[f]} h)`, "check the workflow / desk");
}
const H = (() => { try { return JSON.parse(read("data/health.json")); } catch { return null; } })();
if (H) for (const i of H.issues || []) if (i.sev !== "low") add(i.sev === "high" ? "high" : "medium", "health", `${i.where}: ${i.what}`, i.fix);

/* 5. Code: syntax of every script, unit checks */
for (const f of files.filter(f => /\.mjs$/.test(f))) if (sh(`node --check ${f}`) === null) add("high", "code", `${f} has a syntax error`);
for (const f of files.filter(f => /\.py$/.test(f))) if (sh(`python3 -m py_compile ${f}`) === null) add("medium", "code", `${f} does not compile`);
{ const html = read("index.html") || "", scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  scripts.forEach((s, k) => { fs.writeFileSync(`/tmp/bd-inline-${k}.js`, s); if (sh(`node --check /tmp/bd-inline-${k}.js`) === null) add("high", "code", `index.html inline script ${k + 1} has a syntax error`); }); }
const ck = sh("node scripts/checks.mjs") || ""; const cm = ck.match(/checks: (\d+) passed, (\d+) failed/);
if (!cm) add("high", "code", "checks.mjs did not run"); else if (+cm[2]) add("high", "code", `checks.mjs: ${cm[2]} test(s) failed`, ck.split("\n").filter(l => /FAIL|✗/.test(l)).slice(0, 3).join(" | "));
const sw = read("sw.js") || ""; if (!/bizdesk-v\d+/.test(sw)) add("medium", "code", "sw.js has no cache version", "");

/* 6. Reliability: last 7 days of workflow runs (public GitHub API) */
const runs = {};
try {
  const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  for (let page = 1; page <= 10; page++) {
    const u = `repos/${REPO}/actions/runs?per_page=100&page=${page}&created=>=${since}`;
    let j = null; const g = sh(`gh api "${u}" --jq '{workflow_runs: [.workflow_runs[] | {name, status, conclusion, created_at, updated_at, run_started_at}]}'`); if (g) { try { j = JSON.parse(g); } catch {} }
    if (!j) { const r = await fetch("https://api.github.com/" + u, { headers: { "User-Agent": "business-desk-weekly" } }); if (!r.ok) { add("medium", "reliability", "GitHub API " + r.status + ": run history not read"); break; } j = await r.json(); } for (const x of j.workflow_runs || []) (runs[x.name] = runs[x.name] || []).push(x);
    if ((j.workflow_runs || []).length < 100) break;
  }
} catch (e) { add("low", "reliability", "run history not read: " + e.message); }
const rel = {};
for (const [name, L] of Object.entries(runs)) {
  const done = L.filter(x => x.status === "completed"), bad = done.filter(x => !["success", "skipped", "cancelled"].includes(x.conclusion));
  const mins = done.map(x => (new Date(x.updated_at) - new Date(x.run_started_at || x.created_at)) / 6e4).sort((a, b) => a - b);
  const times = L.map(x => new Date(x.created_at).getTime()).sort((a, b) => a - b); let gap = 0; for (let i = 1; i < times.length; i++) gap = Math.max(gap, (times[i] - times[i - 1]) / 36e5);
  rel[name] = { runs: L.length, failed: bad.length, fail_pct: done.length ? +(100 * bad.length / done.length).toFixed(1) : null, median_min: mins.length ? +mins[Math.floor(mins.length / 2)].toFixed(1) : null, max_min: mins.length ? +mins[mins.length - 1].toFixed(1) : null, longest_gap_h: +gap.toFixed(1) };
  if (rel[name].fail_pct > 10) add("high", "reliability", `${name}: ${bad.length} of ${done.length} runs failed this week (${rel[name].fail_pct}%)`, "read the failed runs' logs");
  else if (bad.length) add("medium", "reliability", `${name}: ${bad.length} failed run(s) this week`, "read the failed runs' logs");
  if (/Update/.test(name) && gap > 3) add("medium", "reliability", `${name}: a ${gap.toFixed(1)} h gap without runs`, "check the schedule and the on-time kick task");
  if (/Prices/.test(name) && gap > 1) add("medium", "reliability", `${name}: a ${gap.toFixed(1)} h gap without price refresh`, "check prices.yml");
}
if (!Object.keys(runs).length) add("medium", "reliability", "no workflow runs found for the last 7 days");

/* report */
const rank = { high: 0, medium: 1, low: 2 }; F.sort((a, b) => rank[a.sev] - rank[b.sev]);
const out = { at: new Date().toISOString(), counts: { high: F.filter(x => x.sev === "high").length, medium: F.filter(x => x.sev === "medium").length, low: F.filter(x => x.sev === "low").length }, checks: cm ? `${cm[1]} passed, ${cm[2]} failed` : "not run", reliability: rel, findings: F };
fs.writeFileSync(path.join(ROOT, "data", "weekly.json"), JSON.stringify(out, null, 1));
console.log(`weekly: ${out.counts.high} high, ${out.counts.medium} medium, ${out.counts.low} low · checks ${out.checks}`);
for (const [n, r] of Object.entries(rel)) console.log(`  ${n}: ${r.runs} runs, ${r.failed} failed, median ${r.median_min} min, max ${r.max_min} min, longest gap ${r.longest_gap_h} h`);
for (const x of F) console.log(`  [${x.sev}] ${x.area}: ${x.what}${x.fix ? " -> " + x.fix : ""}`);
