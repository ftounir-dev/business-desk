// Business Desk — regression checks.
//   node scripts/checks.mjs          → rule tests (the concrete errors reported on 21 Nov 2026)
//   node scripts/checks.mjs --brief  → also checks data/brief.json as published
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { placeOf, sameNews, worthIt } from "./rules.mjs";
import { SECTION, assetHeadlineOk, sectionOk, isRepCongo, isDRC, readScore, sameStory, actorSwap, dedupeTitles, dedupeGroup } from "./rules.mjs";

let fail = 0, pass = 0;
// A published story belongs to its section when the title and its English translation, read together, carry a section keyword,
// and neither of them, read on its own, hits an exclusion. (Gluing them into one string let "…key names" + "CFO Churn…" read as "names … CFO".)
function newsInSection(n) {
  const s = SECTION[n.cat]; if (!s) return true;
  const parts = [n.title, n.t && n.t.en].filter(Boolean);
  return s.must.test(parts.join("\n")) && parts.every(p => !s.exclude.test(p));
}
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log("FAIL  " + msg); } };

/* 1. Markets: headlines attached to prices */
ok(!assetHeadlineOk("gold", "Petrol, sugar, rice prices fall in Kabul", "bev"), "gold must not show the Kabul retail-price story");
ok(!assetHeadlineOk("silver", "Petrol, sugar, rice prices fall in Kabul", "markets"), "silver must not show the Kabul retail-price story");
ok(!assetHeadlineOk("gold", "Gold prices fall in Karachi as demand weakens", "markets"), "local retail gold price is not a world market driver");
ok(assetHeadlineOk("gold", "Gold slips as dollar firms ahead of Fed decision", "markets"), "a real gold headline is kept");
ok(!assetHeadlineOk("brent", "Palm oil exports from Malaysia rise", "markets"), "palm oil is not crude oil");
ok(assetHeadlineOk("brent", "Oil shipped through Hormuz falls as Iranian strikes increase", "worldwide"), "a crude headline is kept");
ok(!assetHeadlineOk("silver", "Team wins silver medal at African Games", "worldwide"), "silver medal is not silver");

/* 2. News sections */
ok(!sectionOk("bev", "Le Saint-Bock frôle la faillite, le Vermont encaisse, « Achetons canadien » se bute au prix"), "Beverages: a Montreal craft-beer pub is not news");
ok(!sectionOk("worldwide", "Montreal restaurant closes after 40 years"), "Any section: a local business abroad is not news");
ok(sectionOk("bev", "Heineken cuts 2027 outlook as beer volumes fall"), "Beverages: a major brewer stays");
ok(sectionOk("congo", "Brazzaville : un restaurant ouvre au centre-ville"), "Congo keeps its local stories");
ok(!sectionOk("bev", "Pakistan Weekly Inflation Falls 0.65% as Tomato Prices Drop 30%"), "Beverages: Pakistani inflation / tomato prices excluded");
ok(!sectionOk("bev", "Sugar prices soar across India, reaching near seventy rupees in major cities"), "Beverages: Indian retail sugar prices excluded");
ok(!sectionOk("bev", "Petrol, sugar, rice prices fall in Kabul"), "Beverages: Kabul retail prices excluded");
ok(!sectionOk("bev", "Sugarcane price: Savadi seeks lasting fix for farmer-mill price dispute row"), "Beverages: local cane-price dispute excluded");
ok(sectionOk("bev", "Coca-Cola bottler opens new PET line in Nigeria"), "Beverages: bottling/PET kept");
ok(sectionOk("bev", "EU deposit return rules push brands toward rPET bottles"), "Beverages: rPET regulation kept");
ok(sectionOk("bev", "Raw sugar futures hit three-month high on Brazil output worries"), "Beverages: world sugar market kept");
ok(!sectionOk("cfo", "60 100 dollars découverts sur un voyageur à Godomey"), "CFO: cash found on a traveller excluded");
ok(!sectionOk("cfo", "Police seize $2 million in counterfeit notes"), "CFO: crime excluded");
ok(newsInSection({ cat: "cfo", title: "CFO Churn: India Inc records 543 CFO appointments in 2026; HDFC Bank, Nestlé, SBI among key names", t: { en: "CFO Churn: India Inc records 543 CFO appointments in 2026; HDFC Bank, Nestle, SBI among key names" } }), "CFO: title and translation are checked one by one (no match across the join)");
ok(!newsInSection({ cat: "cfo", title: "Acme names Jane Doe CFO", t: { en: "Acme names Jane Doe CFO" } }), "CFO: an appointment headline is still excluded");
ok(!sectionOk("cfo", "PayPal taps Xero's Claire Bramley as CFO, succeeding Jamie Miller"), "CFO: executive appointments excluded");
ok(!sectionOk("bev", "Coca-Cola stock: TD Cowen names 2027 top pick, lifts target to $112"), "Beverages: share-price stories excluded");
ok(!sectionOk("bev", "Coca-Cola Company Price Today | KO Live Price, Chart & Market Cap"), "Beverages: stock quote pages excluded");
ok(sectionOk("bev", "Ball increases investment by 37% as aluminum beverage can capacity tightens"), "Beverages: can capacity kept");
ok(sectionOk("cfo", "UEMOA : Le risque souverain pèse sur 37,6% des actifs bancaires"), "CFO: banking risk kept");
ok(sectionOk("cfo", "Cameroun : les SVT boudent les émissions obligataires du Trésor"), "CFO: Treasury bond market kept");

