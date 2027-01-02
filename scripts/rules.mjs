// Business Desk — content rules shared by the update script and the regression checks.
// Each rule decides whether a story or event belongs where the app shows it.

/* ---------- Markets: a headline is attached to a price only when it is directly about that asset ---------- */
export const ASSET = {
  usdxaf: { yes: /\b(dollar|greenback|fed|federal reserve|ecb|bce|euro|forex|currenc(y|ies)|devises?|taux de change|fcfa|cfa franc)\b/i },
  eurusd: { yes: /\b(dollar|greenback|euro|fed|federal reserve|ecb|bce|forex|currenc(y|ies)|devises?)\b/i },
  brent: { yes: /\b(oil|crude|brent|wti|opec\+?|opep|barrels?|barils?|pétrole|brut)\b/i, no: /\b(palm|olive|cooking|vegetable|edible|essential|motor|oil paint)\s+oil\b|\boil (painting|spill cleanup)\b/i },
  wti: { yes: /\b(oil|crude|brent|wti|opec\+?|opep|barrels?|barils?|pétrole|brut|shale)\b/i, no: /\b(palm|olive|cooking|vegetable|edible|essential|motor)\s+oil\b/i },
  gold: { yes: /\b(gold|bullion|precious metals?|cours de l'or|l'or\b|métaux précieux)\b/i, no: /\b(gold(en)?\s+(medal|cup|coast|globe|standard of care)|goldman|golden)\b/i },
  silver: { yes: /\b(silver|precious metals?|métaux précieux)\b/i, no: /\b(silver\s+(medal|screen|lining|jubilee)|silverware)\b/i },
  sugar: { yes: /\b(sugar|sucre)\b/i, no: /\b(per kg|\/kg|rupees?|\brs\.?\s?\d|kabul|retail|consumers?|blood sugar|diabetes)\b/i }
};
// Local retail price round-ups ("Petrol, sugar, rice prices fall in Kabul") never explain a world market move.
export const RETAIL_ROUNDUP = /\b(prices? (fall|rise|drop|increase|soar)s? in [A-Z][a-z]+|per kg|\/kg|weekly inflation|kirana|bazaar|retail prices?|market rates? today|daily market price)\b/i;
export function assetHeadlineOk(id, title, cat) {
  const a = ASSET[id]; if (!a || !title) return false;
  if (cat && !["markets", "worldwide", "cfo"].includes(cat)) return false;   // only market-facing sections
  if (!a.yes.test(title)) return false;                                     // the asset must be in the headline itself
  if (a.no && a.no.test(title)) return false;
  if (RETAIL_ROUNDUP.test(title)) return false;
  return true;
}

