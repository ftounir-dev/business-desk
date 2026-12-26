// Business Desk — how much each news outlet can be trusted.
// Tier 1: official bodies, exchanges, global news wires and specialist price-reporting agencies (their reports are checked
//         before publication and markets trade on them).
// Tier 2: established business and trade media.
// Tier 3: everything else (blogs, aggregators, unknown sites, press-release wires): never enough on its own.
const T1 = [
  /\breuters\b/i, /\bbloomberg\b/i, /\bafp\b|agence france[- ]presse/i, /\bassociated press\b|^ap news$/i, /wall street journal|\bwsj\b/i, /financial times|\bft\.com\b/i,
  /\bnikkei\b/i, /dow jones/i, /\bthe economist\b/i, /\bbbc\b/i, /new york times/i,
  /\bargus\b/i, /s&p global|platts/i, /\bicis\b/i, /fastmarkets/i, /oils? (&|and) fats international/i, /opis\b/i,
  /\busda\b/i, /\beia\b|energy information administration/i, /\biea\b|international energy agency/i, /\bopec\b/i, /\bfao\b/i, /\bmpob\b|malaysian palm oil board/i, /\bgapki\b/i,
  /federal reserve|\bfed\b/i, /european central bank|\becb\b/i, /\bbeac\b|banque des [ée]tats de l'afrique centrale/i, /\bcobac\b/i, /\bimf\b|\bfmi\b|international monetary fund|fonds mon[ée]taire/i, /world bank|banque mondiale/i,
  /central bank|banque centrale|центральный банк/i, /minist[èe]re des finances|ministry of finance/i, /\bcme group\b/i, /\bice\b|intercontinental exchange/i, /\bbursa malaysia\b/i
];
const T2 = [
  /\bcnbc\b/i, /marketwatch/i, /barron/i, /\bforbes\b/i, /\bfortune\b$/i, /business insider/i, /yahoo finance/i, /\bnasdaq\b/i, /morningstar/i, /\bkitco\b/i, /barchart/i,
  /investing\.com/i, /fxempire/i, /\bstonex\b/i, /rigzone/i, /oilprice/i, /energynow/i, /\bmint\b|livemint/i, /economic times/i, /business standard/i, /hindu businessline/i, /\bscmp\b|south china morning post/i,
  /plastics news/i, /chemanalyst/i, /polymerupdate/i, /\bmintec\b/i, /ukragroconsult|украгроконсалт/i, /agrolatam/i, /western producer/i, /bioenergy times/i, /successful farming/i, /farm progress/i, /\bdtn\b/i, /\bbusinessline\b/i,
  /agence ecofin/i, /jeune afrique/i, /financial afrik/i, /les d[ée]p[êe]ches de brazzaville|\badiac\b/i, /\brfi\b/i, /le monde/i, /les [ée]chos/i, /la tribune/i, /\bsemafor\b/i, /l'orient[- ]le jour/i, /\bnna\b|national news agency/i,
  /\bthe guardian\b/i, /\bcnn\b/i, /al jazeera/i, /\bseeking alpha\b/i, /shanghai metals market|\bsmm\b/i, /bullionvault/i, /\bcmb news\b/i, /commodity-board/i, /\bbigmint\b/i, /\bworld-grain\b|world grain/i, /\bagricensus\b/i, /\bchemorbis\b/i
];
const T3 = [/tradingview|coinpaper|marketbeat|stocktitan|simplywall|investorplace|benzinga|zacks|tipranks|fool\.com|motley fool|gurufocus|insidermonkey|openpr|pr newswire|prnewswire|globe ?newswire|business ?wire|einpresswire|accesswire/i, /startup fortune/i, /biggo/i, /robinhood/i, /newsbreak/i, /coinpaper/i, /tradingnews/i, /24\/7 wall st/i];

// Never used as news: quote pages, stock-tip sites, press-release wires and coin sites
export function isJunkSource(source) { return /tradingview|coinmarketcap|startup fortune|collider|coinpaper|marketbeat|stocktitan|simply ?wall|investorplace|benzinga|zacks|tipranks|motley fool|fool\.com|gurufocus|insider ?monkey|openpr|einpresswire|accesswire|globe ?newswire/i.test(String(source || "")); }
export function tierOf(source) {
  const s = String(source || "").trim();
  if (!s) return 3;
  if (T3.some(r => r.test(s))) return 3;
  if (T1.some(r => r.test(s))) return 1;
  if (T2.some(r => r.test(s))) return 2;
  return 3;
}
// Is a claim backed well enough to be used in a decision?
//  - one Tier 1 source (official body, exchange, wire, price-reporting agency), or
//  - two different outlets, at least one of them Tier 2
export function verdict(sources) {
  const uniq = [...new Map(sources.filter(Boolean).map(s => [String(s).toLowerCase().replace(/^www\./, ""), s])).values()];
  const t = uniq.map(tierOf), t1 = uniq.filter((s, i) => t[i] === 1);
  if (t1.length) return { ok: true, level: "tier1", by: t1.slice(0, 2) };
  const t2 = uniq.filter((s, i) => t[i] === 2);
  if (uniq.length >= 2 && t2.length) return { ok: true, level: "multi", by: uniq.slice(0, 3) };
  return { ok: false, level: uniq.length ? "single" : "none", by: uniq };
}
// Google News query part that brings reports from the most reliable outlets
export const TOP_SITES = "(site:reuters.com OR site:bloomberg.com OR site:argusmedia.com OR site:spglobal.com OR site:icis.com OR site:fastmarkets.com OR site:ofimagazine.com OR site:wsj.com OR site:ft.com OR site:nasdaq.com OR site:cnbc.com)";