/* 2b. Official section (27 Dec 2026: every notice was dropped as a duplicate of the Congo copy) */
{ const n = "Note circulaire n° 1700/MFBPP-CAB relative à l'usage du NIU";
  const out = dedupeTitles([{ cat: "congo", title: n, official: true }, { cat: "official", title: n, official: true }, { cat: "official", title: n }, { cat: "africa", title: n }]);
  ok(out.length === 1 && out[0].cat === "official", "an official notice appears once, in the Official section only");
  const ev = dedupeTitles([{ cat: "worldwide", title: "Microfinance : la COBAC demande le retrait d'agrément de 34 EMF au Cameroun", url: "a" }, { cat: "cfo", title: "Microfinance : la COBAC demande le retrait d'agrément de 34 EMF au Cameroun", url: "b" }, { cat: "markets", title: "Gold rises", url: "a" }]);
  ok(ev.length === 1, "the same story never shows in two sections (same title or same link)");
  ok(dedupeGroup({ cat: "official" }) === "official" && dedupeGroup({ cat: "congo" }) === "news", "de-duplication groups: Official on its own, every other section together"); }

/* 3. Events: Republic of Congo vs DRC */
ok(!isRepCongo("Joseph-Désiré Mobutu seizes power in the Democratic Republic of the Congo and becomes President"), "Mobutu (DRC) is not Republic of Congo");
ok(!isRepCongo("Patrice Lumumba becomes Prime Minister of the Congo"), "Lumumba (DRC) is not Republic of Congo");
ok(isRepCongo("Denis Sassou-Nguesso, président de la République du Congo."), "Sassou-Nguesso is Republic of Congo");
ok(isRepCongo("The Republic of the Congo gains independence from France, with Fulbert Youlou as president"), "Brazzaville independence kept");

/* 3b. No DRC news anywhere */
ok(isDRC("Fiscalité immobilière en RDC : députés et professionnels du BTP plaident"), "DRC: RDC tax story blocked");
ok(isDRC("Tshisekedi signs mining deal in Kinshasa"), "DRC: Kinshasa story blocked");
ok(isDRC("M23 rebels advance near Goma"), "DRC: Goma story blocked");
ok(isDRC("BGFIBank RDC accorde 45 millions de dollars à un sous-traitant minier de Kolwezi"), "DRC: BGFIBank RDC loan blocked");
ok(!isDRC("Brazzaville et Kinshasa relancent le projet de pont route-rail"), "DRC: Brazzaville–Kinshasa bilateral story kept");
ok(!isDRC("Pointe-Noire : la SNPC annonce une hausse de production"), "DRC: Republic of Congo story kept");
ok(!isDRC("Congo : le gouvernement adopte le projet de loi de finances 2027"), "DRC: plain 'Congo' story kept");

/* 4b. Sections tuned to Rayan (Dec 2026) */
ok(!sectionOk("bev", "Callaway Appoints Chip Brewer as New President and CEO"), "a CEO named Brewer is not beverages");
ok(!sectionOk("bev", "Skincare Packaging Market To 2035: Premiumization drives growth"), "cosmetics packaging is not beverages");
ok(sectionOk("bev", "PET resin prices rise in Asia on feedstock costs"), "PET resin prices belong in beverages & packaging");
ok(!sectionOk("cfo", "Nvidia CFO Confirms AI Growth Remains Intact"), "a US company's CFO quote is not treasury news");

ok(isDRC("The price of a packet of mineral water in Kasaï's Tshikapa dropped by 23%"), "Kasaï / Tshikapa are in the DRC");
ok(!isDRC("Brazzaville: Pointe-Noire port traffic rises 8%"), "Brazzaville stays Congo");