/* ---------- News sections: what each section must be about, and what never belongs ---------- */
export const SECTION = {
  official: {
    must: /\b(décrets?|arrêtés?|lois?|loi de finances|ordonnances?|circulaires?|journal officiel|conseil des ministres|ministère|ministre|gouvernement|assemblée nationale|sénat|beac|cobac|cemac|cémac|ohada|douanes?|tarif extérieur|tva|impôts?|fiscal\w*|accises?|dgid|trésor|budget|réglementation|règlements?|communiqués?|décisions?|taux directeur|politique monétaire|change|devises|rapatriement|decree|law|regulation|central bank|customs|tax\w*)\b/i,
    exclude: /\b(football|soccer|concert|festival|miss|musique|music|église|church|nécrologie|obituary)\b/i
  },
  freight: {
    must: /\b(freight|fret|shipping|shipper\w*|container\w*|conteneur\w*|teu|feu|port|ports|terminal\w*|harbou?r|maritime|vessel\w*|navires?|carriers?|maersk|msc|cma ?cgm|hapag|cosco|evergreen|one line|bunker\w*|vlsfo|suez|red sea|mer rouge|cape of good hope|surcharges?|drewry|freightos|scfi|wci|baltic|pointe-noire|douala|lomé|abidjan|tema|lagos|apapa|logisti\w*|transit|dock\w*|congestion)\b/i,
    exclude: /\b(football|soccer|cruise|croisière|yacht|airport|aéroport|port wine|porto|passport|passeport|report\w*|support|import tax holiday)\b/i
  },
  bev: {
    must: /\b(beverages?|drinks?|soft[- ]drinks?|carbonated|bottl\w*|brewer\w*|brewery|breweries|beer|bière|brasserie\w*|juices?|jus|mineral water|eau minérale|bottled water|energy drinks?|malt|soda|boissons?|PET|rPET|preforms?|packag\w*|emballage\w*|plastics?|plastiques?|resin|résine|polymers?|aluminium cans?|aluminum cans?|canettes?|cans\b|closures?|bouchons?|labels?|coca-cola|pepsi\w*|heineken|diageo|castel|ab inbev|carlsberg|nestl[ée]|danone|red bull|monster beverage|bralima|brasco|sabc|guinness|concentrates?|flavou?rs?|sweeteners?|sugar (futures|exports?|production|output|market|mills?|industry)|raw sugar|white sugar|sucre (brut|blanc)|ice futures|deposit return|extended producer responsibility|EPR\b|single-use plastic)\b/i,
    exclude: /\b(brasseries? artisanales?|microbrasseries?|micro-brasseries?|broue-?pubs?|brewpubs?|craft (beer|brew\w*)|taprooms?|pubs?|bars?|bistros?|restos?|restaurants?|achetons canadien|buy canadian|saq|lcbo|vermont|qu[ée]bec\w*|montr[ée]al|ontario|chip brewer|callaway|golf\w*|skin ?care|cosmetics?|beauty|perfumes?|fragrances?|make-?up|personal care|pharma\w*|medical packaging|tomato\w*|onions?|vegetables?|kabul|weekly inflation|per kg|\/kg|rupees?|\brs\.?\s?\d|retail prices?|kirana|daily market price|farmers?[- ]mill|sugarcane price|cane price|crushing season row|price hike: no relief|stock|shares?|price today|live price|market cap|price target|lifts target|top pick|outperform|underperform|downgrade[sd]?|upgrade[sd]?|analyst rating|buy rating|dividend stock)\b/i
  },
  lebanon: {
    must: /\b(leban\w*|liban\w*|beirut|beyrouth|hezbollah|hizbollah|bekaa|tripoli|sidon|saïda|tyre|tyr|aoun|salam|bdl|banque du liban|لبنان|بيروت)\b/i,
    exclude: /\b(nba|nfl|play-by-play|knicks|spurs|lakers|football|soccer|horoscope|recipe)\b/i
  },
  worldwide: {
    must: /\b(econom\w*|market\w*|trade|tariff\w*|banks?|banking|rates?|inflation|oil|gas|gdp|growth|recession|stocks?|shares|bonds?|currenc\w*|dollar|euro|yuan|fed|ecb|imf|world bank|prices?|exports?|imports?|deals?|merger\w*|earnings|profits?|debt|budget|sanctions?|supply|shipping|freight|commodit\w*|investment|investors?|jobs|unemployment|central bank|opec|minister|government|election|war|ceasefire|summit)\b/i,
    exclude: /\b(racecards?|racing|horse|jockey|cup|league|match|goal|tennis|golf|cricket|boxing day sales?|celebrity|recipe)\b/i
  },
  tech: {
    must: /\b(tech\w*|chips?|semiconductor\w*|ai|artificial intelligence|software|digital\w*|cyber\w*|telecom\w*|mobile|smartphones?|internet|data|cloud|fintech|start-?ups?|apple|google|alphabet|microsoft|nvidia|meta|amazon|openai|anthropic|satellites?|5g|platforms?|robot\w*|electric vehicles?|ev|batter(y|ies)|numérique|technolog\w*|intelligence artificielle|logiciels?|télécoms?)\b/i,
    exclude: /\b(price target|stock to buy|should you buy|océan|ocean darker|drama|series|binge|film|movie|actor|price today|tokenized|perpetual)\b/i
  },
  africa: {
    must: /\b(econom\w*|banks?|banques?|bancaire|finance\w*|budget|debt|dette|imf|fmi|world bank|banque mondiale|afdb|bad|bourse|stock exchange|investment|investissement|trade|commerce|export\w*|import\w*|tax\w*|impôts?|fiscal\w*|oil|pétrole|gas|gaz|mining|mines?|inflation|growth|croissance|gdp|pib|rating|notation|bonds?|obligat\w*|eurobond|sukuk|industr\w*|companies|entreprises?|airlines?|compagnies|currency|monnaie|central bank|banque centrale|cemac|uemoa|ecowas|cedeao|afcfta|zlecaf|privatis\w*|ports?|infrastructure)\b/i,
    exclude: /\b(universit\w*|football|soccer|music|musique|film|cinéma|fashion|mode|wedding|mariage)\b/i
  },
  cfo: {
    must: /\b(treasury|trésor(erie)?|cash|liquidit\w*|working capital|fonds de roulement|banks?|banques?|bancaires?|banking|financ\w*|loans?|prêts?|crédits?|credit|bonds?|obligat\w*|eurobonds?|sukuk|debt|dette|tax\w*|fiscal\w*|impôts?|tva|vat|ifrs|ohada|syscohada|audit\w*|accounting|comptab\w*|payments?|paiements?|mobile money|fintech|interest rates?|taux|rates?|beac|bceao|cobac|cemac|uemoa|capital|cfo|daf|factoring|affacturage|leasing|crédit-bail|budget|exchange rate|currency|devises?|fx\b|hedg\w*|couverture|insurance|assurance|controls?|contrôle interne|compliance|conformité|anti-money|blanchiment|trade finance|letters? of credit|lettre de crédit|ipo|bourse|bvmac|brvm|listing|dividend\w*|reserves?|réserves?)\b/i,
    exclude: /\b((as|group|new|interim|former|ex-?|acting) CFO\b|CFO (exit|role|post|search|hire|seat|change|stays|u-turn)|stays on as|u-turn|retains? [^.]{0,40}\bCFO|CFO [^.]{0,40}\b(to leave|leaves|leaving|departs|to step down|steps down|retir\w*)|(best|top|leading) [^.]{0,25}\bCFO (events?|conferences?|summits?|awards?|forums?)|CFO (events?|conferences?|summits?|awards?)|(announces )?CFO (says|said|confirms|sells|sold|to step|steps|departs|exits|resigns|changes?|transition|succession|shake-?up)|(returns?|rejoins?|joins?|named|appointed|promoted|elevated|tapped|steps? in|takes over) (as )?[^.]{0,40}\b(CFO|chief financial officer|finance chief|finance director)|new (CFO|chief financial officer|finance chief)|(quits?|quitting|resigns?|departure|exit|leaves?|leaving)\b[^.]{0,50}\bCFO|(names|appoints|installs|hires|taps) [^.]{0,60}\bCFO|découverts? sur un voyageur|discovered on a traveller|found on a traveler|voyageur|traveller|traveler|smuggl\w*|contrebande|saisi[es]?|seized|seizure|arrested|arrêtés?|interpell\w*|police|gendarmerie|trafiquants?|braquage|robbery|stolen|volés?|kidnap\w*|enlèvement|murder|meurtre|faux billets|counterfeit notes|drug|drogue|names? (new )?(cfo|ceo|chief financial officer)|taps .{0,40} as (cfo|ceo|chief financial officer)|appoints?|appointed|joins? .{0,30} as cfo|joined .{0,30} as cfo|nomm[ée]e? (directeur|dg|daf))\b/i
  }
};
// A Congo/CEMAC or Lebanon story worth a place in the top five: economy, money, state, energy, trade, security (not charity, culture, sport, society)
export const TOP_WORTHY = /\b(econom\w*|budget\w*|financ\w*|banques?|banks?|bancaires?|beac|cobac|cemac|bdeac|imf|fmi|banque mondiale|world bank|dette|debt|impôts?|fiscal\w*|tax\w*|douanes?|customs|tva|vat|pétrol\w*|oil|gaz|gas|énergie|energy|électricité|electricity|mines?|mining|investiss\w*|invest\w*|entreprises?|companies|industr\w*|commerce|trade|export\w*|import\w*|prix|prices?|inflation|salaires?|wages|emploi|jobs|loi de finances|ministère|ministry|minist\w*|gouvernement|government|président|president|parlement|parliament|élections?|elections?|sécurité|security|army|armée|unifil|israel|israël|hezbollah|port|aéroport|airport|routes?|infrastructure|contrat|contract|accord|agreement|projet|project|brvm|bourse|bonds?|obligat\w*|eurobond|rating|notation|sanctions?)\b/i;
// Executives' personal share trades and pay, insider filings, option strike levels, single-stock columns: not news for a CFO in Brazzaville
export const PERSONAL_TRADES = /\b((?:cfo|ceo|coo|insiders?|directors?|executives?)s?\s+(?:selling|buying|sells|buys|sold|bought)\s+(?:at|in|shares)\b|(?:cfo|ceo|coo|cto|director|insider|chairman|president|officer|evp|svp)s?\b[^\n]{0,40}\b(?:received|bought|sold|acquired|purchased|buys|sells|disposed of|exercised)\s+[\d,.]+\s+(?:shares|stock|options|units)|(executives?|insiders?|directors?|ceo|cfo|chairman|founder)s?\b[^\n]{0,40}\b(share sales?|sells? shares|sold shares|stock sales?|buys? shares|bought shares|stock options?|options? require|compensation|pay package|share award)|insider (buying|selling|trading|filing)|\bthis (etf|stock) (that|is|was|could|has)\b|form 4|options? (require|need)s? (a )?stock price|stock price above \$?\d)/i;
export const JUNK_SOURCES = /^(fourweekmba|benzinga|marketbeat|simply wall st|zacks|gurufocus|tipranks|insidermonkey|seeking alpha|stocktitan|nasdaq\.com|investing\.com india|ad hoc news)$/i;
// Never news: stock-quote pages, sports scores, quizzes, job moves, price-prediction spam (any section)
// headlines that are not news for a CFO: stock-picking columns, sports, social posts, old years
export const FLUFF = /\b(time to (buy|sell)|prediction:|investment in [\w .&-]+ (made )?today|worth this much|if you invested|could make you|here'?s what i think|what i think it'?s worth|could (rise|soar|jump|surge|double) \d|beat the s&p|is it a buy|should you buy|stocks? to buy|buy (the|this) dip|millionaire|(\d+|three|two|five) reasons why|motley fool|dividend stock|retire (early|rich)|playoffs?|touchdown|quarterback|head coach|coach(es|ed)?\b|tupelo|varsity|defen[cs]e (led|held)|season opener|game recap|scored \d+ points)\b/i;
export function staleYear(t) { const y = new Date().getUTCFullYear(), ys = (String(t).match(/\b(19|20)\d{2}\b/g) || []).map(Number); return ys.length > 0 && ys.every(v => v < y - 1); }
export const BOILER = /\s*(Add Yahoo as a preferred source[^.]*\.?|Follow us on [^.]*\.|Subscribe to [^.]*newsletter[^.]*\.|Read more:?.*$|Click here[^.]*\.)\s*/gi;
export const JUNK = /(\|\s*financial times\s*\|)|\b(trending news, latest updates|latest updates, analysis|latest news and updates|news, analysis and opinion|head of [a-z ]+\s*\||detailed price information|including charting and trades|prices? today\b|today'?s (?:oil|gold|stock|market|crude) prices?|(?:and|&) (?:oil |stock |crude )?market news$|market news today|live updates?\s*$|latest prices?,? news and analysis|stock price, news, quote|stock price (?:&|and) latest news|stock quote|share price & news|quote and history|interactive stock chart|play-by-play|box score|choose a nudge|nudge word|horoscope|recipe|starts new role|joins as|appointed (as )?(vice president|vp|director)|named (vice president|vp)|price prediction|stock forecast|price target|price today|live price|marketcap|tokenized|perpetuals?|binge|crime drama|tv series|apple tv|netflix|appoints|appointed|names .* as (chief|ceo|cfo|head)|trends explained|key terms explained|per share of|working capital per share|\| tag \||\btag\b \||racecards?|horse racing|should you buy|is it a buy|dividend stocks? picked|nba|nfl|knicks|lakers)\b/i;
// A small local business, venue or event abroad is never news for Rayan, whatever section's keywords it matches
// (e.g. a Montreal craft-beer pub in Beverages). Congo, Official and Lebanon keep their local stories.
export const LOCAL_ABROAD = /\b(brasseries? artisanales?|microbrasseries?|broue-?pubs?|brewpubs?|craft (beer|brew\w*|distiller\w*)|taprooms?|pubs?|bistros?|restos?|restaurants?|food trucks?|bakery|boulangerie|corner shop|d[ée]panneur|family[- ]owned|mom-and-pop|local (shop|store|business|council|police|school)|city council|conseil municipal|county|comt[ée]|high school|lyc[ée]e|obituary|n[ée]crologie|wedding|mariage|festival|concert)\b/i;
export function sectionOk(cat, text) {
  if (!["congo", "official", "lebanon"].includes(cat) && LOCAL_ABROAD.test(text)) return false;
  const s = SECTION[cat]; if (!s) return true;
  return s.must.test(text) && !s.exclude.test(text);
}

/* ---------- Events: Republic of Congo history must not include the DRC ---------- */
const DRC_PHRASES = /democratic republic of (the )?congo|r[ée]publique d[ée]mocratique du congo|congo[- ]kinshasa|belgian congo|congo belge|congo free state|[ée]tat ind[ée]pendant du congo/gi;
export const CG_STRONG = /brazzaville|pointe-noire|r[ée]publique du congo|republic of (the )?congo|congo-brazzaville|sassou|lissouba|ngouabi|massamba|youlou|kol[ée]las|moyen-congo|middle congo/i;
export const CG_NOT = /d[ée]mocratique|democratic|kinshasa|za[iï]re|l[ée]opoldville|katanga|belgian congo|congo belge|\brdc\b|\bdrc\b|kabila|lumumba|mobutu|tshisekedi|kasa[iï]|tshombe|kasavubu/i;
export function isRepCongo(text) {
  if (!/congo|brazzaville|pointe-noire|sassou|lissouba|ngouabi|massamba|youlou|kol[ée]las/i.test(text)) return false;
  const rest = text.replace(DRC_PHRASES, " ");                 // "Democratic Republic of the Congo" must not count as "Republic of the Congo"
  if (CG_NOT.test(text) && !CG_STRONG.test(rest)) return false;
  if (/mobutu|lumumba|kabila|tshisekedi|zaïre|zaire|kinshasa|l[ée]opoldville/i.test(text) && !/brazzaville|sassou|lissouba|ngouabi|massamba|youlou/i.test(text)) return false;
  return true;
}

/* ---------- No DRC anywhere: the app covers the Republic of Congo (Brazzaville) ---------- */
const DRC_MARK = /\b(rdc|drc|r\.d\.c\.?|kinshasa|tshisekedi|kabila|goma|bukavu|kivu|ituri|lubumbashi|kolwezi|katanga|kasa[iï]|mbuji-?mayi|kisangani|matadi|m23|gécamines|gecamines|congo-kinshasa|zaire|tshikapa|kananga|mbandaka|bunia|uvira|kikwit|kindu)\b|kasa[iï](?![a-z])|za[iï]re(?![a-z])|d[ée]mocratique du congo|democratic republic of (the )?congo|dr congo/i;
const RC_MARK = /brazzaville|pointe-noire|sassou|r[ée]publique du congo(?! d[ée]mocratique)|congo-brazzaville|\bcongo b\b|dolisie|oyo\b|ouesso/i;
// A story is "DRC" when it names the DRC and does not also concern Brazzaville / the Republic of Congo
export function isDRC(text) { const t = String(text || ""); return DRC_MARK.test(t) && !RC_MARK.test(t.replace(/d[ée]mocratique du congo|democratic republic of (the )?congo/gi, " ")); }

/* ---------- Read: substantive reading first, routine politics and appointments last ---------- */
export const READ_UP = /\b(cfo|finance|financial|cash|capital|cost|pricing|inflation|currency|treasury|risk|supply chain|margins?|budget|investment|working capital|forecast\w*|planning|productivity|operations|manufactur\w*|procurement|sourcing|inventory|logistics|strategy|strategic|pricing power|M&A|acquisition|capital allocation|controls?|audit|tax|IFRS|payments?|banking|credit|debt|interest rates?|AI\b|automation|leadership|management|decision|lessons?|how to|why|framework|playbook|guide|trésorerie|financement|stratégie|gestion|industrie|chaîne d'approvisionnement|paiements?)\b/gi;
export const READ_DOWN = /\b(appoints?|appointed|names? (new )?(ceo|cfo|chair)|hires|nomm[ée]e?s?|mayor|maire|election\w*|élection\w*|coalition|campaign|congress|parliament|senate|democracy|démocratie|party|parti|minister resigns|sues|sued|lawsuit|faces hot seat|interim ceo|stock rout|shareholders sue|obituary|dies at)\b/gi;
export function readScore(a, ageDays) {
  const up = (a.title.match(READ_UP) || []).length, down = (a.title.match(READ_DOWN) || []).length;
  const lesson = /\b(how|why|lessons?|guide|framework|playbook|what .* (can|should) learn)\b/i.test(a.title);
  return up * 1.5 - down * (lesson ? 1 : 3) + (a.desc ? 1 : 0) + (a.paywall ? 0 : 0.3) + Math.max(0, 3 - ageDays / 2);
}

/* ---------- Edition: a summary must belong to its own article ---------- */
const STOP = new Set("the a an of to in on for and or with at by from as is are be its it this that de la le les des du et en au aux un une pour par sur dans à après avant plus new says said will has have was were".split(" "));
export const kw = s => new Set(String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").split(" ").filter(w => w.length > 2 && !STOP.has(w)));
export function sameStory(a, b) { const A = kw(a), B = kw(b); let c = 0; for (const w of A) if (B.has(w)) c++; return c >= 2 || (c >= 1 && Math.min(A.size, B.size) <= 3); }
// "Investment funds" and "banks" are different actors: an implication may not swap one for the other.
export function actorSwap(source, impact) {
  const s = String(source || "").toLowerCase(), i = String(impact || "").toLowerCase();
  const funds = /\b(funds?|fonds|ucits|opcvm|asset managers?|investment fund)\b/, banks = /\b(banks?|banques?|bancaires?|banking)\b/;
  return funds.test(s) && !banks.test(s) && banks.test(i);
}

// One story, one section. An official notice lives in the Official section only; any other story shown twice
// (same link, same title, or the same event told in near-identical words) stays in the first section that has it.
export const dedupeGroup = h => (h && h.cat === "official" ? "official" : "news");
const tkey = h => String((h && h.title) || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 60);
const toks = t => new Set(String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 3));
export function dedupeTitles(list) {
  const officialKeys = new Set(list.filter(h => h && h.cat === "official").map(tkey));
  const seenK = new Set(), seenU = new Set(), kept = [];
  return list.filter(h => {
    const k = tkey(h), u = String((h && h.url) || "");
    if (h.cat !== "official" && officialKeys.has(k)) return false;          // the Official section has it
    if (seenK.has(k) || (u && seenU.has(u))) return false;
    const T = toks(h.title);
    if (T.size >= 4 && kept.some(o => { let c = 0; for (const w of T) if (o.has(w)) c++; return c / Math.min(T.size, o.size) >= 0.75; })) return false;   // same event, near-identical words
    seenK.add(k); if (u) seenU.add(u); kept.push(T); return true;
  });
}


// ---- does a summary belong to its headline? (shared content words, either language) ----
const SUM_STOP = new Set("about after again against also amid been before being between both could data does down during each even every from have here into just last like made make many more most much news next only other over said says some still such than that their them then there these they this those through today under until very week were what when where which while will with would year years your dans pour avec sont plus leur cette entre selon depuis aussi tout tous mais nous vous elle ils elles être sous après avant comme jour fait".split(" "));
const stems = t => new Set((String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z]{4,}|\d{3,}/g) || []).filter(w => !SUM_STOP.has(w)).map(w => w.slice(0, 5)));
export function summaryFits(text, ...titles) {
  const s = stems(text); if (!s.size) return false;
  return titles.some(t => { const k = stems(t); let n = 0; for (const w of k) if (s.has(w)) n++; return k.size > 0 && n >= 1; });
}