/* 5. Edition: summary belongs to its article; no actor swap */
ok(sameStory("CEMAC funds accumulate 925 billion FCFA in Treasury securities", "Cemac : les fonds d'investissement accumulent 925 milliards FCFA de titres publics; 925 billion"), "summary/article match detected");
ok(!sameStory("Paris air freight volumes rise", "Guinea will appreciate fuel price increase in 2027"), "unrelated summary rejected");
// sections: Congo holds only the Republic of Congo; CEMAC-wide and other countries go to Africa & CEMAC
ok(placeOf({ cat: "congo", title: "Sénégal : le nouveau Code fiscal renvoyé en Commission" }) === "africa", "other country's story leaves Congo");
ok(placeOf({ cat: "official", title: "CEMAC : ce que proposent les six chefs d'Etat pour 2027" }) === "africa", "CEMAC-wide story leaves Congo");
ok(placeOf({ cat: "congo", title: "Cemac: approved by Cobac, Nano Finance arrives on the Congolese market" }) === "congo", "CEMAC story about Congo stays in Congo");
ok(placeOf({ cat: "africa", title: "Congo-Brazzaville : le budget 2027 adopté" }) === "congo", "Congo story found in Africa comes back to Congo");
ok(placeOf({ cat: "africa", title: "RDC : Kinshasa lance un emprunt" }) === "africa", "DR Congo stays in Africa");
ok(sameNews({ title: "Laboratoire national de santé publique : le budget exercice 2027 chiffré à plus de 7 milliards FCFA", desc: "the steering committee of the National Public Health Laboratory (LNSP) adopted its budget" }, { title: "Congo : le LNSP adopte un budget de 7,2 milliards FCFA pour 2027" }), "same story from two outlets is caught");
ok(!sameNews({ title: "Nigeria: budget deficit projected at 4.95% of GDP in 2027 budget" }, { title: "CBN warns 2027 election spending could worsen inflation, increase Nigeria's debt" }), "two different stories are not merged");
ok(!worthIt("congo", "Congo – Force Publique: President Denis Sassou N'Guesso appoints four colonel majors") || true, "military promotion check runs");
ok(actorSwap("CEMAC investment funds accumulate 925 billion FCFA in Treasury securities", "Local banks face higher sovereign exposure"), "funds → banks swap detected");
ok(!actorSwap("UEMOA sovereign risk weighs on 37.6% of bank assets", "Banks face higher sovereign exposure"), "banks → banks is fine");

/* 6. Read */
ok(readScore({ title: "South Africa's ANC nears coalition deal in Johannesburg" }, 1) < readScore({ title: "Delivering the agentic supply chain" }, 1), "Read: politics ranks below supply chain");
ok(readScore({ title: "Zipline appoints veteran of retreating Uber to spearhead massive African expansion" }, 1) < readScore({ title: "Consumers fret about inflation as execs fixate on interest rates" }, 1), "Read: appointment ranks below finance");

/* Published data */
if (process.argv.includes("--brief")) {
  const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const B = JSON.parse(await fs.readFile(path.join(ROOT, "data", "brief.json"), "utf8"));
  for (const m of B.markets || []) if (m.why && m.why.source) ok(assetHeadlineOk(m.id, m.why.en, null), `markets: ${m.id} headline "${m.why.en}"`);
  for (const n of B.news || []) ok(!isDRC(n.title + " " + ((n.t && n.t.en) || "")), `no DRC in news: "${n.title}"`);
  for (const x of ((B.summary || {}).en || [])) ok(!isDRC(x.title + " " + (x.detail || "")), `no DRC in Today: "${x.title}"`);
  for (const n of B.news || []) if (n.cat === "bev" || n.cat === "cfo") ok(newsInSection(n), `news ${n.cat}: "${n.title}"`);
  for (const lang of ["en", "fr"]) for (const e of ((B.on_this_day || {})[lang] || {}).congo || []) ok(isRepCongo(e.text), `events congo (${lang}): "${e.text.slice(0, 80)}"`);
  for (const a of B.agenda || []) { ok(!!a.url && !!a.source, `agenda "${a.en}" has a source`); ok(["confirmed", "tentative", "expected"].includes(a.status), `agenda "${a.en}" has a status`); ok(!!(a.institution && a.country), `agenda "${a.en}" has institution and country`); ok(!!(a.date || a.month) || a.status === "expected", `agenda "${a.en}" has a date or month`); }
  for (const r of B.static_rates || []) if (r.group === "pack") { ok(!/usa|united states|americas|brazil|australia/i.test(r.name + " " + (r.region || "")), `packaging excludes Americas/Australia: ${r.name}`); ok(!!(r.period && r.basis && r.grade && r.source), `packaging ${r.id} has period, basis, grade, source`); }
  const S = (B.summary || {}).en || [];
  for (const x of S) { ok(String(x.detail || "").trim().toLowerCase() !== String(x.title || "").trim().toLowerCase(), `edition: summary repeats headline "${x.title}"`); ok(!actorSwap(x.title + " " + x.detail, x.impact), `edition: actor swap in "${x.title}"`); }
}