// Congo news is for business: leisure, culture, sport, charity and society pages are left out
export const CG_SOFT = /\b(d[ée]c[èe]s|deuil|obs[èe]ques|n[ée]crolog\w*|inhum\w*|fun[ée]railles|sensibilis\w*|planification familiale|journ[ée]e (mondiale|internationale)|c[ée]l[ée]br\w*|hommage)\b|\b((nomme|nommé|appoints?|nominations?|promeut|promotes?)[^.]{0,50}(colonels?|g[ée]n[ée]ra(l|ux)|officiers?|officers?|majors?)|force publique|missions? d.observation|observation missions?|d[ée]mocratie|democracy|[ée]piscopa\w*|ac[ée]rac|[ée]v[êe]ques?|bishops?|dioc[èe]s\w*|catholiques?|catholic|pape|pope|vie du parti|party life|bureau politique|political bureau|pct|comit[ée] central|central committee|militants?|meeting politique|campagne [ée]lectorale|electoral campaign|humou?r|spectacles?|concerts?|festivals?|musique|music|chanteu\w*|singer|artistes?|films?|cin[ée]ma|th[ée][aâ]tre|theat(er|re)|fashion|d[ée]fil[ée] de mode|miss (congo|brazzaville)|beaut[ée]|football|basket\w*|handball|athl[ée]tisme|sports?|diables rouges|jouets?|toys?|caritati\w*|charit\w*|offre des|offrent des|dons? de|f[êe]tes? de fin d'ann[ée]e|end[- ]of[- ]year celebrations?|r[ée]veillon|no[ëe]l|christmas|messe|[ée]glise|church|culte|obs[èe]ques|fun[ée]railles|n[ée]crolog\w*|mariage|wedding|anniversaire|birthday|litt[ée]rat\w*|po[ée]sie|danse|dance|carnaval|gastronom\w*|recettes? de cuisine|horoscope|exposition d'art)\b/i;

// ---- Is a story worth his time? (checked on every story, every 10 minutes) ----
// Listicles, personal-finance tips, stock tips, profiles and lifestyle pages are never news for him.
export const NONSENSE = /\b(we're|we are|i'm|i am) buying\b|\bstocks? for the long haul\b|\(hint:|\bstock investors\b|\bgreat news from wall street\b|\banalysts expect the stock\b|\bstocks? to (buy|watch)\b|\((h\/f|f\/h|m\/f|f\/m|m\/w)\)|\b(h\/f|f\/m|m\/f)\b|\bproject manager\b|\b(we are|now) hiring\b|\bjob (offer|opening|vacancy)\b|\boffre d.emploi\b|\brecrute\b|\bprofile and biography\b|\bbiography\b|\b\d+ ([a-z&]+ ){0,3}(stocks|shares|etfs?)\b|\bcheck out\b|\bin real time\b|\bstock price\b|\b(dream|land your|your next) (ai )?jobs?\b|\bcareer (tips|advice)\b|\b(rupee|sensex|nifty|rbi|dalal street)\b|\bhedge funds?\b|\bbillionaires?\b|\bfamily offices?\b|\b(funds?|portfolio) (soar|gain|return)s?\b|\b(takes charge of|prend (la t[êe]te|les r[êe]nes|ses fonctions)|nomm[ée]e? (directeur|directrice|pdg|dg|pr[ée]sident)|appointed (as )?(ceo|md|managing director|director|head|chief))\b|(^|\s)(who is|who was|meet the)\s|\b(best|top|leading) (\d+|ten|five)\b|\b\d+ (things|ways|reasons|stocks|tips|takeaways|charts|lessons|mistakes)\b|\bstocks? to (buy|watch|sell)\b|\bshould you (buy|sell|invest)\b|\b(buy|sell) (this|these|now)\b|\bprice predictions?\b|\bhere'?s why\b|\bwhat to know\b|\bwhat you need to know\b|\beverything you need\b|\bquiz\b|\bhoroscopes?\b|\bcelebrit\w*|\bwedding\b|\bdating\b|\brecipes?\b|\btravel tips\b|\b(events|conferences|summits) in \d{4}\b|\bnet worth\b|\bsalary of\b|\bhow (rich|old|tall)\b|\blottery\b|\bjackpot\b|\bpowerball\b|\bcrypto (price|prediction)\b|\bmeme (coin|stock)\b|\bdividend (aristocrat|king)s?\b|\bmillionaire\b|\bretire (early|rich)\b|\bpassive income\b|\bsponsored\b|\bpress release\b|\bpartner content\b|\bbest\b[^.]{0,40}\b(events|conferences|places|apps|tools|books|gadgets|deals)\b/i;
const TECH_BIZ = /\b(ai|artificial intelligence|intelligence artificielle|chips?|semiconductors?|semi-conducteurs?|nvidia|openai|data cent(er|re)s?|cloud|telecoms?|télécoms?|mobile money|fintech|payments?|paiements?|cyber\w*|regulat\w*|antitrust|tariffs?|export controls?|broadband|internet|satellite|digital|numérique|startups?|funding|financement)\b/i;
const IDEAS_BIZ = /\b(strateg\w*|pricing|prix|supply chain|chaîne d'approvisionnement|leadership|management|productivit\w*|inflation|emerging markets?|marchés émergents|africa|afrique|consumer|consommat\w*|manufactur\w*|industr\w*|trade|commerce|econom\w*|growth|croissance|innovation|retail|distribution|brands?|marques?|costs?|coûts?|finance|investment|investissement|energy|énergie|food|alimentaire|beverages?|boissons?)\b/i;
// Congo: the state and the economy in the broad sense (services, prices, jobs, projects), not only headline events
const CG_STATE = /\b(visite d'[ée]tat|state visit|chine|china|coop[ée]ration|accords?|conventions?|partenariat|gouvernement|government|ministres?|minist[èe]re|ministry|conseil des ministres|premier ministre|pr[ée]sident de la r[ée]publique|assembl[ée]e nationale|s[ée]nat|mairies?|pr[ée]fet\w*|d[ée]partement|budget\w*|loi de finances|dettes?|debt|fmi|imf|banque mondiale|world bank|beac|cemac|cobac|banques?|banks?|tr[ée]sor|imp[ôo]ts?|douanes?|tva|salaires?|fonctionnaires?|pensions?|retraites?|gr[èe]ves?|strikes?|prix|prices|carburant|fuel|p[ée]nurie|shortage|[ée]lectricit[ée]|electricity|e2c|sne|eau|water|lcde|routes?|roads?|port autonome|pointe-noire|cfco|chemin de fer|a[ée]roport|h[ôo]pita\w*|sant[ée] publique|[ée]coles?|universit[ée]|emplois?|jobs?|ch[ôo]mage|jeunes|projets?|investiss\w*|entreprises?|pme|usines?|industri\w*|agricult\w*|p[ée]trole|oil|snpc|gaz|mines?|minier\w*|for[êe]ts?|bois|timber|transport\w*|march[ée]s?|assainissement|sanitation|subventions?|subsid\w*|[ée]conomi\w*)\b/i;
export function worthIt(cat, title, desc = "") {
  title = String(title).replace(/[’‘]/g, "'"); desc = String(desc || "").replace(/[’‘]/g, "'");
  const t = `${title} ${desc}`;
  if (NONSENSE.test(title)) return false;
  if (cat === "lebanon") return TOP_WORTHY.test(t) || /\b(forces?|peacekeep\w*|unifil|finul|israel\w*|isra[ëe]l\w*|hezbollah|hizbullah|strikes?|frappes?|war|guerre|ceasefire|cessez-le-feu|borders?|frontières?|military|militaires?|armée|army|deposits?|dépôts|bdl|pound|livre|reconstruction|refugees?|réfugiés|un\b|onu)\b/i.test(t);
  if (cat === "official") return TOP_WORTHY.test(t) || /\b(d[ée]crets?|arr[êe]t[ée]s?|ordonnances?|lois?|loi de finances|journal officiel|conseil des ministres|beac|cobac|cemac|ueac|douanes?|imp[ôo]ts?|tva|dgid|tr[ée]sor|budget\w*|r[èe]glements?|communiqu[ée]s? officiel)\b/i.test(t);
  if (cat === "congo") return TOP_WORTHY.test(t) || CG_STATE.test(t);
  if (cat === "tech") return TECH_BIZ.test(t);
  if (cat === "industry") return /\b(beverages?|boissons?|drinks?|brew\w*|brasser\w*|beer|bi[èe]re|soft drinks?|sodas?|juices?|jus|mineral water|eau min[ée]rale|bottl\w*|embouteill\w*|sugar|sucre\w*|edible oil|huile\w*|palm oil|food|aliment\w*|agroaliment\w*|fmcg|consumer goods|biens de consommation|packaging|emballages?|pet\b|preforms?|pr[ée]formes?|resin|r[ée]sine|cans?|canettes?|mayonnaise|ketchup|condiments?|tomato|tomate|snacks?|dairy|lait\w*|flour|farine|castel|heineken|diageo|coca-cola|brasco|sabc|nestl[ée]|unilever|olam|danone|retail|distribution)\b/i.test(t);
  if (cat === "diaspora") return /\b(leban\w*|liban\w*)\b/i.test(t) && /\b(africa\w*|afrique|africain\w*|congo|cameroun|cameroon|gabon|nigeria|ghana|sénégal|senegal|côte d'ivoire|ivory coast|angola|guin\w*|sierra leone|liberia|mali|niger|burkina|bénin|benin|togo|abidjan|dakar|lagos|kinshasa|brazzaville|douala|libreville|luanda)\b/i.test(t);
  if (cat === "accounting") return /\b(ifrs|ias \d+|iasb|issb|us gaap|gaap|syscohada|ohada|accounting standards?|normes? comptables?|expert-comptable|experts-comptables|commissaires? aux comptes|auditors?|audit (firm|report|opinion|reform|regulator)|big four|deloitte|kpmg|pwc|ey\b|csrd|esrs|sustainability reporting|financial reporting council|frc)\b/i.test(t) && !SECTION.cfo.exclude.test(t);
  if (cat === "finance") return SECTION.cfo.must.test(t) && !SECTION.cfo.exclude.test(t);
  if (cat === "ideas") return IDEAS_BIZ.test(t);
  if (cat === "africa" && !/\b(africa\w*|afrique|africain\w*|cemac|ceeac|ecowas|cedeao|uemoa|umoa|beac|bceao|afdb|bad|afreximbank|sahel|maghreb|nigeria\w*|ghana\w*|kenya\w*|egypt\w*|[ée]gypt\w*|ethiopia\w*|[ée]thiopie|south africa|afrique du sud|morocco|maroc|algeria|alg[ée]rie|tunisia|tunisie|senegal|s[ée]n[ée]gal|c[ôo]te d'ivoire|ivory coast|cameroon|cameroun|gabon\w*|tchad|chad|centrafri\w*|central african|[ée]quatoriale|equatorial guinea|angola\w*|rdc|drc|kinshasa|congo|zambia|zambie|tanzania|tanzanie|uganda|ouganda|rwanda|mozambique|zimbabwe|namibia|namibie|botswana|mali|niger\b|burkina|benin|b[ée]nin|togo|guin[ée]e|guinea|sudan|soudan|libya|libye|madagascar|mauritius|maurice|malawi|eswatini|lesotho|somali\w*|eritrea|[ée]rythr[ée]e|djibouti|burundi|cap-vert|cape verde|s[ãa]o tom[ée]|gambi\w*|maurit\w*)\b/i.test(title)) return false;
  if (["worldwide", "africa", "markets"].includes(cat)) return TOP_WORTHY.test(t) || /\b(oil|p[ée]trole|brent|wti|energy|[ée]nergie|lng|bank\w*|banqu\w*|financ\w*|invest\w*|tariffs?|droits de douane|inflation\w*|copper|cuivre|gold|or\b|metals?|métaux|commodit\w*|matières premières|stocks?|shares|actions|bourse|markets?|marchés?|yields?|rendements?|rates?|taux|dollar|euro|yuan|currenc\w*|devises?|central banks?|banques? centrales?|fed|ecb|bce|opec|opep|crude|brut|sanctions?|recession|récession|gdp|pib|growth|croissance|bonds?|obligations?|credit|crédit|loans?|prêts?|ports?|shipping|fret|fonds|funds?|milliards?|billions?|fcfa|xaf|dettes?|debt|budget\w*|imp[ôo]ts?|fiscal\w*|tax\w*|eurobonds?|ipo|listings?|cotations?|ratings?|notations?|privati\w*|mines?|mining|minier\w*|[ée]lectricit[ée]|electricity|infrastructures?)\b/i.test(t);
  return true;
}

// ---- Which section a story belongs to (checked every 10 minutes): Congo = the Republic of Congo only ----
const CG_RX = /\b(congo|congolais\w*|congolese|brazzaville|pointe[- ]noire|sassou|makosso|dolisie|oyo|ouesso|nkayi)\b/i, RDC_RX = /\b(rdc|drc|kinshasa|democratic republic|r[ée]publique d[ée]mocratique)\b/i;
const CEM_RX = /\b(cemac|ceeac|beac|cobac|bvmac|gimac\w*|afrique centrale|central africa\w*|zone franc|six (pays|[ée]tats|chefs d.[ée]tat|heads of state))\b/i;
const OTHER_AF = /\b(senegal|s[ée]n[ée]gal|nigeria\w*|ghana\w*|kenya\w*|egypt\w*|[ée]gypt\w*|ethiopi\w*|[ée]thiopie|afrique du sud|south africa|maroc|morocco|alg[ée]rie|algeria|tunisi\w*|c[ôo]te d.ivoire|ivory coast|cameroun|cameroon|gabon\w*|tchad|chad|centrafri\w*|guin[ée]e|guinea|angola\w*|zambi\w*|tanzani\w*|ouganda|uganda|rwanda|mozambique|zimbabwe|namibi\w*|botswana|mali\b|niger\b|burkina|b[ée]nin|togo|soudan|sudan|liby\w*|madagascar|maurice|mauritius|uemoa|bceao|cedeao|ecowas)\b/i;
const plain = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function placeOf(h) {
  const t = plain(`${h.title || ""} ${(h.t && h.t.en) || ""}`), c = h.cat;
  const cg = CG_RX.test(t) && !RDC_RX.test(t);
  if (c === "congo" || c === "official") return cg ? c : (CEM_RX.test(t) || OTHER_AF.test(t) || RDC_RX.test(t)) ? "africa" : c;
  if (c === "africa") return cg && !OTHER_AF.test(t.replace(CG_RX, "")) ? "congo" : c;
  return c;
}
// ---- The same story told by two outlets (different wording): shared key words and the same figures ----
const DSTOP = new Set("about after also amid been from have into over says said than that their there these they this what when which while will with would year years dans pour avec sont plus leur cette entre selon depuis aussi tout tous mais nous vous elle ils elles sous apres avant comme fait congo congolese congolais brazzaville billion billions milliard milliards million millions fcfa".split(" "));
const dtoks = t => new Set((plain(t).toLowerCase().match(/[a-z]{4,}|\d{3,}/g) || []).filter(w => !DSTOP.has(w)).map(w => w.slice(0, 5)));
const dnums = t => new Set((String(t || "").match(/\d+(?:[.,]\d+)?/g) || []).map(n => n.replace(",", ".")).filter(n => +n >= 1 && !/^(19|20)\d\d$/.test(n)).map(n => String(Math.round(+n))));
export function sameNews(a, b) {
  const ta = `${a.title} ${(a.t && a.t.en) || ""} ${(a.d && a.d.en) || a.desc || ""}`, tb = `${b.title} ${(b.t && b.t.en) || ""} ${(b.d && b.d.en) || b.desc || ""}`;
  const A = dtoks(ta), B = dtoks(tb); let c = 0; for (const w of A) if (B.has(w)) c++;
  const na = dnums(ta), nb = dnums(tb); let nn = 0; for (const n of na) if (nb.has(n)) nn++;
  return (c >= 3 && c / Math.min(A.size, B.size) >= 0.45 && (nn >= 1 || c >= 5)) || (c >= 4 && c / Math.min(A.size, B.size) >= 0.7);
}


// ---- Quality: far-away local stories, weak outlets, one event told many times ----
// A story about a country far from his business (India, Korea, Peru…) is noise unless it also touches Africa, the Gulf/Lebanon, or the world economy as a whole.
const FAR = /\b(india\w*|indian|rupee|sensex|nifty|mumbai|delhi|bengaluru|korea\w*|korean|kospi|seoul|japan\w*|japanese|nikkei|tokyo|peru\w*|lima|indonesia\w*|jakarta|kyrgyz\w*|kazakh\w*|uzbek\w*|philippin\w*|manila|pakistan\w*|karachi|bangladesh\w*|vietnam\w*|thai\w*|bangkok|malaysia\w*|singapore\w*|taiwan\w*|australia\w*|new zealand|canad\w*|mexic\w*|brazil\w*|br[ée]sil\w*|argentin\w*|chile\w*|colombia\w*|sri lanka\w*|nepal\w*)\b/i;
const NEAR = /\b(global (economy|markets|growth|trade)|world (economy|markets|bank)|africa\w*|afrique|africain\w*|cemac|beac|congo\w*|brazzaville|nigeria\w*|ghana|kenya|cameroun|cameroon|gabon|s[ée]n[ée]gal|c[ôo]te d'ivoire|lebanon|liban\w*|gulf|golfe|saudi|emirates|uae|iran\w*|israel\w*|opec|opep|[ée]conomie mondiale|fed\b|ecb|bce|imf|fmi|china|chine|chinese|us-|u\.s\.|united states|[ée]tats-unis|euro\w*|europe\w*|oil|p[ée]trole|brent|crude)\b/i;
export const farAway = (cat, title) => !["africa", "congo", "official", "lebanon", "diaspora"].includes(cat) && FAR.test(title) && !NEAR.test(title.replace(FAR, ""));
// Outlets that are not a reliable, readable source for him: non-Latin-script local papers (he reads EN/FR/AR) and aggregators, PR wires and local Indian business sites.
export const WEAK_SOURCE = s => /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f]/.test(s || "") || /\b(cnbc ?tv18|rediff|agrospectrum|demokratis|economist\.kg|biggo|nacionale|telangana|ndtv|yahoo|moneycontrol|economic times|livemint|mint\b|business standard|hindustan|times of india|financial express|zee|news18|firstpost|devdiscourse|menafn|openpr|einpresswire|globenewswire|prnewswire|business ?wire|accesswire|newsbreak|msn|marketscreener|investing\.com|fxstreet|tradingview|dogfinance)\b/i.test(s || "");
// How much an outlet can be trusted: wires and majors first, then African and Lebanese references, then the rest.
export const sourceTier = s => /^(reuters|bloomberg|financial times|ft|wsj|the wall street journal|afp|afp\.com|ap|associated press|the economist|les echos|le monde|le monde\.fr|bbc|france 24|rfi|al jazeera|cnbc|nikkei asia|la tribune|le figaro)\b/i.test(s || "") ? 3 : /\b(jeune afrique|agence ecofin|financial afrik|the africa report|african business|business insider africa|adiac|d[ée]p[êe]ches de brazzaville|vox congo|l'orient-le jour|lorient|lbci|an-nahar|naharnet|arab news|asharq|businessday|tribune eco|ecomatin|senego|seneplus)\b/i.test(s || "") ? 2 : 1;
// The same event told by several outlets: they share a name (Iran, Hezbollah, Nvidia…) and at least one more key word.
const EV_STOP = new Set("the and for with from after amid over into that this what will says said say could would about more than year years 2026 2027 new news lebanon liban congo brazzaville africa afrique cemac les des une pour dans avec sur par est aux ses qui que the a an of to in on at as by is are be".split(" "));
const evToks = t => { const raw = String(t || "").replace(/[’']s\b/g, "").match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ-]{2,}/g) || [];
  const names = new Set(), words = new Set();
  raw.forEach((w, i) => { const l = w.toLowerCase().replace(/s$/, ""); if (EV_STOP.has(l) || EV_STOP.has(w.toLowerCase())) return; if (/^[A-Z]/.test(w)) names.add(l); if (l.length >= 4) words.add(l); });
  return { names, words }; };
export const sameEvent = (a, b) => { const A = evToks(a), B = evToks(b); const n = [...A.names].filter(x => B.names.has(x)); if (!n.length) return false; return [...A.words].filter(x => B.words.has(x) && !n.includes(x)).length >= 1; };