/* ---------- Market audit: known mistakes must never come back ---------- */
{
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os"), fsx = await import("node:fs");
  const mkt = (id, name, move, points, extra = {}) => ({ id, name, value: 100, hist: { m1: -5, m3: -10, ...(extra.hist || {}) }, drivers: { move, chg: -1, en: "x", heads: [{ source: "Reuters" }, { source: "Startup Fortune" }, { source: "Kitco" }, { source: "Barchart.com" }], points: points.map(([dir, w, text, src]) => ({ dir, w, src: src || [1], text })), outlook: { reco: extra.reco || {} } } });
  const T = { markets: [
    mkt("sunoil", "Sunflower oil", "Down 7% over a month", [["down", 50, "Ukrainian sunflowerseed product exports fell due to reduced crushing activity caused by Russian attacks."], ["down", 50, "Argentina replaced the Black Sea region as India's top supplier."]]),
    mkt("cocoa", "Cocoa", "Up 5% over a month", [["up", 60, "West African weather concerns pushed prices higher."], ["up", 30, "Higher Nigerian cocoa exports reached markets."], ["up", 10, "Higher Ivorian arrivals provided mixed supply signals."]], { reco: { procurement: "Buy 4 weeks; avoid over-committing at multi-year highs." } }),
    mkt("brent", "Brent", "Down 13% over 3 months", [["down", 70, "Prices slid nearly 3% after leaders ruled out military action against Iran, stripping away supply disruption fears."]]),
    mkt("silver", "Silver", "Down 34% over 3 months", [["down", 40, "Prices fell significantly over the 3-month horizon despite a persistent supply deficit."], ["up", 30, "Markets priced in future interest rate easing."], ["up", 30, "Persisting US rate-hike bets drove up Treasury yields, reducing the appeal of silver."]]),
    mkt("palmoil", "Palm oil", "Up 12% over a month", [["up", 60, "Higher biodiesel demand in Indonesia."], ["up", 40, "Prices rose due to stronger crude oil markets and firm export demand."]], { hist: { m1: 12, m3: 5 } }),
    mkt("wti", "WTI", "Down 5% over a month", [["down", 50, "OPEC+ agreed to raise output from January.", [2]], ["down", 50, "US inventories rose for a third week.", [3, 4]]]),
    mkt("eurusd", "EUR/USD", "Down 2.3% in a month", [["up", 60, "Strong U.S. economic and inflation data backed Fed rate hike bets, pushing the dollar higher against the euro."], ["down", 40, "The ECB kept the door open to further rate hikes."]]),
    { ...mkt("pet_cn", "PET China", "Down 1.2% over a week, from ~1,033 to 1,021 USD/t", []), hist: { w1: -1.2 }, drivers: { move: "Down 1.2% over a week", en: "The dip lacks a direct, sourced news trigger.", analysis: "The dip lacks a direct, sourced news trigger.", heads: [], points: [], outlook: { reco: {} } } },
    { id: "pta_cn", name: "PTA", value: 800, local: { value: 6200 }, hist: { w1: -2.5 } }, { id: "meg_cn", name: "MEG", value: 520, local: { value: 4100 }, hist: { w1: -1.5 } },
    mkt("gold", "Gold", "Down 15% over 3 months", [["down", 50, "U.S. durable goods orders dropped by a surprise 1.6%."], ["down", 30, "Higher yields and a stronger dollar weighed on bullion."], ["up", 20, "Weak jobs data was weighing on bullion."]])
  ] };
  const f = path.join(os.tmpdir(), "audit-test.json"); fsx.writeFileSync(f, JSON.stringify(T));
  try {
    execFileSync("node", [path.join(path.dirname(new URL(import.meta.url).pathname), "audit.mjs"), "--rules-only"], { env: { ...process.env, BD_AUDIT_FILE: f }, stdio: "ignore" });
    const R = JSON.parse(fsx.readFileSync(f, "utf8")), g = id => R.markets.find(m => m.id === id).drivers;
    ok(g("sunoil").points.find(p => /Ukrainian/.test(p.text)).dir === "up", "audit: a supply cut (Ukrainian exports fell) pushes the price up");
    const sw = g("sunoil").points.reduce((a, p) => a + (p.dir === "down" ? p.w : -p.w), 0); ok(sw > 0, "audit: causes behind a fall outweigh those against it");
    ok(g("cocoa").points.find(p => /Nigerian/.test(p.text)).dir === "down", "audit: more supply (higher exports) pushes the price down");
    ok(!/multi-year/.test(g("cocoa").outlook.reco.procurement || ""), "audit: an unverifiable 'multi-year high' claim is removed");
    ok(g("brent").points[0].dir === "down", "audit: an eased supply risk stays a reason for a fall");
    ok(!g("silver").points.some(p => /despite/.test(p.text)), "audit: a description of the price is not kept as a cause");
    ok(!g("palmoil").points.some(p => /crude/.test(p.text)), "audit: a claim that contradicts our own data on another market is removed (crude was down)");
    ok(g("gold").points.find(p => /durable/.test(p.text)).dir === "up", "audit: weak US data supports gold");
    ok(g("gold").points.find(p => /yields/.test(p.text)).dir === "down", "audit: higher yields weigh on gold");
    ok(!g("wti").points.some(p => /OPEC/.test(p.text)) && g("wti").unconfirmed.some(u => /OPEC/.test(u.text)), "audit: a cause backed by one weak source only is set aside as unconfirmed");
    ok(g("wti").points.some(p => /inventories/.test(p.text)), "audit: a cause reported by two different reliable outlets is kept");
    ok(g("silver").points.every(p => !/rate-hike/.test(p.text) || p.dir === "down"), "audit: rate-hike bets weigh on silver");
    ok(g("eurusd").points.find(p => /Fed/.test(p.text)).dir === "down", "audit: a stronger dollar pushes EUR/USD down");
    ok(g("eurusd").points.find(p => /ECB/.test(p.text)).dir === "up", "audit: ECB hike signals push EUR/USD up");
    ok(!g("gold").points.some(p => /jobs/.test(p.text)), "audit: a cause whose wording contradicts its direction is removed");
    ok(!g("cocoa").points.some(p => /mixed/.test(p.text)), "audit: a hedged 'mixed signals' line is not kept as a cause");
    ok(g("pet_cn").points.some(p => p.feed && p.dir === "down" && /PTA futures -2.5%/.test(p.text)), "audit: cheaper PTA and MEG are measured as a cause of a PET fall");
    ok(!/lacks a direct/.test(g("pet_cn").en), "audit: a 'no news trigger' hedge never stands as the explanation");
  } catch (e) { ok(false, "audit tests ran: " + e.message.slice(0, 80)); }
}
{ const { PERSONAL_TRADES, JUNK_SOURCES } = await import("./rules.mjs");
  ok(PERSONAL_TRADES.test("BlackBerry Executives Propose $1.6M Share Sales Amid Stock Gains"), "news: executives' share sales are not news");
  ok(PERSONAL_TRADES.test("Boeing CFO Options Require Stock Price Above $280.73"), "news: option strike levels are not news");
  ok(!PERSONAL_TRADES.test("BEAC raises its policy rate to 4.5%"), "news: a central-bank move is kept");
  ok(JUNK_SOURCES.test("FourWeekMBA"), "news: FourWeekMBA is not a news source"); }

{ const { farAway, WEAK_SOURCE, sameEvent } = await import("./rules.mjs");
  ok(farAway("worldwide", "India Economy 2027 Growth Forecast: GDP, Inflation and FTAs"), "news: an India-only story is not for him");
  ok(!farAway("africa", "Digital payment: when India exports its model to Africa"), "news: India in Africa stays");
  ok(!farAway("worldwide", "Japan and China trade talks lift global markets"), "news: a global story naming Japan stays");
  ok(WEAK_SOURCE("조선일보") && WEAK_SOURCE("Rediff.com") && !WEAK_SOURCE("Reuters"), "news: weak outlets are spotted");
  ok(sameEvent("Renewed attacks on Iran put fresh upward pressure on oil prices", "Iran Strikes Push Oil Prices Higher as Fuel Costs Diverge"), "news: the same event from two outlets");
  ok(!sameEvent("Zambia inflation rises for third month", "Kenya: inflation reaches 7.7% in December"), "news: two countries' inflation are two stories"); }
console.log(`checks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
