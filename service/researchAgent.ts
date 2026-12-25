import type { WebContents } from './webContents';
import { listingIntent, withinBudget, productTerms, productMatches } from './listingIntent';
import { askRole, askRoleJson, type RoutingSettings } from './modelRouter';
import { safeExecute } from './agentVisuals';
import { HUMAN_CHECK, scrubUntrusted, sleep, UNTRUSTED_NOTE, type LogLevel } from './agentContext';
import { safeHttpUrl } from './browserLoop';
import { withIsolatedPage, withShoppingSession, withStorePage, type HeadlessTab } from './headlessBrowser';

import { type Offer, type StockPanel, shippingOffer, listingEvidence, comparisonQueue, rankedOffers, visibleOffer, airpodsAccessory, bindStoreSizes, exactOffers, detailKind, offersFromJson, fitsOffer, webAddress, dollars, placeMatches } from './offerEvidence';
export type ItemLink = Offer;

export interface ResearchSource {
  inventoryBlocked?: boolean;
  title: string;
  url: string;
  text: string;
  flightView?: FlightView;
  /** For a live search page: exactly what it searched for, since the page itself often leaves out the year. */
  about?: string;
  /** Each listing starts with its price, then its details on the following lines (Cars.com). */
  priceFirst?: boolean;
  /** The page's main links as "text -> address" lines, for questions that want links (job postings). */
  links?: string;
  /** A public company's value today, read by code: it replaces older valuations in the notes. */
  worth?: { name: string; fact: string };
  /** Car listings parsed by code, cheapest first. */
  cards?: string[];
  /** Each listing card's price, mileage, name and own page, as "$12,345 77k mi 2023 Ford F-150 -> address", read from the page's links. */
  listingLinks?: string[];
  /** Links on the page to a product, hotel or other named thing, with the price beside it when there is one. */
  detailUrls?: string[];
  items?: ItemLink[];
  offers?: Offer[];
  /** A job posting's own structured data, when the page has it. */
  job?: JobInfo;
}

export interface JobInfo {
  title: string;
  company: string;
  datePosted: string;
  remote: boolean;
  place: string;
  experience: string;
}

export interface ResearchOptions {
  storeTab?: WebContents|null;
  settings: RoutingSettings;
  signal: AbortSignal;
  memory?: string;
  maxSources?: number;
  log(level: LogLevel, message: string): void;
  progress(message: string): void;
  takeGuidance(): string;
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export interface SearchHit {
  title: string;
  url: string;
  about?: string;
  priceFirst?: boolean;
}

export function parseSearchHtml(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const push = (rawHref: string, rawTitle: string) => {
    let href = rawHref.replace(/&amp;/g, '&');
    try {
      const u = new URL(href, 'https://duckduckgo.com');
      const target = u.searchParams.get('uddg');
      if (target) href = target;
      const bing = /bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/') ? u.searchParams.get('u') : null;
      if (bing?.startsWith('a1')) href = Buffer.from(bing.slice(2), 'base64url').toString('utf8');
    } catch {
      return;
    }
    const safe = /^https?:/i.test(href) ? safeHttpUrl(href) : null;
    const title = decode(rawTitle);
    if (!safe || !title || /duckduckgo\.com\/y\.js|\/\/(www\.)?(bing|duckduckgo)\.com\//.test(safe)) return;
    if (!hits.some((h) => h.url === safe)) hits.push({ title, url: safe });
  };
  for (const m of html.matchAll(/<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*>[\s\S]*?<\/a>/gi)) {
    const href = m[0].match(/href="([^"]+)"/i)?.[1];
    if (href) push(href, m[0]);
  }
  for (const m of html.matchAll(/<li class="b_algo"[\s\S]*?<h2[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) push(m[1], m[2]);
  return hits;
}

/** Engines that asked automated searches to stop are left alone for a while. */
const resting = new Map<string, number>();

async function searchPage(url: string, signal: AbortSignal): Promise<SearchHit[]> {
  const host = new URL(url).host;
  if ((resting.get(host) ?? 0) > Date.now()) return [];
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
  const hits = parseSearchHtml(await res.text());
  if (!hits.length || res.status === 429 || res.status === 202) resting.set(host, Date.now() + 15 * 60_000);
  return hits;
}

async function searchJson(url: string, pick: (j: any) => Array<{ title?: string; url?: string }>, signal: AbortSignal): Promise<SearchHit[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  if (!res.ok) return [];
  return pick(await res.json())
    .map((h) => ({ title: decode(h.title ?? ''), url: safeHttpUrl(h.url ?? '') ?? '' }))
    .filter((h) => h.title && h.url);
}

const ACADEMIC = /\b(stud(y|ies)|papers?|research|journal|clinical|evidence|trial|thesis|scientific|peer.reviewed)\b/i;
const TECH = /\b(software|programming|startup|open.?source|developer|api|llm|ai model|framework)\b/i;

/** Free, keyless search: a SearXNG on this computer if there is one, then public engines, then open catalogues. */
export async function webSearch(query: string, signal: AbortSignal): Promise<SearchHit[]> {
  const q = encodeURIComponent(query);
  const quiet = (p: Promise<SearchHit[]>) => p.catch((err) => {
    if (signal.aborted) throw err;
    return [] as SearchHit[];
  });
  if (process.env.AGENT_BROWSER_SEARCH_URL) return quiet(searchPage(process.env.AGENT_BROWSER_SEARCH_URL.replace('%s', q), signal));
  const own = await quiet(searchJson(`http://127.0.0.1:8888/search?format=json&q=${q}`, (j) => (Array.isArray(j?.results) ? j.results : []), signal));
  if (own.length) return own;
  const [web, extra] = await Promise.all([
    // A script gets refused or fed unrelated results; a real browser window gets what a person would.
    Promise.all(['https://duckduckgo.com/?q=', 'https://www.bing.com/search?q='].map((e) => quiet(searchInWindow(e + q, signal)))).then(([a, b]) => {
      const both = a.flatMap((h, n) => (b[n] ? [h, b[n]] : [h])).concat(b.slice(a.length));
      const unique = both.filter((h, n) => both.findIndex((x) => x.url === h.url) === n);
      const good = unique.filter((h) => onTopic(query, { title: h.title, text: h.url }));
      return good.length >= 3 ? good : unique;
    }),
    ACADEMIC.test(query)
      ? quiet(searchJson(`https://api.crossref.org/works?rows=4&query=${q}`, (j) => j.message.items.map((x: { title?: string[]; URL?: string }) => ({ title: x.title?.[0], url: x.URL })), signal))
      : TECH.test(query)
        ? quiet(searchJson(`https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=4&query=${q}`, (j) => j.hits, signal))
        : Promise.resolve([]),
  ]);
  const all = [...web.slice(0, 5), ...extra, ...web.slice(5)];
  if (all.length >= 4) return all;
  const wiki = await quiet(searchJson(`https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=${q}`, (j) => j.query.search.map((x: { title: string }) => ({ title: x.title, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}` })), signal));
  return [...all, ...wiki];
}

/** The same search page in a hidden browser, for engines that only draw results in a browser. Never answers a human check. */
async function searchInWindow(url: string, signal: AbortSignal,owned?:WebContents): Promise<SearchHit[]> {
  if (signal.aborted) return [];
  const search=async (tab:WebContents)=>{
    await Promise.race([tab.loadURL(url), sleep(12_000, signal)]);
    for (let i = 0; i < 8 && !signal.aborted && !tab.isDestroyed(); i++) {
      if (owned && !await safeExecute<boolean>(tab,`location.origin===${JSON.stringify(new URL(url).origin)} &&
        new URL(location.href).searchParams.get('q')===${JSON.stringify(new URL(url).searchParams.get('q'))}`)) {
        await sleep(600,signal);
        continue;
      }
      const raw = (await safeExecute<SearchHit[]>(tab, `Array.from(document.querySelectorAll('a[data-testid="result-title-a"], li.b_algo h2 a, a.result__a${owned?', main a[href], [role=main] a[href], a:has(h3)':''}')).filter(a=>a.getClientRects().length && getComputedStyle(a).visibility!=='hidden').map((a) => ({ title: a.innerText.trim(), url: a.href }))`, 3000)) ?? [];
      const hits = parseSearchHtml(raw.map((h) => `<a class="result__a" href="${h.url.replace(/&/g, '&amp;').replace(/"/g, '%22')}">${h.title.replace(/</g, '&lt;')}</a>`).join(''));
      if (owned) {
        const products=hits.filter(h=>detailKind(h.url)==='product');
        if (products.length) return products;
      } else if (hits.length) return hits;
      await sleep(600, signal);
    }
    return [];
  };
  return (owned ? search(owned) : withIsolatedPage(UA,search)).catch(()=>[]);
}

const MAKES = 'acura|alfa romeo|aston martin|audi|bentley|bmw|buick|cadillac|chevrolet|chevy|chrysler|dodge|ferrari|fiat|ford|genesis|gmc|honda|hyundai|infiniti|jaguar|jeep|kia|lamborghini|land rover|lexus|lincoln|lucid|maserati|mazda|mercedes-benz|mercedes|mini|mitsubishi|nissan|polestar|porsche|ram|rivian|rolls-royce|subaru|tesla|toyota|volkswagen|vw|volvo';
const LISTINGS = /\b(cheapest|lowest|least expensive|best price|best deal|for sale|price|prices|cost|buy|listings?)\b/i;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Every date written in the text ("January 15, 2027", "Jan 15", "1/15/2027"), in order, as YYYY-MM-DD. A date without a year is the next one to come. */
export function datesIn(text: string, today = new Date()): string[] {
  const out: string[] = [];
  const re = /\b(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?|(\d{1,2})\/(\d{1,2})\/(\d{4}))\b/gi;
  for (const g of text.matchAll(re)) {
    const m = g[1] ? MONTHS.indexOf(g[1].slice(0, 3).toLowerCase()) : Number(g[4]) - 1;
    const d = Number(g[2] ?? g[5]);
    let y = g[3] ?? g[6] ? Number(g[3] ?? g[6]) : today.getFullYear();
    if (m < 0 || m > 11 || d < 1 || d > 31) continue;
    if (!(g[3] ?? g[6]) && new Date(y, m, d) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) y++;
    out.push(`${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

const nextDay = (iso: string) => {
  const t = new Date(`${iso}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
};

/** A ZIP code near the middle of each state and a radius that covers most of it, for "for sale in <state>". */
const STATE_ZIP: Record<string, [string, number]> = {
  alabama: ['35111', 200], alaska: ['99501', 500], arizona: ['85541', 250], arkansas: ['72001', 200], california: ['93610', 500],
  colorado: ['80421', 250], connecticut: ['06416', 75], delaware: ['19934', 75], florida: ['34785', 400], georgia: ['31015', 200],
  hawaii: ['96813', 250], idaho: ['83631', 300], illinois: ['62521', 250], indiana: ['46168', 200], iowa: ['50021', 200],
  kansas: ['67449', 250], kentucky: ['40601', 250], louisiana: ['71301', 200], maine: ['04330', 200], maryland: ['21037', 150],
  massachusetts: ['01527', 100], michigan: ['48821', 300], minnesota: ['56301', 250], mississippi: ['39042', 200], missouri: ['65101', 250],
  montana: ['59645', 400], nebraska: ['68862', 300], nevada: ['89310', 350], 'new hampshire': ['03301', 100], 'new jersey': ['08540', 100],
  'new mexico': ['87035', 250], 'new york': ['13088', 250], 'north carolina': ['27330', 250], 'north dakota': ['58501', 250], ohio: ['43015', 200],
  oklahoma: ['73801', 250], oregon: ['97754', 250], pennsylvania: ['17013', 200], 'rhode island': ['02903', 50], 'south carolina': ['29135', 150],
  'south dakota': ['57501', 250], tennessee: ['37130', 300], texas: ['76531', 500], utah: ['84624', 250], vermont: ['05602', 100],
  virginia: ['23901', 250], washington: ['98837', 250], 'west virginia': ['26601', 150], wisconsin: ['54481', 200], wyoming: ['82501', 250],
};

const STATE_ABBR: Record<string, string> = {alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY'};

interface Car {
  year: string;
  /** As the question spells it ("Chevy"). */
  label: string;
  /** As listing sites spell it ("chevrolet"). */
  make: string;
  name: string;
}

/** People name a well-known model without its make: "cheapest 2023 f150". */
// shortcut: common US models only; another model needs its make in the question.
const MODEL_MAKES: Record<string, string> = {
  Ford: 'f-?[1-4]50|bronco|explorer|escape|mustang|maverick|ranger|expedition', Chevrolet: 'silverado|tahoe|suburban|equinox|traverse|malibu|camaro|corvette|colorado|trailblazer',
  GMC: 'sierra|yukon|acadia|terrain', Cadillac: 'escalade', Ram: '[123]500', Dodge: 'durango|charger|challenger', Jeep: 'wrangler|grand cherokee|cherokee|gladiator|compass',
  Toyota: 'tacoma|tundra|camry|corolla|rav4|highlander|4runner|prius|sienna|sequoia', Honda: 'civic|accord|cr-?v|pilot|odyssey|ridgeline|hr-?v', Nissan: 'altima|rogue|sentra|frontier|pathfinder|titan',
  Hyundai: 'elantra|tucson|santa fe|sonata|palisade|kona', Kia: 'telluride|sorento|sportage|forte', Subaru: 'outback|forester|crosstrek|impreza', Tesla: 'model [3sxy]|cybertruck', Volkswagen: 'jetta|tiguan|atlas|golf',
};

/** The car a question wants to buy: "cheapest 2024 Cadillac Escalade", "cheapest 2023 f150". */
function carAsked(question: string): Car | null {
  let q = question;
  for (const [make, models] of Object.entries(MODEL_MAKES)) q = q.replace(new RegExp(`\\b((?:19|20)\\d{2})\\s+(?=(?:${models})\\b)`, 'i'), `$1 ${make} `);
  // Listing sites file it as "F-150"; people type "f150" and "crv".
  q = q.replace(/\bf-?([1-4]50)\b/gi, 'F-$1').replace(/\b([ch])r-?v\b/gi, (_m, l: string) => `${l.toUpperCase()}R-V`);
  const car = new RegExp(`\\b((?:19|20)\\d{2})\\s+(${MAKES})\\s+([a-z0-9][a-z0-9-]*)(?:\\s+([a-z0-9][a-z0-9-]*))?`, 'i').exec(q);
  if (!car || (!LISTINGS.test(q) && !listingIntent(q).shopping)) return null;
  const make = { chevy: 'chevrolet', vw: 'volkswagen', mercedes: 'mercedes-benz' }[car[2].toLowerCase()] ?? car[2].toLowerCase().replace(/\s+/g, '_');
  // Two-word models ("Model 3", "Grand Cherokee", "Silverado 1500"); Cars.com writes spaces and hyphens as "_".
  const first = car[3].toLowerCase();
  const second = car[4]?.toLowerCase();
  const two = second && !/^(in|at|on|to|for|or|near|of|by|and|with|from|that|under|over)$/.test(second) &&
    (/^(model|grand|range|santa|crown|town|land|grand)$/.test(first) || /^(\d{1,4}|[a-z]\d{0,2}|hd)$/.test(second));
  return { year: car[1], label: car[2], make, name: two ? `${car[3]} ${car[4]}` : car[3] };
}

/** "For sale in Florida" (not shipped there): only listings in that state count. */
function stateOnly(q: string): string | undefined {
  return /ship|deliver/i.test(q) ? undefined : new RegExp(`\\b(?:in|near|around|located in)\\s+(${Object.keys(STATE_ABBR).join('|')})\\b`, 'i').exec(q)?.[1]?.toLowerCase();
}

/** Where to look when Cars.com does not load: nationwide listings on Autotrader, then Carvana (which delivers). */
export function backupListings(q: string): SearchHit[] {
  const car = carAsked(q);
  // shortcut: neither shows a city, so they cannot answer "in Florida"; add that if one ever does.
  if (!car || stateOnly(q)) return [];
  const make = car.make.replace(/_/g, '-');
  const what = `${car.year} ${car.label} ${car.name}`;
  const model = car.name.toLowerCase().replace(/\s+/g, '-');
  return [
    {
      title: `Autotrader: ${what} for sale nationwide, cheapest first`,
      url: `https://www.autotrader.com/cars-for-sale/all-cars/${car.year}/${make}/${make === 'ford' ? model.replace(/^([a-z])-(\d+)$/, '$1$2') : model}?searchRadius=0&sortBy=derivedpriceASC`,
      about: `Live Autotrader listings of ${what} for sale anywhere in the US. It names the seller but not the city.`,
    },
    { title: `Carvana: ${what}`, url: `https://www.carvana.com/cars/${car.year}-${make}-${model}`, about: `Live Carvana listings of ${what}. Carvana delivers to most of the US.` },
  ];
}

/**
 * Autotrader and CarGurus run each car's details together ("Used2024 Cadillac EscaladeLuxury39K mi55,972Dealer
 * Fees IncludedBuddy Chevrolet"). Takes them apart, keeps only the asked year and model, cheapest first.
 */
export function carCards(question: string, text: string, max = 5): string[] {
  const car = carAsked(question);
  if (!car) return [];
  const make = car.make.replace(/[_-]/g, '[\\s-]');
  const name = car.name.replace(/[^a-z0-9]+/gi, '').split('').join('[\\s-]?');
  const title = new RegExp(`${car.year} ${make} ${name}`, 'i');
  const found = new Map<string, number>();
  for (const card of text.split(/check availability/i)) {
    // CarGurus names the car several times in a card; the last one is followed by its details.
    const at = card.split(title).pop()!;
    // "Escalade ESV" is another model; a trim follows the name with no space.
    if (at === card || /^ +\S/.test(at)) continue;
    const m = /^(.{0,60}?)\s*(\d{1,3}K|\d{1,3}(?:,\d{3})?)\s*mi(?!\.)([\s\S]*)$/.exec(at);
    if (!m) continue;
    const rest = m[3].replace(/Price Drop\s*-\$(?:\d{1,3},\d{3}|\d{1,3}(?=\d{2,3},\d{3}))/i, ' ');
    const gurus = /\$(\d{1,3},\d{3})\s*Price includes/i.exec(rest);
    const price = gurus ?? /(?<![\d,$])(\d{1,3},\d{3})(?!\s*mi\b)/.exec(rest);
    if (!price) continue;
    const place = /^\s*([A-Z][A-Za-z.' -]+, [A-Z]{2})(?![A-Za-z])/.exec(rest)?.[1];
    const seller = gurus ? '' : /^(?:Dealer Fees Included|No Additional Dealer Fees)?(?:Sponsored by )?(.{2,60}?)[\d,]+ mi\. away/.exec(rest.slice(price.index + price[0].length))?.[1];
    const line = [`$${price[1]}`, `${m[2]} mi`, `${car.year} ${car.label} ${car.name} ${m[1].trim()}`.trim(), seller?.trim(), place].filter(Boolean).join(', ');
    found.set(line, Number(price[1].replace(',', '')));
  }
  // Carvana: "2023 Ford F150 SuperCrew CabXLT 5 1/2 ft51k milesCurrent price:$30,590".
  for (const m of text.matchAll(new RegExp(`${car.year} ${make} ${name}(?! ?(?:ESV|MAX|L)\\b)([^$]{0,80}?)(\\d{1,3}k) miles\\s*Current price:\\s*\\$(\\d{1,3},\\d{3})`, 'gi')))
    found.set(`$${m[3]}, ${m[2]} mi, ${car.year} ${car.label} ${car.name} ${m[1].trim()}`, Number(m[3].replace(',', '')));
  return [...found].sort((x, y) => x[1] - y[1]).slice(0, max).map(([l]) => l);
}

/**
 * Live listing pages for questions that articles cannot answer: a flight on a given day, or a car of a given
 * year for sale. Fare roundups and "cheap flights from $49" pages are about other dates; the search itself is not.
 */
export function directSources(question: string): SearchHit[] {
  const q = question.replace(/\s+/g, ' ').trim();
  const hits: SearchHit[] = [];
  if (/\b(flights?|fly|flying|airfares?|plane tickets?)\b/i.test(q) && /\bfrom\b.+\bto\b|\bto\b.+\bfrom\b/i.test(q)) {
    // Google Flights reads a plain sentence: places, the date, one-way and "cheapest" (which sorts by price).
    const [day] = datesIn(q);
    hits.push({
      title: 'Google Flights search',
      url: `https://www.google.com/travel/flights?q=${encodeURIComponent(q.slice(0, 200))}&hl=en&curr=USD`,
      about: `Live Google Flights results for "${q.slice(0, 200)}"${day ? `, departing ${day}` : ''}. Check the displayed route and dates before using any fare.`,
    });
  }
  const hotel = /\b(?:hotels?|motels?|places? to stay|lodging)\s+(?:in|near|around)\s+(.+?)(?=\s+(?:for|on|from|with|that|under|between|tonight|this|next)\b|[,.?!]|$)/i.exec(q);
  const [checkIn, until] = hotel ? datesIn(q) : [];
  if (hotel && checkIn) {
    // Google Hotels reads ISO dates reliably; spelled-out dates in a long sentence can land a day off.
    const out = until && until > checkIn ? until : nextDay(checkIn);
    hits.push({
      title: `Google Hotels: ${hotel[1]}, ${checkIn} to ${out}`,
      url: `https://www.google.com/travel/search?q=${encodeURIComponent(`${hotel[1]} hotels ${checkIn} to ${out}`)}&hl=en&curr=USD`,
      about: `Live Google Hotels results for ${hotel[1]}, checking in ${checkIn} and out ${out}. Every nightly price on it is for those dates.`,
    });
  }
  const car = carAsked(q);
  if (car) {
    const { make, name } = car;
    const model = `${make}-${name.toLowerCase().replace(/[\s-]+/g, '_')}`;
    const base = `https://www.cars.com/shopping/results/?makes[]=${encodeURIComponent(make)}&models[]=${encodeURIComponent(model)}&year_min=${car.year}&year_max=${car.year}&stock_type=all&sort=list_price`;
    hits.push({
      title: `Cars.com: ${car.year} ${car.label} ${name} for sale nationwide, cheapest first`,
      url: `${base}&maximum_distance=all`,
      about: `Live Cars.com listings of ${car.year} ${car.label} ${name} for sale anywhere in the US, cheapest first. Every listing on it is that year and model.`,
      priceFirst: true,
    });
    // "In Florida" (and not "shipped to Florida"): also the listings near that state, since the cheapest
    // nationwide five are rarely there. The answer must still check each listing's place.
    const state = new RegExp(`\\b(?:in|near|around|located in|within)\\s+(${Object.keys(STATE_ZIP).join('|')})\\b`, 'i').exec(q);
    if (state) {
      const st = state[1].toLowerCase();
      hits.push({
        title: `Cars.com: ${car.year} ${car.label} ${name} near ${state[1]}, cheapest first`,
        url: `${base}&zip=${STATE_ZIP[st][0]}&maximum_distance=${STATE_ZIP[st][1]}`,
        about: `Live Cars.com listings of ${car.year} ${car.label} ${name} within ${STATE_ZIP[st][1]} miles of the middle of ${state[1]}, cheapest first. Some may be just over the state line: check each listing's city and state.`,
        priceFirst: true,
      });
    }
  }
  return hits;
}

// Public server-rendered search results already include accessible flight labels.
// Use the selected trip type, departure field and airport codes on each row together.
export function flightMarkup(html:string):FlightView {
  const departure=/<input\b[^>]*value="([^"]{1,40})"[^>]*aria-label="Departure"/i.exec(html)?.[1] || '';
  const oneWay=/aria-label="Change ticket type\."[^>]*>[\s\S]{0,350}?>One way<\/span>/i.test(html);
  const rows:string[]=[];
  for (const block of html.split(/<li\b/i).slice(1,301)) {
    const item=block.split('</li>',1)[0];
    if (item.length>140000) continue;
    const description=/aria-label="From ([\d,]+) US dollars\. ([^"]{1,1400})"/i.exec(item);
    if (!description || !/Select flight/i.test(description[2])) continue;
    const codes=[...item.matchAll(/>([A-Z]{3})</g)].map(m=>m[1]);
    const amount=dollars(description[1]);
    const prices=[...item.matchAll(/\$[\d,]+(?:\.\d\d)?/g)].map(m=>dollars(m[0]));
    if (codes.length<2 || !prices.length || prices.some(p=>p!==amount)) continue;
    rows.push(codes[0]+' – '+codes[1]+' $'+amount+' '+description[2]);
  }
  return {departure,oneWay,rows};
}

// Only follow redirects inside a supported public listing section on the same origin.
async function publicListing(url:string,signal:AbortSignal,log?:ResearchOptions['log']):Promise<ResearchSource|null> {
  const u=new URL(url);
  const flights=u.origin==='https://www.google.com' && u.pathname==='/travel/flights' && u.searchParams.get('curr')==='USD';
  const shoes=u.origin==='https://www.reebok.com' && /^\/products\/[\w-]+$/.test(u.pathname);
  const vehicle=/^https:\/\/www\.(?:kbb|autotrader)\.com$/.test(u.origin) && u.pathname.startsWith('/cars-for-sale/');
  if (!flights && !shoes && !vehicle) return null;
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(14000)]);
  const get=(target:URL)=>fetch(target,{redirect:'manual',credentials:'omit',headers:{Accept:'text/html','Accept-Language':'en-US,en;q=0.9'},signal:timeout});
  let response=await get(u);
  for (let i=0;i<3 && [301,302,303,307,308].includes(response.status);i++) {
    const next=response.headers.get('location');
    if (!next) break;
    const to=new URL(next,response.url);
    if (flights) log?.('action','Page evidence: flight redirect '+(to.origin!==u.origin ? 'external' : to.pathname.startsWith('/travel/flights') ? 'results' : 'outside results'));
    if (to.origin!==u.origin || to.username || to.password ||
        !(flights ? /^\/travel\/flights(?:\/|$)/.test(to.pathname) :
          vehicle ? to.pathname.startsWith('/cars-for-sale/') : to.pathname===u.pathname)) break;
    await response.body?.cancel();
    response=await get(to);
  }
  log?.('action','Page evidence: '+u.hostname+' HTTP '+response.status);
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/html')) return null;
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let html='',bytes=0;
  for (;;) {
    const chunk=await reader.read();
    if (chunk.done) break;
    if ((bytes+=chunk.value.length)>6000000) {await reader.cancel();return null;}
    html+=decoder.decode(chunk.value,{stream:true});
  }
  html+=decoder.decode();
  const title=decode(/<title[^>]*>([^<]{1,500})/i.exec(html)?.[1] || '').trim().replace(/&#x27;/gi,"'");
  if (!title || isBlockedPage({title,text:''})) return null;
  if (flights) {
    const flightView=flightMarkup(html);
    log?.('action','Page evidence: '+(html.includes('Change ticket type.')?'trip selector':'no trip selector')+', flight rows='+flightView.rows.length+', departure='+!!flightView.departure+', one way='+flightView.oneWay);
    if (!flightView.rows.length || !flightView.oneWay || !flightView.departure) return null;
    return {url,title,flightView,text:scrubUntrusted(flightView.rows.join('\n').slice(0,12000)).text};
  }
  const blocks:string[]=[],options:string[]=[];
  for (const chunk of html.split(/<script\b/i).slice(1,501)) {
    const end=chunk.indexOf('</script>'),start=chunk.indexOf('>');
    if (start<0 || end<start || end>200000) continue;
    const payload=chunk.slice(start+1,end);
    if (/application\/ld\+json/i.test(chunk.slice(0,start))) blocks.push(payload);
    if (payload.includes('selectedOptions:')) options.push(payload);
  }
  const offers=offersFromJson(blocks,url);
  if (vehicle) {
    const finalUrl=response.url;
    const detailUrls=[...new Set([...html.matchAll(/\bhref=["']([^"']*\/cars-for-sale\/vehicle\/\d+[^"']*)["']/gi)]
      .map(m=>webAddress(m[1].split('?')[0],finalUrl))
      .filter(v=>v && new URL(v).origin===u.origin && detailKind(v)==='car'))].slice(0,75);
    if (detailKind(finalUrl)==='car') {
      if (!offers.some(x=>x.price && x.currency==='USD')) return null;
      return {url:finalUrl,title,offers,text:title};
    }
    return detailUrls.length ? {url:finalUrl,title,text:title,detailUrls} : null;
  }
  bindStoreSizes(url,offers,options);
  return offers.some(x=>x.size && x.price && x.availability) ? {url,title,offers,text:title} : null;
}

// Keep all variant and search parameters. Ignore only tracking fields and
// differences in encoding or ordering introduced by the browser.
export function storeKey(raw:string) {
    if (!webAddress(raw)) return '';
    const u=new URL(raw);
    u.hash='';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_.*|clkid|athbdg)$/i.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    return u.href;
}
export function sameStoreAddress(a:string,b:string) {
  return !!storeKey(a) && storeKey(a)===storeKey(b);
}

export function storeSearchMatches(current:string,seed:string) {
  if (!webAddress(current) || !webAddress(seed)) return false;
  const actual=new URL(current),expected=new URL(seed);
  return actual.origin===expected.origin && actual.pathname===expected.pathname &&
    [...expected.searchParams].every(([k,v])=>actual.searchParams.getAll(k).length===1 && actual.searchParams.get(k)===v);
}

// Use the retailer's visible search control when it is unambiguous. Only
// submit this task's query on the requested origin, never an account form.
async function enterStoreSearch(tab:WebContents,seed:string,query:string,signal:AbortSignal) {
  const origin=new URL(seed).origin;
  await tab.loadURL(origin+'/');
  for (let i=0;i<24 && !tab.isDestroyed() && !signal.aborted;i++) {
    await sleep(250,signal);
    const focused=await safeExecute<boolean>(tab,`(()=>{
      if (location.origin!==${JSON.stringify(origin)} || location.pathname!=='/') return false;
      const fields=Array.from(document.querySelectorAll('input[type=search],input[role=searchbox],input[name=q],input[id=search],input[placeholder*="search" i]'))
        .filter(e=>e.getClientRects().length && ['text','search'].includes(e.type) && !e.disabled && !e.readOnly &&
          (!e.form || (!e.form.querySelector('input[type=password]') && e.form.method==='get' && new URL(e.form.action).origin===location.origin)));
      if(fields.length!==1) return false;
      fields[0].focus(); fields[0].select();
      return document.activeElement===fields[0];
    })()`);
    if(focused!==true) continue;
    await tab.insertText(query);
    if (!await safeExecute<boolean>(tab,`location.origin===${JSON.stringify(origin)} &&
        document.activeElement instanceof HTMLInputElement && document.activeElement.value===${JSON.stringify(query)}`)) return false;
    tab.sendInputEvent({type:'keyDown',keyCode:'Enter'});
    tab.sendInputEvent({type:'keyUp',keyCode:'Enter'});
    return true;
  }
  return false;
}

/** Reads one page in a temporary browser context that has none of the user's cookies or logins. */
export async function readPageIsolated(url: string, signal: AbortSignal, ready?: RegExp, flightTopic?:string, waitFor?:'listing'|'product', owned?:WebContents, searchQuery?:string): Promise<ResearchSource | null> {
  if (signal.aborted || !safeHttpUrl(url)) return null;
  const storefront=waitFor==='product' || waitFor==='listing';
  const read=async (tab:WebContents):Promise<ResearchSource|null> => {
    const isolated=owned ? undefined : tab as HeadlessTab;
    const matches=(value:string)=>sameStoreAddress(value,url) || (waitFor==='listing' && storeSearchMatches(value,url));
    const onAbort = () => void isolated?.close();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      if (owned) {
        // tabs.update resolves before navigation. Never read the preceding document.
        // Follow the displayed result when still on the listing page. Other
        // comparisons use the exact hrefs already collected from that page.
        const submitted=waitFor==='listing' && searchQuery && typeof tab.insertText==='function' &&
          await enterStoreSearch(tab,url,searchQuery,signal);
        const followed=waitFor==='product' && await safeExecute<boolean>(tab,`(()=>{
          const target=${JSON.stringify(url)};
          const a=Array.from(document.links).find(el=>el.href===target && !el.download &&
            el.origin===location.origin && (!el.target || el.target==='_self') &&
            el.getClientRects().length && !el.closest('form,header,nav,footer'));
          if (!a) return false;
          a.scrollIntoView({block:'center'});
          a.click();
          return true;
        })()`);
        if (!submitted && followed!==true) await tab.loadURL(url);
        let arrived=false;
        for (let i=0;i<60 && !signal.aborted && !tab.isDestroyed();i++) {
          await sleep(250,signal);
          const current=await safeExecute<string>(tab,"document.readyState==='loading'?'':location.href",1000);
          if (current && matches(current)) {
            // SPA links can change location while still displaying the listing.
            if (followed===true && !await safeExecute<boolean>(tab,"!!document.querySelector('main h1,[role=main] h1')")) continue;
            arrived=true; break;
          }
        }
        if (!arrived) return null;
      } else await Promise.race([tab.loadURL(url), sleep(14_000, signal)]);
      if (tab.isDestroyed()) return null;
      const grab = () =>
        safeExecute<{ title: string; text: string; links: string; job: string; cardLinks: string[]; hrefs: string[]; items: ItemLink[]; blocks: string[]; options?: string[]; panel?: StockPanel; flightView?: FlightView }>(
          tab,
          `(() => {
            const root = (document.querySelector('article, main, [role="main"], #content') || document.body).cloneNode(true);
            root.querySelectorAll('script, style, nav, footer, aside, noscript, svg, form, [aria-hidden="true"]').forEach((e) => e.remove());
            // Detached clones lose layout boundaries. Keep prices separate from adjacent numbers.
            root.querySelectorAll('h1,h2,h3,p,li,div,section,br,dt,dd,tr').forEach(e=>e.after('\\n'));
            const lines = (root.innerText || root.textContent || '').split('\\n').map((l) => l.replace(/\\s+/g, ' ').trim()).filter((l) => l.length > 2);
            const seen = new Set();
            const links = Array.from((document.querySelector('main, [role="main"], #content') || document.body).querySelectorAll('a[href]'))
              .map((a) => [(a.innerText || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim(), a.href])
              .filter(([t, h]) => t.length >= 12 && t.length <= 140 && /^https?:/.test(h) && !seen.has(h) && seen.add(h))
              // Postings and listings (deep paths, ids) before menus and footers.
              .map((l) => [l, (/\\/(jobs?|job-listing|viewjob|postings?|listings?|vehicledetail|rc\\/clk|item|product|p)\\b|[?&](jk|jobid|id)=|\\d{5,}/i.test(l[1]) ? 2 : 0) + (new URL(l[1]).pathname.split('/').filter(Boolean).length >= 2 ? 1 : 0)])
              .sort((a, b) => b[1] - a[1]).map(([l]) => l)
              .slice(0, 40).map(([t, h]) => t + ' -> ' + h.split('#')[0].slice(0, 200)).join('\\n');
            // A job posting's own data (schema.org JobPosting): its date is often nowhere in the visible text.
            let job = '';
            for (const sc of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
              try {
                const all = [].concat(JSON.parse(sc.textContent || 'null') || []).flatMap((x) => (x && x['@graph']) || [x]);
                const j = all.find((x) => x && /JobPosting/.test(String(x['@type'])));
                if (!j) continue;
                const place = [].concat(j.jobLocation || []).map((l) => l && l.address ? [l.address.addressLocality, l.address.addressRegion].filter(Boolean).join(', ') : '').filter(Boolean).join('; ');
                job = JSON.stringify({ title: j.title || '', company: (j.hiringOrganization && j.hiringOrganization.name) || '', datePosted: String(j.datePosted || '').slice(0, 10), remote: /TELECOMMUTE/i.test(String(j.jobLocationType || '')), place, experience: typeof j.experienceRequirements === 'string' ? j.experienceRequirements.slice(0, 120) : (j.experienceRequirements && j.experienceRequirements.monthsOfExperience ? j.experienceRequirements.monthsOfExperience + ' months' : '') });
                break;
              } catch {}
            }
            // A listing card's own page: its link, with the price shown on the card around it.
            const cardSeen = new Set();
            const cardPrice = /\\$\\s?(?:\\d{1,3}(?:,\\d{3})+|\\d{4,7})(?!\\s*\\/\\s*mo)/;
            const isListing = /\\/(vehicledetail|vehicle|vdp|listing|listings|inventory|details)\\/[^?#]*\\d{4,}|\\/(19|20)\\d{2}\\/[\\w-]+\\/[\\w-]+\\/\\d{6,}|[?&#](listing|listingId|vin)=\\w{4,}/i;
            const cardLinks = Array.from(document.querySelectorAll('a[href]'))
              .filter((a) => isListing.test(a.href))
              .map((a) => {
                // The car's number is in the path on most sites; what follows it there is only tracking.
                const href = (/[?&#](listing|listingId|vin)=/i.test(a.href) ? a.href : /\\d{4,}/.test(a.pathname) ? a.origin + a.pathname : a.href.replace(/#(?!listing=).*$/, '')).slice(0, 300);
                if (cardSeen.has(href)) return '';
                let c = a;
                for (let k = 0; k < 8 && c.parentElement && !cardPrice.test(c.innerText || ''); k++) c = c.parentElement;
                const m = cardPrice.exec(c.innerText || '');
                // A box with several cars in it: the price belongs to one of the others.
                if (!m || new Set(Array.from(c.querySelectorAll('a[href]')).filter((x) => isListing.test(x.href)).map((x) => x.pathname)).size > 1) return '';
                const name = /(19|20)\\d{2} [A-Z][^\\n$]{2,60}/.exec((a.getAttribute('aria-label') || '') + '\\n' + (c.innerText || ''));
                cardSeen.add(href);
                const mi = /(\\d{1,3}(?:,\\d{3})|\\d{1,3}(?:\\.\\d)?k)\\s*mi(?:les)?(?! away)/i.exec(c.innerText || '');
                return m[0].replace(/\\s/g, '') + (mi ? ' ' + mi[1] + ' mi' : '') + (name ? ' ' + name[0].replace(/ -> /g, ' ').trim() : '') + ' -> ' + href;
              })
              .filter(Boolean)
              .slice(0, 60);
            // Every named thing the page links to. "$70 at Amazon" buttons take the name of the heading above them.
            const heads = Array.from(document.querySelectorAll('h1, h2, h3, h4'));
            const money = /\\$\\s?\\d[\\d,]*(\\.\\d{2})?/;
            const itemSeen = new Set();
            const items = [];
            for (const a of Array.from(document.querySelectorAll('a[href]'))) {
              if (items.length >= 400) break;
              if (!/^https?:/.test(a.href) || a.closest('nav, header, footer') || a.href.split('#')[0] === location.href.split('#')[0]) continue;
              const img = a.querySelector('img[alt]');
              const own = (a.innerText || '').replace(/\\s+/g, ' ').trim();
              let name = [own, a.getAttribute('aria-label'), a.title, img && img.alt].map((t) => (t || '').replace(/\\s+/g, ' ').trim()).find((t) => t.length >= 6 && /[a-z]{3}/i.test(t) && !/^(\\$|shop|buy|see|check|view|get|read|learn|add|order|from|at|save|more|amazon|walmart|best buy|target|price)\\b/i.test(t)) || '';
              const button = !name && (money.test(own) || /^(shop|buy|see|check|view|get|order|at|from|amazon|walmart|best buy|target|price)\\b/i.test(own));
              if (button) {
                const above = heads.filter((h) => h.compareDocumentPosition(a) & 4).pop();
                name = above ? (above.innerText || '').replace(/\\s+/g, ' ').trim() : '';
              }
              if (name.length < 4) continue;
              let price = (money.exec(own) || [''])[0];
              for (let c = a.parentElement, k = 0; !price && c && k < 5 && (c.innerText || '').length < 500; k++, c = c.parentElement) price = (money.exec(c.innerText || '') || [''])[0];
              const key = name + a.href;
              if (itemSeen.has(key)) continue;
              itemSeen.add(key);
              items.push({ name: name.slice(0, 200), price: price.replace(/\\s/g, ''), url: a.href.slice(0, 600) });
            }
            const blocks = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0,20).map(s => s.textContent || '').filter(t => t.length <= 200000);
            // Only accept a card with one destination and one explicit purchase price.
            if (${waitFor==='listing'}) {
              const cards=document.querySelectorAll('main article,main li,main [data-test*="product-card" i],main [data-testid*="product-card" i]');
              const entries=[];
              for(const card of Array.from(cards).slice(0,200)){
                if(!card.getClientRects().length) continue;
                const anchors=Array.from(card.querySelectorAll('a[href]'));
                if(new Set(anchors.map(a=>a.href)).size!==1 || anchors[0].origin!==location.origin) continue;
                const name=anchors.map(a=>a.innerText.trim() || a.querySelector('img')?.alt).find(t=>t && /[a-z]{3}/i.test(t));
                const lines=card.innerText.split('\\n').map(t=>t.trim());
                const prices=lines.filter(t=>/^\\$\\d+(?:\\.\\d{2})?$/.test(t));
                if(!name || prices.length!==1 || card.innerText.split('$').length!==2 ||
                  /from |monthly|per month|subscribe|membership|select options|choose size/i.test(card.innerText)) continue;
                const negative=/out of stock|sold out|unavailable|preorder|backorder/i.test(card.innerText);
                const buy=Array.from(card.querySelectorAll('button')).some(b=>b.getClientRects().length && !b.matches(':disabled,[aria-disabled=true]') && /^add to (cart|bag)$/i.test(b.innerText.trim()));
                const available=buy && lines.some(t=>/^(in stock|available for shipping)$/i.test(t));
                entries.push({'@type':'Product',name,url:anchors[0].href,offers:{price:prices[0].slice(1),priceCurrency:'USD',
                  availability:negative?'OutOfStock':available?'InStock':'',itemCondition:lines.find(t=>/^condition: (new|used|refurbished)$/i.test(t))?.slice(11)}});
              }
              if(entries.length) blocks.unshift(JSON.stringify(entries));
            }
            // Read product metadata only when each property has a single unambiguous value.
            const meta=key=>{
              const values=new Set(Array.from(document.querySelectorAll('meta[property="'+key+'"]')).map(m=>m.content.trim()).filter(Boolean));
              return values.size===1 ? [...values][0] : '';
            };
            const price=meta('product:price:amount'), priceCurrency=meta('product:price:currency');
            const availability=meta('product:availability'), condition=meta('product:condition');
            const productUrl=meta('og:url'), productName=meta('og:title');
            if (meta('og:type')==='product' && productUrl && productName && price && priceCurrency==='USD' &&
                /^in[ _-]?stock$/i.test(availability) && /^new$/i.test(condition)) {
              blocks.push(JSON.stringify({'@type':'Product',name:productName,url:productUrl,
                offers:{price,priceCurrency,availability:'InStock',itemCondition:'NewCondition'}}));
            }
            // Microdata is sometimes the only machine-readable offer. Scope every
            // field to one product and one offer so siblings cannot supply stock.
            const main=document.querySelector('main,[role="main"]') || document.body;
            const products=Array.from(main.querySelectorAll('[itemscope][itemtype$="/Product"]'));
            if (products.length===1) {
              const product=products[0];
              const props=(root,key)=>Array.from(root.querySelectorAll('[itemprop~="'+key+'"]'))
                .filter(e=>e.parentElement?.closest('[itemscope]')===root);
              const field=(root,key)=>{
                const values=new Set(props(root,key).map(e=>e.getAttribute('content') || e.getAttribute('href') || e.innerText?.trim()).filter(Boolean));
                return values.size===1 ? [...values][0] : '';
              };
              const name=field(product,'name');
              const scopes=props(product,'offers').filter(e=>e.getAttribute('itemtype')?.endsWith('/Offer'));
              if (name && scopes.length===1) {
                const offer=scopes[0],price=field(offer,'price'),priceCurrency=field(offer,'priceCurrency');
                const availability=field(offer,'availability'),itemCondition=field(offer,'itemCondition') || field(product,'itemCondition');
                const url=field(offer,'url') || field(product,'url');
                if (url && price && priceCurrency && availability)
                  blocks.push(JSON.stringify({'@type':'Product',name,offers:{url,price,priceCurrency,availability,itemCondition}}));
              }
            }
            const hrefs = Array.from(new Set(Array.from(document.querySelectorAll('a[href]'))
              .filter(a => !a.closest('header, footer, nav') && (!${!!owned} ||
                (a.getClientRects().length && getComputedStyle(a).visibility!=='hidden'))).map(a => a.href)
              .filter(u => u.startsWith('https://') && u.length <= 600))).slice(0, 800);
            const options = location.hostname==='www.reebok.com' ? Array.from(document.scripts)
              .filter(s=>!s.src && s.text.length<100000 && s.text.includes('selectedOptions:'))
              .slice(0,4).map(s=>s.text) : [];
            // Form values and accessible flight descriptions are absent from cloned text.
            let flightView;
            if (location.hostname==='www.google.com' && location.pathname.startsWith('/travel/flights')) {
              const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
              const departure=Array.from(document.querySelectorAll('input[aria-label="Departure"]')).find(visible);
              const rows=Array.from(document.querySelectorAll('li, [role="listitem"]')).filter(visible)
                .filter(e=>!e.querySelector('li, [role="listitem"]'))
                .map(e=>[e.innerText,...Array.from(e.querySelectorAll('[aria-label]')).map(a=>a.getAttribute('aria-label'))].join(' ').slice(0,1800))
                .filter(t=>/\\$[0-9]/.test(t)).slice(0,50);
              const oneWay=Array.from(document.querySelectorAll('[role="combobox"], [aria-selected="true"], [role="button"]'))
                .some(e=>visible(e) && /^one[ -]way$/i.test(e.innerText?.trim()));
              flightView={departure:departure?.value || '',oneWay,rows};
            }
            if ((location.hostname==='www.kayak.com' && location.pathname.startsWith('/flights/')) ||
                (location.hostname==='www.expedia.com' && location.pathname==='/Flights-Search')) {
              const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
              const labels=Array.from(document.querySelectorAll('button, [role="button"], [role="combobox"], input, [aria-selected="true"]'))
                .filter(visible).map(e=>[e.innerText,e.value,e.getAttribute('aria-label')].filter(Boolean).join(' ').trim());
              const oneWay=labels.some(t=>/\\bone[ -]way\\b/i.test(t) && !/round[ -]?trip/i.test(t));
              const departure=labels.find(t=>t.length<100 && /\\b(?:depart|departure|leaving|date|sun|mon|tue|wed|thu|fri|sat)\\b/i.test(t) &&
                /\\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{1,2}\\b/i.test(t)) || '';
              const rows=Array.from(document.querySelectorAll('[data-resultid], [data-test-id="offer-listing"], [data-stid="offer-listing"], .nrc6, li[role="listitem"]'))
                .filter(visible).map(e=>[e.innerText,...Array.from(e.querySelectorAll('[aria-label]')).map(a=>a.getAttribute('aria-label'))].join(' ').slice(0,2200))
                .filter(t=>/\\$[0-9]/.test(t)).slice(0,60);
              flightView={oneWay,departure,rows};
            }
            // Scope visible evidence to the primary purchase area, excluding recommendation cards.
            const visibleNode=e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
            const titles=Array.from(document.querySelectorAll('main h1, [role="main"] h1')).filter(visibleNode);
            let panel;
            if (titles.length===1) {
              const area=titles[0].closest('main,[role="main"]');
              const texts=selector=>Array.from(area.querySelectorAll(selector)).filter(visibleNode)
                .filter(e=>!e.closest('aside,li,[data-testid*="recommend" i],[data-test*="carousel" i]'))
                .map(e=>e.innerText.trim()).filter(Boolean);
              const prices=texts('[data-test="product-price"],[data-testid="price"],[itemprop="price"],[data-testid="currentPrice"]');
              const states=texts('[data-test="stockStatus"],[data-testid="availability"],[itemprop="availability"],[data-test="availability"]');
              const buttons=Array.from(area.querySelectorAll('button')).filter(b=>visibleNode(b) && !b.closest('aside,li') && /^add to (cart|bag)$/i.test(b.innerText.trim()));
              let scope=titles[0].parentElement;
              while(scope && scope!==area && !buttons.some(b=>scope.contains(b))) scope=scope.parentElement;
              const controls=buttons.filter(b=>scope?.contains(b));
              const scoped=scope && scope!==area && controls.length===1 && scope.innerText.length<4000 &&
                !scope.querySelector('article,[data-testid*="recommend" i],[data-test*="carousel" i]');
              const methods=scoped ? Array.from(scope.querySelectorAll('button')).filter(b=>visibleNode(b) &&
                !b.matches(':disabled,[aria-disabled=true]') && /^shipping\\b/i.test(b.innerText.trim()) &&
                (b.matches('[aria-pressed=true],[aria-selected=true]') || /, selected$/i.test(b.getAttribute('aria-label') || ''))) : [];
              const shipping=methods.length===1 ? methods[0].innerText.trim().replace(/\\s+/g,' ') : '';
              const summary=scoped ? scope.innerText.split(/add to (?:cart|bag)/i)[0] : '';
              const amounts=summary.split(/^(?:shipping|pickup|delivery)$/im)[0].split('\\n').map(t=>t.trim()).filter(t=>/^\\$/.test(t));
              const condition=area.innerText.match(/\\bCondition:\\s*(New|Used|Refurbished)\\b/i)?.[1] || '';
              for(const region of area.querySelectorAll('[data-test*="product-detail-fulfillment"],[data-testid="fulfillment"]')) {
                if (!visibleNode(region)) continue;
                const lines=region.innerText.split('\\n').map(t=>t.trim());
                states.push(...lines.filter(t=>/^(?:in stock|out of stock|sold out|unavailable|available for shipping)$/i.test(t)));
              }
              const state=states.length ? [...new Set(states)].join(' ') : '';
              const selectable=area.querySelector('select[name*="size" i],input[name*="size" i],input[name*="color" i]');
              panel={shipping,amounts,name:titles[0].innerText.trim().slice(0,200),prices:prices.slice(0,20),status:state,condition,
                blocked:!!selectable || /pre[- ]?order|back[- ]?order|sold out|out of stock|per month|select (a )?(size|color)/i.test(summary) || controls.some(c=>c.matches(':disabled,[aria-disabled=true]')),
                enabled:!selectable && controls.length===1 && !controls[0].matches(':disabled,[aria-disabled=true]')};
            }
            return { hrefs, blocks, options, flightView, panel, title: document.title, text: lines.join('\\n').slice(0, 12000), links, job, cardLinks, items };
          })()`,
          4000
        );
      let page = await grab();
      let checkedShipping=false;
      let retried=false;
      // Google can resolve the date and trip type but leave both airport fields blank.
      const pair=flightTopic && airportPair(flightTopic);
      if (isolated && pair && page?.flightView?.oneWay && !page.flightView.rows.length &&
          datesIn(page.flightView.departure)[0]===pair.days[0] && /^https:\/\/www\.google\.com\/travel\/flights(?:[/?]|$)/.test(isolated.page.url())) {
        const browser=isolated.page;
        const selectAirport=async (label:string,code:string)=>{
          const field=browser.locator('input[aria-label^="'+label+'"]:visible').first();
          await field.click({timeout:2000});
          const input=browser.locator('input:focus');
          await input.fill(code,{timeout:2000});
          const option=browser.getByRole('option').filter({hasText:new RegExp('\\b'+code+'\\b')}).first();
          await option.click({timeout:3500});
        };
        try {
          const search=browser.getByRole('button',{name:'Search',exact:true});
          if (await search.isVisible() && !signal.aborted) {
            await selectAirport('Where from',pair.from);
            await selectAirport('Where to',pair.to);
            await search.click({timeout:2500});
          }
        } catch { /* Continue to independent results if the form changes. */ }
      }
      // Search pages draw their results a few seconds after loading.
      const readyForListing=()=>{
        if (!page) return false;
        if (waitFor==='listing') return page.hrefs.filter(h=>!!detailKind(h)).length>=3 &&
          (!page.hrefs.some(h=>detailKind(h)==='product') || offersFromJson(page.blocks,tab.getURL() || url).some(o=>dollars(o.price)>0));
        if (waitFor==='product') return !!shippingOffer(tab.getURL() || url,page.panel).length || !!visibleOffer(tab.getURL() || url,page.panel).length ||
          offersFromJson(page.blocks,tab.getURL() || url).some(o=>o.url.split('?')[0]===(tab.getURL() || url).split('?')[0] && o.availability && o.currency==='USD' && dollars(o.price)>0);
        return page.flightView && flightTopic ? !!datedFare(flightTopic,page.flightView) : !!ready?.test(page.text);
      };
      for (let i = 0; (ready || waitFor) && i < (retried ? 19 : 12) && !signal.aborted && !tab.isDestroyed() && !readyForListing(); i++) {
        // Retry only an empty detail shell. Never refresh a negative stock
        // result, a challenge, or an item with a known price.
        if (isolated && waitFor==='product' && i===7 && page?.panel && !checkedShipping &&
            !page.panel.status && !page.panel.enabled && !page.panel.blocked &&
            !page.panel.prices.length && !page.panel.amounts?.length && !page.blocks.length &&
            !isBlockedPage(page) && !/out of stock|unavailable|sold out|not available|access denied|captcha/i.test(page.text) &&
            isolated.page.url().split('#')[0]===url.split('#')[0]) {
          const response=await isolated.page.reload({waitUntil:'domcontentloaded',timeout:12000});
          if (!response?.ok() || isolated.page.url().split('#')[0]!==url.split('#')[0]) return null;
          page=await grab();
          retried=true;
          continue;
        }
        // In an isolated context only, inspect the shipping tab when the
        // default pickup store has different stock. Never submit a form.
        if (owned && !matches(tab.getURL())) return null;
        if (owned && waitFor==='product' && !checkedShipping && page?.panel && !page.panel.shipping) {
          checkedShipping=!!await safeExecute<boolean>(tab,`(()=>{
            const choices=Array.from(document.querySelectorAll('main button,[role="main"] button')).filter(b=>
              b.getClientRects().length && !b.closest('form,aside,li,article') && !b.matches(':disabled,[aria-disabled=true]') &&
              /^Shipping\\s+(?:Arrives|Get it|Ships) (?:by |on )?(?:today|tomorrow|[a-z]+,? [a-z]+ \\d{1,2})$/i.test(b.innerText.trim()));
            if(choices.length!==1) return false;
            choices[0].click();
            return true;
          })()`);
        }
        if (isolated && waitFor==='product' && !checkedShipping && page?.panel && !page.panel.shipping) {
          const method=isolated.page.getByRole('button',{name:/^Shipping (?:Arrives|Get it|Ships) (?:by |on )?(?:today|tomorrow|[a-z]+,? [a-z]+ \d{1,2}),?\s*$/i});
          if (await method.count()===1 && await method.evaluate(b=>b.tagName==='BUTTON' && !b.closest('form,aside,li,article') &&
            !!b.closest('main,[role="main"]') && !b.matches(':disabled,[aria-disabled=true]') && /^Shipping\s/i.test((b as HTMLElement).innerText)).catch(()=>false)) {
            checkedShipping=true;
            await method.click({timeout:1500}).catch(()=>{});
          }
        }
        await sleep(1000, signal);
        page = (await grab()) ?? page;
      }
      if ((page?.text.length ?? 0) < 300) {
        await sleep(1500, signal);
        if (tab.isDestroyed()) return null;
        page = (await grab()) ?? page;
      }
      if (isolated && process.env.TABHAUS_INVENTORY_AUDIT==='1' && waitFor==='product') {
        const panel=page?.panel;
        const signals=await isolated.page.evaluate(()=>{
          const root=document.querySelector('main,[role="main"]');
          const text=(root as HTMLElement)?.innerText || '';
          return {money:/\$\d/.test(text),cart:/add to (cart|bag)/i.test(text),arrivals:/arrives by/i.test(text),loading:!!root?.querySelector('[aria-label*="loading" i]')};
        }).catch(()=>({}));
        console.log('Purchase panel',JSON.stringify({...signals,retried,title:!!panel,prices:panel?.prices.length,amounts:panel?.amounts?.length,
          shipping:!!panel?.shipping,enabled:panel?.enabled,blocked:panel?.blocked,stockLabel:!!panel?.status,structured:page?.blocks.length}));
      }
      if (!page || (page.text.length < 120 && !page.blocks.some(b=>b.includes('availability')) && !page.panel?.status && !page.hrefs.some(h=>!!detailKind(h)))) return null;
      // Search results are written by strangers: lines that give an AI orders never reach the model.
      const job = (() => {
        try {
          return page.job ? (JSON.parse(page.job) as JobInfo) : undefined;
        } catch {
          return undefined;
        }
      })();
      // The posting's own data goes first in its text, where the notes and the date check can see it.
      const head = job ? `Posting data: ${job.title}${job.company ? ` at ${job.company}` : ''}${job.datePosted ? `, posted ${job.datePosted}` : ''}${job.remote ? ', remote' : ''}${job.place ? `, ${job.place}` : ''}${job.experience ? `, experience: ${job.experience}` : ''}\n` : '';
      if (owned && (signal.aborted || tab.isDestroyed() ||
        !matches(await safeExecute<string>(tab,'location.href') || ''))) return null;
      const hrefs = page.hrefs || [];
      const offers = offersFromJson(page.blocks ?? [], tab.getURL() || url, hrefs);
      if (page.options?.length) bindStoreSizes(tab.getURL() || url,offers,page.options);
      const productUrl=tab.getURL() || url;
      const local=offers.filter(x=>x.url.split('#')[0]===productUrl.split('#')[0]);
      if (/out of stock|sold out|unavailable/i.test(page.panel?.status || '')) {
        for(const item of offers) if(item.url.split('?')[0]===productUrl.split('?')[0]) item.availability='OutOfStock';
      } else {
        const visible=shippingOffer(productUrl,page.panel)[0] ?? visibleOffer(productUrl,page.panel)[0];
        if (visible && !offers.some(o=>o.url.split(/[?#]/)[0]===productUrl.split(/[?#]/)[0])) offers.unshift(visible);
        else if (visible && local.length===1 && !local[0].size && !local[0].availability && dollars(local[0].price)===dollars(visible.price))
          local[0].availability=visible.availability;
      }
      const facts = offers.slice(0, 10).map(({url: _, ...data}) => JSON.stringify(data)).join('\n');
      return { inventoryBlocked:!!page.panel && (/out of stock|sold out|unavailable/i.test(page.panel.status) || !!page.panel.prices.length || !!page.panel.condition || !!page.panel.blocked), flightView:page.flightView, detailUrls:hrefs.filter(u=>safeHttpUrl(u) && detailKind(u)), offers, title: page.title || url, url: tab.getURL() || url, text: scrubUntrusted(head + (facts ? facts + '\n' : '') + page.text).text, links: page.links ? scrubUntrusted(page.links).text : undefined, job, listingLinks: (page.cardLinks ?? []).filter((l) => !!safeHttpUrl(l.split(' -> ')[1] ?? '')), items: (page.items ?? []).filter((x) => !!safeHttpUrl(x.url)) };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  };
  if (owned) return read(owned);
  return (storefront ? withStorePage(url,signal,read) : withIsolatedPage(UA,read)).catch(()=>null);
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/** Keeps only notes whose numbers really appear on the page. */
export function groundedFacts(facts: string[], text: string): string[] {
  const numbers = new Set((text.match(/\d[\d,.]*/g) || []).map((n) => n.replace(/[,.]+$/, '').replace(/,/g, '')));
  return facts
    .map((f) => f.trim())
    .filter((f) => f.length > 3 && !/^"?none\b/i.test(f))
    .filter((f) => (f.match(/\d[\d,.]*/g) || []).every((n) => numbers.has(n.replace(/[,.]+$/, '').replace(/,/g, ''))));
}

/** The lines of a listing page that carry a price, with the line before each for what it is. */
export function priceLines(text: string, max = 12): string[] {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < max; i++) {
    if (/\$\s?\d/.test(lines[i])) out.push(`${i > 0 && !/\$\s?\d/.test(lines[i - 1]) ? `${lines[i - 1]} ` : ''}${lines[i]}`.slice(0, 300));
  }
  return out;
}

/**
 * Listing pages (Cars.com and the like) put a bare price on its own line, then the item's details on the
 * lines after it. Groups each price with its details, dropping discount badges and monthly estimates.
 */
export function listingBlocks(text: string, max = 5): string[] {
  const lines = text.split('\n').map((l) => l.trim());
  const price = /^\$\s?\d{1,3}(,\d{3})+(\.\d\d)?$|^\$\s?\d{2,6}(\.\d\d)?$/;
  const noise = /^\$[\d.]+K$|\/mo\b|^(check availability|great deal|good deal|fair deal|high demand|price drop|save|sponsored|new|used)$/i;
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < max; i++) {
    if (!price.test(lines[i])) continue;
    const parts = [lines[i]];
    // A second dollar figure right under the price is a price-drop badge ("$699", "$1K"), not another listing.
    let j = i + 1;
    if (j < lines.length && (price.test(lines[j]) || noise.test(lines[j]))) j++;
    for (; j < lines.length && j <= i + 11 && !price.test(lines[j]); j++) if (lines[j] && !noise.test(lines[j])) parts.push(lines[j]);
    if (parts.length >= 2) out.push(parts.join(', ').slice(0, 280));
    i = j - 1;
  }
  return out;
}

/** Thousands of miles in "92k miles" or "60,554 mi", not "6 mi away". */
function kMiles(t: string): number {
  const m = /(\d{1,3}),\d{3}\s*mi|(\d{1,3})(?:\.\d)?k\s*mi/i.exec(t);
  return m ? Number(m[1] ?? m[2]) : NaN;
}

/** The pages of the cars at the price a line gives. Several at one price are told apart by mileage when it is there. */
function pagesAt(block: string, links: string[] | undefined): string[] {
  const price = /\$\s?(\d{1,3}(?:,\d{3})+)/.exec(block)?.[1];
  if (!price || !links?.length) return [];
  const hits = links.filter((l) => l.split(' ')[0] === `$${price}`);
  const near = hits.filter((l) => Math.abs(kMiles(l.split(' -> ')[0]) - kMiles(block)) <= 1);
  return [...new Set((hits.length > 1 && near.length ? near : hits).map((l) => l.split(' -> ')[1]))];
}

/** Leaves out cards for another year or model: results for a 2022 Tacoma also show 2021 ones, some at the same price. */
export function linksFor(question: string, links: string[] | undefined): string[] {
  const car = carAsked(question);
  if (!car || !links) return links ?? [];
  const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
  return links.filter((l) => {
    const name = /\b(?:19|20)\d{2} [A-Z].*(?= -> )/.exec(l)?.[0];
    return !name || (name.startsWith(car.year) && plain(name).includes(plain(car.name)));
  });
}

/** A listing's own page: "" when none matches, or several do. */
export function listingLink(block: string, links: string[] | undefined): string {
  const pages = pagesAt(block, links);
  return pages.length === 1 ? pages[0] : '';
}

const PRODUCT_URL = /\/(dp|gp\/product|ip|p|pd|prd|product|products|itm|item|sku|buy|shop\/buy[\w-]*)\/|\/site\/[^?]+\/\d+\.p|\/(hotel|hotels|rooms|homedetails|apartments?|listing|details)\/|[?&](sku|skuId|itemId|productId)=/i;
// Words that make it another product: "AirPods Pro 3" is not "AirPods Max", and a case for it is not it.
const VARIANT = new Set('pro max mini plus ultra lite air se super ti xl xt case cases cover covers strap charger adapter replacement parts cushion cushions tips refurbished renewed used manual bundle'.split(' '));
const nameWords = (t: string) => (t.toLowerCase().replace(/[’']/g, '').match(/[a-z0-9]+/g) ?? []).filter((w) => !/^(the|an?|for|with|in|and|new|of|by|at|on|to)$/.test(w));

/** How well a link's own name fits a product's name, 0 to 1. Numbers and variant words must all agree. */
export function sameItem(name: string, label: string): number {
  const want = [...new Set(nameWords(name))];
  const has = new Set(nameWords(label));
  if (!want.length || (want.length === 1 && want[0].length < 4)) return 0;
  if (want.some((w) => (/\d/.test(w) || VARIANT.has(w)) && !has.has(w))) return 0;
  if ([...has].some((w) => VARIANT.has(w) && !want.includes(w))) return 0;
  const share = want.filter((w) => has.has(w)).length / want.length;
  return share >= 0.75 ? share : 0;
}

const SHOPS = ['amazon', 'walmart', 'bestbuy', 'target', 'newegg', 'ebay', 'costco', 'homedepot', 'lowes', 'wayfair', 'bhphotovideo'];
const shopsIn = (t: string) => SHOPS.filter(x => new RegExp('\\b' + x + '\\b', 'i').test(t.replace(/best buy/ig, 'bestbuy').replace(/home depot/ig,'homedepot').replace(/b&h photo video/ig,'bhphotovideo')));

function requestedStore(text:string) {
  return /\b(?:at|on|from)\s+(?:www\.)?([a-z0-9][a-z0-9-]{0,62}\.(?:com|net|org|shop|store|co|us))(?=[\s?!,]|\.$|$)/i.exec(text)?.[1].toLowerCase();
}

function candidate(x: Offer, line: string, topic = '') {
  const location = topic.replace(/,\s*([a-z ]+?)(?=\s+(?:for|right|under|with|on)\b|[.?!]|$)/ig, (m, region: string) =>
    STATE_ABBR[region.toLowerCase()] ? ', ' + STATE_ABBR[region.toLowerCase()] : m);
  if (!webAddress(x.url) || !placeMatches(location, x)) return false;
  const u = new URL(x.url);
  const domain=requestedStore(topic);
  if (domain && u.hostname!==domain && u.hostname!=='www.'+domain) return false;
  const shop = SHOPS.find(h => u.hostname === h+'.com' || u.hostname.endsWith('.'+h+'.com'));
  for (const sellers of [shopsIn(line), shopsIn(topic)]) {
    if (sellers.length && (!shop || !sellers.includes(shop))) return false;
  }
  return (!!detailKind(x.url) || PRODUCT_URL.test(u.pathname + u.search)) && !/\/(reviews?|search|category|compare)\//i.test(u.pathname);
}

// Session-only host signals. Never store queries, prices, or full URLs.
const siteHistory = new Map<string, { time: number; success: boolean }>();
function remember(url: string, success: boolean) {
  const host = new URL(url).hostname;
  siteHistory.delete(host);
  siteHistory.set(host, {time: Date.now(), success});
  if (siteHistory.size > 128) siteHistory.delete(siteHistory.keys().next().value!);
}
function priority(url: string) {
  const h = siteHistory.get(new URL(url).hostname);
  return !h || Date.now() - h.time > 600000 ? 0 : h.success ? 1 : -1;
}

export function verifiedOffer(topic: string, name: string, price: string | undefined, line: string, page: ResearchSource) {
  if (isBlockedPage(page) || !candidate({url: page.url, name: page.title}, line, topic) || /not found|access denied|page unavailable/i.test(page.title)) return '';
  const key = (u: string) => new URL(u).origin + new URL(u).pathname.replace(/\/$/, '');
  const offers = (page.offers ?? []).filter(x => webAddress(x.url) && key(x.url) === key(page.url) && sameItem(name, x.name));
  if (offers.length) {
    const valid = offers.filter(x => fitsOffer(topic, price, x) && candidate(x, line, topic));
    const urls = new Set(valid.map(x => x.url));
    if (urls.size !== 1 || offers.some(x => urls.has(x.url) && !valid.includes(x))) return '';
    return valid[0].url;
  }
  if (page.offers?.length || !sameItem(name, page.title) || /out of stock|sold out|no longer available/i.test(page.text.slice(0,1200))) return '';
  const prices = [...new Set((page.text.slice(0,1200).match(/\$\s?\d[\d,]*(?:\.\d{2})?/g) ?? []).map(dollars))];
  return fitsOffer(topic, price, {name: page.title, url: page.url, price: prices.length === 1 ? String(prices[0]) : undefined}) ? page.url : '';
}

/** The best link for a named product: the same name, then the shop its line names, the same price, a shop's own product page. */
export function itemLink(name: string, price: string | undefined, items: ItemLink[], line = ''): string {
  const scored = items.filter(x => candidate(x, line) && (!price || !x.price || dollars(price) === dollars(x.price)))
    .map(x => ({url: x.url, s: sameItem(name, x.name) * (price && dollars(price) === dollars(x.price) ? 2 : 1)}))
    .filter(x => x.s > 0).sort((a,b) => b.s - a.s);
  const url = scored[0]?.url ?? '';
  if (scored.some(x => x.s === scored[0].s && x.url !== url)) return '';
  // Amazon's address without the review site's referral tag.
  return url.replace(/^(https:\/\/www\.amazon\.com\/(?:[^/?]+\/)?dp\/\w{10}).*$/, '$1');
}

/** Turns the first mention of each named product into a link, leaving lines that already have one alone. */
export function linkNames(answer: string, found: Array<{ name: string; url: string }>): string {
  const lines = answer.split('\n');
  // Longest first: "AirPods Pro 3" before "AirPods".
  for (const { name, url } of [...found].sort((a, b) => b.name.length - a.name.length)) {
    const i = lines.findIndex((l) => !/^\s*(#|\*\*Note)/.test(l) && !/\]\(http/.test(l) && l.toLowerCase().includes(name.toLowerCase()));
    if (i < 0 || !url) continue;
    const at = lines[i].toLowerCase().indexOf(name.toLowerCase());
    lines[i] = `${lines[i].slice(0, at)}[${lines[i].slice(at, at + name.length)}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})${lines[i].slice(at + name.length)}`;
  }
  return lines.join('\n');
}

const SHOPPING = /\b(cheap(est)?|lowest|least expensive|affordable|budget|deals?|for sale|prices?|cost|buy|purchase|shop|order|under \$?\d|(under|around|below|about) \d+ (dollars|bucks)|best|good|great|top|recommend(ed|ations?)?|suggest|gifts?|hotels?|rent(als?)?|apartments?)\b/i;

/** Every product, hotel or other thing to buy or book that the answer names gets a link: from the pages read, else by searching its name. */
async function linkItems(topic: string, answer: string, used: ResearchSource[], hits: SearchHit[], o: ResearchOptions): Promise<string> {
  if (!SHOPPING.test(topic) || /\b(flights?|airfare|plane tickets?)\b/i.test(topic)) return answer;
  const fast = o.settings.roles?.action?.model && o.settings.roles.action.baseUrl;
  const extract = (role: 'action' | 'planner') => askRoleJson<{ items: Array<{ name: string; price?: string }> }>(
    role,
    o.settings,
    [
      { role: 'system', content: 'List the products, hotels, rentals or other things to buy or book that the answer offers the user. Copy each name exactly as the answer writes it, with brand and model, without price, colour lists or notes. Give its price if the answer has one. Leave out shops, websites, cities, flights, people, companies and recipes. Give an empty list when the answer offers nothing to buy or book.' },
      { role: 'user', content: `QUESTION: ${topic}\n\nANSWER:\n${answer.slice(0, 5000)}` },
    ],
    { type: 'object', properties: { items: { type: 'array', maxItems: 10, items: { type: 'object', properties: { name: { type: 'string', maxLength: 140 }, price: { type: 'string', maxLength: 20 } }, required: ['name'] } } }, required: ['items'] },
    { signal: o.signal, maxTokens: 600 }
  );
  const first = fast ? await extract('action').catch(() => null) : null;
  const named = Array.isArray(first?.items) && first.items.length ? first : await extract('planner').catch(() => ({items: []}));
  if (o.signal.aborted) throw new Error('Aborted');
  const names = (Array.isArray(named.items) ? named.items : []).filter((x) => typeof x?.name === 'string' && x.name.trim().length >= 4 && !/[[\]]/.test(x.name) && answer.toLowerCase().includes(x.name.trim().toLowerCase())).slice(0, 10);
  if (!names.length) {
    if (/\$\s?\d/.test(answer) && /\b(cheapest|lowest|buy|purchase|hotels?|rent|apartments?)\b/i.test(topic)) {
      return '**Individual listings could not be verified.**\n\n' + answer.replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1');
    }
    return answer;
  }
  answer = answer.replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1');
  // A product's own page, read or found by the search, counts under its title.
  const own = [...used, ...hits].filter((x) => PRODUCT_URL.test(x.url)).map((x) => ({ name: x.title, url: x.url }));
  const known = [...used.flatMap((u) => [...(u.offers ?? []), ...(u.items ?? [])]), ...own];
  if (names.length) o.progress('Finding the link for each item');
  const originals = answer.split('\n');
  const reads = new Map<string, Promise<ResearchSource | null>>();
  const found = await pool(names.map((x, k) => ({ ...x, k })), 3, async ({ name, price, k }) => {
    name = name.trim();
    const seen = names.slice(0, k).filter((x) => x.name.trim().toLowerCase() === name.toLowerCase()).length;
    const index = originals.map((l,i) => l.toLowerCase().includes(name.toLowerCase()) ? i : -1).filter(i => i >= 0)[seen];
    const line = originals[index] ?? '';
    if (!line || (line.match(/\$\s?\d/g)?.length ?? 0) > 1) return {name, url: '', index};
    price = line.match(/\$\s?\d[\d,]*(?:\.\d{1,2})?/)?.[0] ?? (typeof price === 'string' && Number.isFinite(dollars(price)) ? price : undefined);
    const tried = new Set<string>();
    const check = async (items: Offer[]) => {
      const choices = items.filter(x => candidate(x, line, topic) && sameItem(name, x.name) && (!price || !x.price || dollars(x.price) === dollars(price)))
        .sort((a,b) => sameItem(name,b.name) - sameItem(name,a.name) || priority(b.url) - priority(a.url));
      for (const x of choices) {
        if (tried.has(x.url)) continue;
        if (tried.size >= 3 || o.signal.aborted) break;
        tried.add(x.url);
        if (!reads.has(x.url)) {
          const knownPage = used.find(u => u.url === x.url);
          if (!knownPage && reads.size >= 12) break;
          reads.set(x.url, knownPage ? Promise.resolve(knownPage) : readPageIsolated(x.url, o.signal).catch(() => null));
        }
        const page = await reads.get(x.url);
        remember(x.url, !!page && !isBlockedPage(page));
        if (!page) continue;
        const url = verifiedOffer(topic, name, price, line, page);
        if (url) return url;
      }
      return '';
    };
    let url = await check(known);
    if (!url && tried.size < 3 && !o.signal.aborted) {
      const seller = shopsIn(line)[0];
      const query = [name, seller ? 'site:' + seller + '.com' : topic.slice(0,120)].join(' ');
      const more = await webSearch(query, o.signal).catch(() => [] as SearchHit[]);
      url = await check(more.map(h => ({name: h.title, url: h.url})));
    }
    return { name, url, index };
  });
  if (o.signal.aborted) throw new Error('Aborted');
  return originals.map((line, i) => {
    const matches = found.filter(x => x.index === i);
    const spans: Array<{start:number; end:number; text:string}> = [];
    for (const {name,url} of matches.sort((a,b) => b.name.length - a.name.length)) {
      const start = line.toLowerCase().indexOf(name.toLowerCase());
      const end = start + name.length;
      if (!url || start < 0 || spans.some(s => start < s.end && end > s.start)) continue;
      spans.push({start,end,text:linkNames(name,[{name,url}])});
    }
    for (const span of spans.sort((a,b) => b.start - a.start)) line = line.slice(0,span.start) + span.text + line.slice(span.end);
    if (matches.some(x => !x.url) || (!matches.length && /\$\d/.test(line) && /\b(cheapest|buy|rent|hotel|lowest)\b/i.test(topic))) {
      return '**Unverified option** ' + line.replace(/\bthe cheapest\b/ig, 'a possible option');
    }
    return line;
  }).join('\n');
}

// A results page is never an individual bookable fare.
interface FlightView { departure:string; oneWay:boolean; rows:string[] }
function airportPair(topic:string) {
  if (!/\bone[ -]way\b/i.test(topic) || /\b(?:round[ -]trip|return|via|multi[ -]city|non[ -]?stop|direct)\b/i.test(topic)) return null;
  const days=datesIn(topic);
  const route=/\bfrom\s+([a-z ]+?)\s+to\s+([a-z ]+?)\s+on\b/i.exec(topic);
  if (!route || days.length!==1) return null;
  const airports:Record<string,string>={boston:'BOS',miami:'MIA',atlanta:'ATL',denver:'DEN',seattle:'SEA',orlando:'MCO',
    'los angeles':'LAX','san francisco':'SFO','san diego':'SAN','las vegas':'LAS',charlotte:'CLT',raleigh:'RDU'};
  const code=(city:string)=>airports[city.toLowerCase()] || (/^[A-Z]{3}$/.test(city) ? city : '');
  const from=code(route[1]),to=code(route[2]);
  if (!from || !to || from===to) return null;
  return {from,to,days};
}

export function flightLookupUrl(topic:string,original:string) {
  const pair=airportPair(topic);
  const parts=/^(?:find (?:me )?)?(?:the )?(?:cheapest |lowest price )?one[ -]way flights? (from [a-z ]+ to [a-z ]+ on [a-z]+ \d{1,2},? \d{4})[?.!]?$/i.exec(topic.trim());
  if (!pair || !parts) return original;
  const query='One way flights '+parts[1].replace(',','');
  return 'https://www.google.com/travel/flights?q='+encodeURIComponent(query)+'&hl=en&curr=USD';
}

export function alternateFlightPages(topic:string) {
  const pair=airportPair(topic);
  if (!pair) return [];
  const {from,to,days}=pair;
  const [year,month,day]=days[0].split('-');
  const leg='from:'+from+',to:'+to+',departure:'+month+'/'+day+'/'+year+'TANYT';
  return [
    {title:'KAYAK',url:'https://www.kayak.com/flights/'+from+'-'+to+'/'+days[0]+'?sort=price_a'},
    {title:'Expedia',url:'https://www.expedia.com/Flights-Search?trip=oneway&leg1='+encodeURIComponent(leg)+'&passengers=adults:1&options=cabinclass:economy&mode=search'}
  ];
}

export function datedFlightSearch(topic:string) {
  const pair=airportPair(topic);
  if (!pair) return '';
  const {from,to,days}=pair;
  return ' [Search '+from+' to '+to+' on '+days[0]+' with KAYAK](https://www.kayak.com/flights/'+from+'-'+to+'/'+days[0]+'?sort=price_a)';
}

// Only compare single-fare rows for the selected one-way date and exact airport pair.
export function datedFare(topic:string,view?:FlightView) {
  const pair=airportPair(topic);
  if (!pair || !view?.oneWay || datesIn(view.departure)[0]!==pair.days[0] ||
      /\b(?:before|after|morning|evening|checked|bags?|business|first class|premium|passengers|adults|under|budget|only|airlines?|basic|refundable)\b/i.test(topic)) return;
  const fares:number[]=[];
  for (const row of view.rows) {
    if (/\b(?:round[ -]?trip|return flight|per month|sold out|unavailable|nearby airport|alternative date|separate tickets)\b/i.test(row)) continue;
    const route=new RegExp('\\b'+pair.from+'\\s*(?:to|[-–—→])\\s*'+pair.to+'\\b');
    const codes=row.match(/\b[A-Z]{3}\b/g)?.filter(code=>!['USD','EST','EDT','PST','PDT','CST','CDT'].includes(code)) || [];
    const pairOnly=codes.length>=2 && codes.length%2===0 && codes.every((code,i)=>code===(i%2 ? pair.to : pair.from));
    if (codes.some(c=>c!==pair.from && c!==pair.to) || (!route.test(row) && !pairOnly) || !/\b(?:nonstop|non-stop|\d+ stops?)\b/i.test(row) || !/\d{1,2}:\d{2}/.test(row)) continue;
    if (/\b(?:CAD|AUD|NZD|MXN|per month|installments?|roundtrip|per night)\b|(?:CA|AU|C)\$/i.test(row)) continue;
    const amounts=new Set([...row.matchAll(/\$[\d,]+(?:\.\d{2})?/g)].map(m=>dollars(m[0])));
    if (amounts.size===1 && [...amounts][0]>0) fares.push([...amounts][0]);
  }
  if (fares.length) return {from:pair.from,to:pair.to,date:pair.days[0],price:Math.min(...fares)};
}

export function flightResults(topic: string, answer: string, url: string) {
  const nonstop = /\bnon[ -]?stop\b/i.test(topic);
  const miami = /\bto (?:miami|MIA)\b/i.test(topic);
  return answer.split('\n').map(line => {
    if (!/\$\s?\d/.test(line)) return line;
    if ((nonstop && /\b(?:via|[1-9] stops?|layover)\b/i.test(line)) || (miami && /\bFLL\b/.test(line))) {
      return '**Alternative outside your request** ' + line.replace(/\bthe cheapest\b/ig,'an alternative');
    }
    return !url || line.includes('](http') ? line : line + ' [Check route and dates](' + url.replace(/\(/g,'%28').replace(/\)/g,'%29') + ')';
  }).join('\n');
}

/** Takes the price out of a fact that estimates what a car is worth: nobody can buy that one. */
export function withoutGuidePrice(source: string, fact: string): string {
  const guide = /\b(price guide|values?|valuation|msrp|reviews?|price trends?|depreciation)\b/i.test(source) || /\b(start(s|ing)? (at|from)|average|avg|msrp|worth|estimated?|fair (purchase|market)|typical(ly)?|ranges?|resale|trade-in|originally)\b/i.test(fact);
  return guide ? fact.replace(/\$\s?\d[\d,.]*\s*k?\b/gi, '(a guide price, not a car for sale)') : fact;
}

/**
 * Adds each listing's own page to the answer line that gives its price, unless the line already links to a
 * listing. When that page is not known, the line links to the results page it cites, if one is given.
 */
export function linkListings(answer: string, links: string[], cited: string[] = []): string {
  const urls = links.map((l) => l.split(' -> ')[1]);
  const fallback = (line: string) => {
    const page = cited[Number(/\[(\d+)\](?!\()/.exec(line)?.[1]) - 1];
    return page && /\$\s?\d/.test(line) && !/\]\(http/.test(line) ? `${line} [See it on this page](${page})` : line;
  };
  return answer
    .split('\n')
    .map((line) => {
      const pages = urls.some((u) => line.includes(u)) ? [] : pagesAt(line, links);
      if (pages.length === 1) return `${line} [View this listing](${pages[0]})`;
      return pages.length && pages.length <= 3 ? `${line} Listings at this price: ${pages.map((u, i) => `[${i + 1}](${u})`).join(', ')}` : fallback(line);
    })
    .join('\n');
}

/** The names in a list the question compares: "these 4 companies: Stripe, Figma, Canva and Notion". At most 6. */
export function namedItems(question: string): string[] {
  const first = question.split(/[.?!](?:\s|$)/)[0];
  const m = /(?::|\b(?:compare|between|research|about|on|of|for))\s+((?:[A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,2})(?:\s*,\s*(?:and\s+)?[A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,2})*\s*,?\s+(?:and|vs\.?|versus)\s+[A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,2})/.exec(first);
  if (!m) return [];
  const names = m[1].split(/\s*,\s*(?:and\s+)?|\s+(?:and|vs\.?|versus)\s+/).map((n) => n.trim()).filter(Boolean);
  return names.length >= 2 && names.length <= 6 ? names : [];
}

/** What the question wants to know about each item, as search words: "founded headquarters CEO valuation". */
function attributesAsked(question: string): string {
  const after = /\b(?:give|list|include|with|show|find|for each(?: one)?)\b([^.?!]*)/i.exec(question.split(/[.?!]/).slice(1).join('. ') || question)?.[1] ?? '';
  return keywords(after).filter((w) => !/^(year|each|give|their|them|latest)$/.test(w)).slice(0, 5).join(' ');
}

/** The links on a page that point at one posting or listing (job ids, /jobs/…, /viewjob), as "text -> address". */
export function postingLinks(links: string, max = 8): string[] {
  return links
    .split('\n')
    .filter((l) => / -> https?:\/\//.test(l) && /\/(jobs?|job-listing|viewjob|postings?|listings?|positions?|careers?\/[^/]+\/.+)\b|[?&](jk|jobid|jobId|gh_jid|id)=|\/\d{6,}/i.test(l.split(' -> ')[1]) && !/\b(sign in|log in|post a job|browse|all jobs|search|salaries|companies|skip to)\b/i.test(l.split(' -> ')[0]))
    .slice(0, max);
}

const SEARCH_PAGE = /[?&](q|keywords?|query|sc\.keyword)=|\/search\b|\/jobs-in-|SRCH_|\/jobs\/?(\?|$)|\/q-[\w-]+-jobs/i;
const JUNIOR = /\b(junior|jr\.?|entry[- ]level|associate|new grad|graduate|intern|trainee|apprentice)\b|\b(engineer|developer|analyst|associate) (i|1)\b|\b(engineer|developer) i -/i;
const GENERIC = new Set(['remote', 'junior', 'jobs', 'job', 'developer', 'developers', 'engineer', 'posted', 'last', 'week', 'links', 'link', 'apply', 'give', 'find', 'roles', 'role', 'positions', 'position', 'entry', 'level', 'senior', 'days', 'month']);

/** How well a posting's title fits the request: the skill counts most ("React"), then the level, then remote. */
export function postingScore(question: string, title: string): number {
  const skills = keywords(question).filter((w) => !GENERIC.has(w) && !/^\d+$/.test(w));
  const t = keywords(title);
  const skill = skills.filter((w) => t.includes(w) || title.toLowerCase().includes(w)).length;
  if (skills.length && !skill) return 0;
  const wantsJunior = JUNIOR.test(question);
  return skill * 3 + (wantsJunior && JUNIOR.test(title) ? 2 : 0) - (wantsJunior && /\b(senior|sr\.?|lead|principal|staff|mid)\b/i.test(title) ? 3 : 0) + (/remote/i.test(question) && /remote/i.test(title) ? 1 : 0) + (/\b(developer|engineer)\b/i.test(title) ? 1 : 0);
}

export interface PostingCheck {
  title: string;
  url: string;
  date: string;
  fresh: 'yes' | 'no' | 'unknown';
  level: 'yes' | 'no' | 'unknown';
  place: 'yes' | 'no' | 'unknown';
  fits: boolean;
  /** Right date and place, level not stated: worth a look. */
  maybe: boolean;
}

/**
 * Checks each opened posting against the request in code: posted within the window, level and place. Small
 * models misjudge "1 day ago" against "the last week", so they are not asked to.
 */
export function checkPostings(question: string, pages: ResearchSource[], now = new Date()): PostingCheck[] {
  const days = /\b(today|last 24 hours)\b/i.test(question) ? 1 : /\b(last|past) (\d{1,2}) days\b/i.exec(question) ? Number(/\b(last|past) (\d{1,2}) days\b/i.exec(question)![2]) : /\b(this|last|past) week|7 days\b/i.test(question) ? 7 : /\b(this|last|past) month|30 days\b/i.test(question) ? 30 : 0;
  const junior = JUNIOR.test(question);
  const remote = /\bremote\b/i.test(question);
  const city = /\b(?:in|near|around)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\b/.exec(question)?.[1];
  const tri = (v: boolean | null): 'yes' | 'no' | 'unknown' => (v === null ? 'unknown' : v ? 'yes' : 'no');
  return pages.map((p) => {
    const t = datedAgo(p.text, now);
    const date = p.job?.datePosted || /\((\d{4}-\d{2}-\d{2})\)/.exec(t)?.[1] || /\b(?:posted|date posted|opened|published)[:\s]+(\d{4}-\d{2}-\d{2})/i.exec(t)?.[1] || '';
    const age = date ? (now.getTime() - new Date(`${date}T12:00:00Z`).getTime()) / 86400e3 : NaN;
    const fresh = !days ? 'yes' : tri(Number.isNaN(age) ? null : age <= days + 0.5);
    const title = (p.job?.title || p.title.replace(/ \(posting\)$/, '')).slice(0, 120);
    // "3+ years of experience", "0–3 years", "Experience: 5+": the lowest number asked for counts.
    const body = t.slice(0, 6000);
    const years = /\b(\d{1,2})\s*\+?\s*(?:[-–—to]+\s*\d{1,2}\s*)?(?:years?|yrs?)\b[^.\n]{0,40}\bexperience/i.exec(body) ?? /\bexperience\s*(?:required)?\s*[:\-–]\s*(\d{1,2})\s*\+?/i.exec(body) ?? /\bexperience\b[^.\n]{0,30}?\b(\d{1,2})\s*\+?\s*(?:[-–—to]+\s*\d{1,2}\s*)?(?:years?|yrs?)\b/i.exec(body);
    const level = !junior ? 'yes' : /\b(senior|sr\.?|lead|principal|staff|mid)\b/i.test(title) || (years && Number(years[1]) >= 3) ? 'no' : JUNIOR.test(title) || /\b(entry[- ]level|new grads?|new graduates?|recent grad(uate)?s?|no experience|early[- ]career|0\s*[-–—to]+\s*[1-3] years|1\s*[-–—to]+\s*[2-3] years)\b/i.test(body) || (years && Number(years[1]) <= 2) ? 'yes' : 'unknown';
    const head = `${title}\n${p.job?.place ?? ''}\n${t.slice(0, 2500)}`;
    const place = remote ? tri(p.job?.remote || /\bremote\b/i.test(head) ? true : null) : city ? tri(head.includes(city) ? true : null) : 'yes';
    return { title: `${title}${p.job?.company ? ` at ${p.job.company}` : ''}`, url: p.url, date, fresh, level, place, fits: fresh === 'yes' && level === 'yes' && place === 'yes' && postingScore(question, title) > 0, maybe: fresh === 'yes' && level === 'unknown' && place !== 'no' && postingScore(question, title) > 0 };
  });
}

/** "15 hours ago" in page text gains its date, so "posted in the last week" is checked against real dates. */
export function datedAgo(text: string, now = new Date()): string {
  const unit: Record<string, number> = { minute: 60e3, hour: 3600e3, day: 86400e3, week: 7 * 86400e3, month: 30 * 86400e3 };
  return text.replace(/\b(\d{1,3}|an?|one)\+?\s*(minute|hour|day|week|month)s?\s+ago\b/gi, (m, n: string, u: string) => {
    const k = /^(an?|one)$/i.test(n) ? 1 : Number(n);
    return `${m} (${new Date(now.getTime() - k * unit[u.toLowerCase()]).toISOString().slice(0, 10)})`;
  }).replace(/\b(just posted|today)\b/gi, (m) => `${m} (${now.toISOString().slice(0, 10)})`);
}

/** A bot wall or access-denied page instead of the site's content. */
export function isBlockedPage(page: { title: string; text: string }): boolean {
  return (
    /^(?:log ?in|sign ?in|error: the request could not be satisfied|internal server error|bad gateway|service unavailable)\b/i.test(page.title.trim()) ||
    /\bpage unavailable$/i.test(page.title.trim()) ||
    /^(?:\d{3}\s*-\s*)?(just a moment|attention required|access denied|are you a robot|robot or human|pardon our interruption|security check)\b/i.test(page.title.trim()) ||
    (page.text.length < 1500 && (HUMAN_CHECK.test(page.text) || /\b(access (to this page has been )?denied|enable javascript and cookies to continue)\b/i.test(page.text)))
  );
}

/** Drops citations to sources that do not exist. */
export function cleanCitations(md: string, count: number): string {
  return md.replace(/\s?\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\](?!\()/g, (_m, nums: string) => {
    const ok = [...new Set(nums.split(',').map((n) => parseInt(n, 10)))].filter((n) => n >= 1 && n <= count);
    return ok.length ? ' ' + ok.map((n) => `[${n}]`).join('') : '';
  });
}

const COMMON = new Set('what which who whom when where why how the and for with that this from are was were is has have had does did can could would should about into over than then them they their there most best least between latest current'.split(' '));

export function keywords(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !COMMON.has(w)))];
}

/** A page that shares almost no words with the question is a bad search hit, whatever the model says. */
export function onTopic(question: string, page: { title: string; text: string }): boolean {
  const words = keywords(question);
  if (!words.length) return true;
  const hay = `${page.title} ${page.text}`.toLowerCase();
  const hits = words.filter((w) => hay.includes(w.length > 5 ? w.slice(0, w.length - 2) : w)).length;
  return hits >= Math.min(2, Math.ceil(words.length / 3));
}

/** Small models forget to cite. Adds [n] to sentences whose wording clearly comes from one source's notes. */
export function ensureCitations(md: string, notes: string[]): string {
  const bags = notes.map((n) => new Set(keywords(n)));
  return md
    .split('\n')
    .map((line) => {
      if (/^\s*(#|```|\|?[\s:|-]+$)/.test(line) || /\[\d+\]/.test(line)) return line;
      const words = keywords(line);
      if (words.length < 4) return line;
      const scored = bags.map((b, i) => ({ n: i + 1, s: words.filter((w) => b.has(w)).length / words.length })).sort((x, y) => y.s - x.s);
      const top = scored.filter((x) => x.s >= 0.5 && x.s >= scored[0].s - 0.1).slice(0, 2).sort((x, y) => x.n - y.n);
      if (!top.length) return line;
      const mark = top.map((t) => `[${t.n}]`).join('');
      return /\|\s*$/.test(line) ? line.replace(/\s*\|\s*$/, ` ${mark} |`) : `${line.trimEnd()} ${mark}`;
    })
    .join('\n');
}

export function stripQuestion(goal: string): string {
  return goal
    .replace(/^(?:can you |could you |please )*(?:do (?:some )?(?:deep )?research (?:on|about|into)|deep search(?: for)?|research|search (?:the web )?(?:for|about)|look up|find out(?: about)?|tell me about)\s+/i, '')
    .replace(/\s+(?:and|then)\s+(?:save|write|create|make|generate|export|put)\b[\s\S]*$/i, '')
    .trim();
}

const COMPANY = /\b(founded|founders?|headquarter(?:s|ed)?|ceo|valuations?|market (?:cap|value)|employees)\b/i;

/** The stock symbol in a Wikipedia company box: "Traded asNYSE: FIGIndustry" gives "FIG". */
export function tickerOf(text: string): string | null {
  return /Traded as[\s\S]{0,40}?(?:NYSE|Nasdaq)\s*:?\s*([A-Z]{1,5})(?=[A-Z][a-z]|[^A-Za-z]|$)/.exec(text.slice(0, 8000))?.[1] ?? null;
}

/**
 * A company's own pages: its Wikipedia article (founding year, headquarters, CEO) and, when its worth is
 * asked, today's market value or the latest dated private valuation. Search results alone often miss one.
 */
async function companyPages(name: string, wantsValue: boolean, signal: AbortSignal): Promise<ResearchSource[]> {
  const read = (url: string) => readPageIsolated(url, signal).then((p) => (p && !isBlockedPage(p) ? p : null)).catch(() => null);
  const wiki = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
  // "Notion (productivity software)" and "Stripe, LLC" are the company; "Notion Press" is another one.
  const same = (t: string) => t.toLowerCase().startsWith(name.toLowerCase()) && /^(?:$|\s*\(|,|\.| (?:Inc|LLC|Labs|Corp|Corporation|Company|Technologies|Group)\b)/i.test(t.slice(name.length).replace(/ - Wikipedia$/, ''));
  const search = () => searchJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=${encodeURIComponent(`${name} company`)}`,
    (j) => j.query.search.map((x: { title: string }) => ({ title: x.title, url: wiki(x.title) })),
    signal
  ).then((hits) => hits.filter((h) => same(h.title)).map((h) => h.url)).catch(() => [] as string[]);
  const out: ResearchSource[] = [];
  let ticker: string | null = null;
  // The usual article names first: Wikipedia's search refuses callers that ask often.
  const urls = [name, `${name} (company)`, `${name}, Inc.`, `${name} (software)`].map(wiki);
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    if (signal.aborted) return out;
    const page = await read(url);
    // "Stripe" alone is a list of meanings: only an article with a company's facts counts.
    if (!page || !same(page.title) || /\brefers? to:?/i.test(page.text.slice(0, 1500)) || !/\b(founded|Inc\.|LLC)/i.test(page.text) || !/headquarter|key people|\bCEO\b/i.test(page.text)) {
      if (i === 3) urls.push(...(await search()).filter((u) => !urls.includes(u)));
      continue;
    }
    ticker = tickerOf(page.text);
    out.push({ ...page, about: `Wikipedia's article on the company ${name}.` });
    break;
  }
  if (!wantsValue) return out;
  const value = await read(ticker ? `https://stockanalysis.com/stocks/${ticker.toLowerCase()}/market-cap/` : `https://stockanalysis.com/private/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/valuation/`);
  if (value && value.title.toLowerCase().includes(name.toLowerCase()) && /\$\s?\d/.test(value.text)) {
    const now = ticker ? /(?:market cap|net worth) of (\$[\d.,]+ [a-z]+illion) as of ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(value.text) : null;
    out.push({ ...value, worth: now ? { name, fact: `${name}'s latest valuation: ${now[1]} (its market value on ${now[2]}; its shares trade publicly)` } : undefined, about: ticker ? `${name} trades publicly: the market cap here is its valuation today.` : `Dated valuations of ${name}, a private company. "Last Confirmed" is the latest confirmed one.` });
  }
  return out;
}

// Search for detail pages before asking the model to summarize comparison sites.
export function listingPlan(q: string) {
  const intent=listingIntent(q);
  if (!intent.shopping || intent.action || intent.multiple) return null;
  q=intent.core;
  if (/\b(near|within|ship|shipping|delivered|only|except|excluding|over|around|used|refurbished|case|accessories|tips|replacement)\b/i.test(q)) return null;
  const car = carAsked(q);
  if (car && !/\b(in|near|ship|deliver|within|over|miles)\b/i.test(q))
    return {kind:'car', query:[car.year,car.label,car.name,'for sale'].join(' '), sites:['kbb.com/cars-for-sale/vehicle','autotrader.com/cars-for-sale/vehicle','carvana.com/vehicle','carmax.com/car']};
  const place = /\b(?:in|near)\s+([a-z ]+),\s*([a-z ]+?)(?:\s+right now|[.?!]|$)/i.exec(q);
  const bedrooms = /\b(\d+)[ -]bedroom/i.exec(q);
  if (place && bedrooms && /\brent\b/i.test(q))
    return {kind:'rent',query:place[1]+' '+(STATE_ABBR[place[2].toLowerCase()] || place[2])+' '+bedrooms[1]+' bedroom apartment for rent',sites:['apartments.com','zillow.com/homedetails','realtor.com/rentals/details']};
  const generation=/\bairpods pro\s+(\d+)\b/i.exec(q)?.[1];
  if (/\b(?:airpods pro|running shoes)\b/i.test(q) && /\b(black|white|blue|red|kids|women|nike|adidas|asics|brooks|hoka|saucony)\b/i.test(q)) return null;
  if (/\bairpods pro\b/i.test(q)) return {kind:'product',query:'Apple AirPods Pro'+(generation ? ' '+generation : '')+' new in stock',sites:['abt.com','bestbuy.com/product','walmart.com/ip','apple.com/shop/buy-airpods','target.com/p']};
  if (/\brunning shoes\b/i.test(q) && /\bsize\s+\d/i.test(q)) return {kind:'product',query:[/\bmen'?s\b/i.test(q)?'mens':'','running shoes',/size\s+\d+(?:\.\d+)?/i.exec(q)?.[0]].join(' ').trim(),sites:['zappos.com/p','nike.com/t','runningwarehouse.com','brooksrunning.com']};
  const domain=requestedStore(q);
  const sellers=domain ? [domain] : shopsIn(q);
  const terms=productTerms(domain ? q.toLowerCase().replace('www.'+domain,'').replace(domain,'') : q).filter(w=>!sellers.includes(w));
  if (sellers.length===1 && terms.length>=2 && terms.length<=9 && !/\b(car|hotel|flight|rent|airpods|running shoes)\b/i.test(q))
    return {kind:'product',query:terms.join(' '),sites:[domain || sellers[0]+'.com'],terms};
  return null;
}

export function listingSeeds(topic:string):SearchHit[] {
  const plan=listingPlan(topic);
  if (!plan) return [];
  if (plan.kind==='car') {
    const car=carAsked(topic);
    if (!car) return [];
    const brand=car.make.replace(/_/g,'-'),model=car.name.toLowerCase().replace(/[\s-]+/g,'');
    return [
      {title:plan.query,url:'https://www.kbb.com/cars-for-sale/all/'+car.year+'/'+brand+'/'+model},
      {title:plan.query,url:'https://www.autotrader.com/cars-for-sale/'+car.year+'/'+brand+'/'+model},
      {title:plan.query,url:'https://www.carmax.com/cars/'+brand+'/'+model+'/'+car.year},
      ...backupListings(topic).filter(h=>!h.url.startsWith('https://www.autotrader.com/'))
    ];
  }
  if (plan.kind==='rent') {
    const match=/^([a-z ]+) ([a-z]{2}) (\d+) bedroom apartment for rent$/i.exec(plan.query);
    if (!match) return [];
    const slug=(match[1].trim().replace(/\s+/g,'-')+'-'+match[2]).toLowerCase();
    const area=match[1].trim().toLowerCase().replace(/\s+/g,'-');
    return [{title:plan.query,url:'https://www.apartments.com/'+slug+'/'+match[3]+'-bedrooms/'},
      {title:plan.query,url:'https://www.craigslist.org/search/area/'+area+'?cat=apa&min_bedrooms='+match[3]+'&max_bedrooms='+match[3]+'&sort=priceasc'}];
  }
  if (plan.kind!=='product') return [];
  const term=encodeURIComponent(plan.query.replace(/^cheapest\s+/i,'').replace(/ new in stock$/i,''));
  if (plan.terms) {
    const paths:Record<string,string>={'target.com':'s?searchTerm=','walmart.com':'search?q=','bestbuy.com':'site/searchpage.jsp?st=','amazon.com':'s?k=','staples.com':'search?query='};
    const host=plan.sites[0];
    return paths[host] ? [{title:plan.query,url:'https://www.'+host+'/'+paths[host]+term}] : [];
  }
  return /airpods/i.test(topic) ? [
    {title:plan.query,url:'https://www.abt.com/resources/pages/search.php?keywords='+term},
    {title:plan.query,url:'https://www.bestbuy.com/site/searchpage.jsp?st='+term},
    {title:plan.query,url:'https://www.target.com/s?searchTerm='+term},
  ] : [
    ...(/\bmen['’]?s\b/i.test(topic) ? [{title:plan.query,url:'https://www.reebok.com/collections/mens-running-shoes'}] : []),
    {title:plan.query,url:'https://www.nike.com/w?q='+term}
  ];
}

export function checkedVehicle(topic:string, p:ResearchSource): Offer[] {
  const car = carAsked(topic);
  if (!car || detailKind(p.url)!=='car' || /sold|no longer available|removed|not found/i.test(p.title+' '+p.text.slice(0,600))) return [];
  const norm = (s:string) => s.toLowerCase().replace(/[^a-z0-9]/g,'');
  const matches = (s:string) => norm(s).includes(norm(car.year+car.label+car.name));
  if (!matches(p.title)) return [];
  // Small amounts on vehicles often represent delivery or a down payment.
  // Keep these as leads for manual review, even if a site marks them up as prices.
  const minimum=5000;
  const own=(p.offers||[]).filter(x=>matches(x.name) && x.currency==='USD' && dollars(x.price)>minimum &&
    x.url.split('?')[0]===p.url.split('?')[0] && (!x.availability || x.availability==='InStock'));
  if (p.offers?.some(x=>x.price || x.availability || x.currency)) return new Set(own.map(x=>x.price)).size===1 ? own.slice(0,1) : [];
  const head=p.text.slice(0,1500);
  if (!matches(head)) return [];
  const prices = [...new Set([...head.matchAll(/\$\s*(?:\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d{2})?(?!\d|[,.]\d)/g)]
    .map(m=>dollars(m[0])))];
  if (prices.length!==1 || !(prices[0]>minimum) ||
      /(?:shipping|delivery fee|transport fee|down payment|cash down|msrp|estimated value|trade.in|savings|discount|rebate|deposit)|\$\s*[\d,.]+\s*(?:\/\s*mo|per month|monthly|down|off\b)/i.test(head)) return [];
  return [{name:p.title,url:p.url,price:String(prices[0]),currency:'USD'}];
}

// The apartment schema supplies the address. Require the monthly heading on the same page.
function classifiedsRent(p:ResearchSource):Offer[] {
  const heading=/\$\s*([\d,]+(?:\.\d{2})?)\s*\/\s*(\d+)\s*br\b/i.exec(p.text.slice(0,1800));
  if (!heading || !/rent period\s*:\s*monthly\b/i.test(p.text) ||
      /(?:posting has been (?:deleted|removed|flagged)|already rented|no longer available|room for rent|per (?:person|bedroom)|waitlist)/i.test(p.text)) return [];
  const units=(p.offers||[]).filter(x=>x.url===p.url && x.city && x.state && x.beds===heading[2] && p.title.includes(x.name));
  if (units.length!==1) return [];
  const price=heading[1];
  for (const m of p.text.matchAll(/(?:base|monthly) rent\s*:?\s*\$([\d,.]+)/gi))
    if (dollars(m[1])!==dollars(price)) return [];
  const total=/estimated total monthly (?:leasing price|cost)\s*:?\s*\$([\d,]+(?:\.\d{2})?)/i.exec(p.text)?.[1];
  return [{...units[0],price,currency:'USD',rental:true,estimatedMonthly:total}];
}

// A posted price can still be useful when the requested variant's stock is unknown.
export function postedPrice(topic:string,p:ResearchSource):string {
  if (!detailLead(topic,p) || detailKind(p.url)!=='product') return '';
  const terms=listingPlan(topic)?.terms;
  const generation=/airpods pro\s+(\d+)/i.exec(topic)?.[1];
  if (generation && generation!==/airpods pro\s+(\d+)/i.exec(p.title)?.[1]) return '';
  const page=new URL(p.url);
  const matches=(p.offers||[]).filter(x=>{
    if (!webAddress(x.url)) return false;
    const u=new URL(x.url);
    const color=page.hostname==='www.nike.com' && u.pathname.startsWith(page.pathname+'/') &&
      /^[A-Z0-9]+-\d{3}$/i.test(u.pathname.slice(page.pathname.length+1));
    if (u.origin!==page.origin || (u.pathname!==page.pathname && !color)) return false;
    if (terms) return u.search===page.search && productMatches(terms,x.name) && withinBudget(topic,dollars(x.price)) &&
      !/used|refurbished|renewed/i.test(x.name+' '+x.condition);
    return /airpods/i.test(topic) ? /\bAirPods Pro\b/i.test(x.name) && /airpods pro\s+(\d+)/i.exec(x.name)?.[1]===/airpods pro\s+(\d+)/i.exec(p.title)?.[1] && !airpodsAccessory(x.name) && !/case only|cover|replacement|ear tips|refurbished|used|bundle/i.test(x.name)
      : /\bmen['’]?s\b/i.test(x.name) && /\brunning shoes?\b/i.test(x.name);
  });
  if (!matches.length || matches.some(x=>x.currency!=='USD' || !(dollars(x.price)>0) ||
    (x.availability && !/^(InStock|LimitedAvailability|OnlineOnly)$/i.test(x.availability)))) return '';
  const prices=new Set(matches.map(x=>dollars(x.price)));
  if (prices.size===1 && matches.every(x=>x.shipping)) return ' • $'+[...prices][0].toFixed(2)+' available for shipping';
  return prices.size===1 ? ' • listed at $'+[...prices][0].toLocaleString('en-US') : '';
}

export function rentalFromPage(p:ResearchSource):Offer[] {
  if (detailKind(p.url)!=='rent') return [];
  if (/(^|\.)craigslist\.org$/.test(new URL(p.url).hostname)) return classifiedsRent(p);
  const text = p.text.slice(0,1800);
  if (/no longer available|off market|not available|for sale|waitlist|unavailable/i.test(text)) return [];
  const where = /(?:,\s*|^|\n)([A-Za-z ]+),\s*([A-Z]{2})\s+\d{5}\b/.exec(text);
  const beds = new Set([...text.matchAll(/\b(\d+)\s*(?:bedrooms?|beds?|br|bd)\b/gi)].map(m=>m[1]));
  const rents = new Set([...text.matchAll(/\$([\d,]+)\s*(?:\/\s*(?:mo|month)|per month|monthly)\b/gi)].map(m=>m[1]));
  if (!where || beds.size!==1 || rents.size!==1 || /\$[\d,]+\s*[-–+]|[0-9]\s*[-–]\s*\d+\s*bed/i.test(text)) return [];
  const street = /\b\d{1,6} [a-z0-9 .'-]+ (?:st|street|ave|avenue|dr|drive|rd|road|ln|lane|way|blvd|court|ct)\b/i.exec(text);
  if (!street || !p.title.includes(street[0].split(' ')[0])) return [];
  return [{url:p.url,name:street[0],city:where[1].trim(),state:where[2],beds:[...beds][0],price:[...rents][0],currency:'USD',rental:true}];
}

export function detailLead(topic:string,p:ResearchSource):boolean {
  const plan=listingPlan(topic);
  if (!plan || detailKind(p.url)!==plan.kind || isBlockedPage(p) ||
      /\b(sold|expired|unavailable|off market|not found|no longer available|out of stock)\b/i.test(p.title+' '+p.text.slice(0,350))) return false;
  const car=carAsked(topic);
  if (car) return p.title.toLowerCase().replace(/[^a-z0-9]/g,'').includes((car.year+car.label+car.name).toLowerCase().replace(/[^a-z0-9]/g,''));
  if (plan.kind==='rent') {
    const city=/\bin\s+([a-z ]+),\s*([a-z ]+?)(?:\s+right now|[.?!]|$)/i.exec(topic);
    const beds=/\b(\d+)[ -]bedroom/i.exec(topic)?.[1];
    if (!city || !beds) return false;
    const state=STATE_ABBR[city[2].toLowerCase()] || city[2];
    const head=p.title+' '+p.text.slice(0,900);
    return new RegExp('\\b'+city[1]+',?\\s+'+state+'\\b','i').test(head) &&
      new RegExp('\\b'+beds+'[ -]*(?:beds?|bedrooms?|br|bd)\\b','i').test(head);
  }
  if (plan.terms) return productMatches(plan.terms,p.title) && candidate({url:p.url,name:p.title},'',topic);
  if (/airpods/i.test(topic)) return /\bairpods pro\b/i.test(p.title) &&
    !airpodsAccessory(p.title) && !/bundle|accessory|case for|replacement|refurbished|renewed|ear tips|covers?|used|case only/i.test(p.title);
  return /\bmen['’]?s\b/i.test(p.title) && /\brunning\b/i.test(p.title) && /\bshoes?\b/i.test(p.title);
}

export function listingBatch(urls:string[]) {
  const hosts = new Map<string,string[]>();
  for (const u of urls) {
    const host=new URL(u).hostname.replace(/^www\./,'');
    if (!hosts.has(host)) hosts.set(host,[]);
    hosts.get(host)!.push(u);
  }
  const batch:string[]=[];
  for (let i=0;i<5;i++) for (const group of hosts.values()) {
    if (group[i]) batch.push(group[i]);
    if (batch.length===5) return batch;
  }
  return batch;
}

async function discoverOffers(topic:string, pages:ResearchSource[], hits:SearchHit[], o:ResearchOptions, leads:Map<string,ResearchSource>) {
  const plan = listingPlan(topic);
  if (!plan || o.signal.aborted) return [];
  const urls = new Set<string>();
  const observed=new Set([...pages.flatMap(p=>p.detailUrls || []),...hits.map(h=>h.url)].map(storeKey));
  const paths=new Set<string>();
  const hints=new Map<string,number>();
  const unlabeled = new Set<string>();
  const add = (u:string, label:string) => {
    if (detailKind(u)!==plan.kind || !webAddress(u) || pages.some(p=>p.url===u)) return;
    if (o.storeTab && (!observed.has(storeKey(u)) || new URL(u).origin!==new URL(listingSeeds(topic)[0].url).origin)) return;
    if (plan.kind==='car' && /^(?:www\.)?carmax\.com$/.test(new URL(u).hostname)) {
      urls.add(u.split('?')[0]);
      return;
    }
    if (plan.kind==='rent' && /(^|\.)craigslist\.org$/.test(new URL(u).hostname)) {
      const city=plan.query.split(/ [A-Z]{2} \d/)[0].toLowerCase().replace(/\s+/g,'-');
      if (!new URL(u).pathname.startsWith('/view/d/'+city+'-')) return;
    }
    if (new URL(u).hostname==='www.abt.com' && /airpods/i.test(topic) && /airpods-pro-\d+-/i.test(u) && !/case-|accessor|replacement/i.test(u)) {
      urls.add(u);
      return;
    }
    if (new URL(u).hostname==='www.reebok.com' && /running shoes/i.test(topic)) {
      if (!/mens-.*running-shoes/i.test(u) || /womens-|kids-/i.test(u)) return;
      urls.add(u.split('?')[0]);
      return;
    }
    if (plan.terms) {
      if (candidate({url:u,name:label},'',topic)) {
        if(productMatches(plan.terms,label+' '+u)) urls.add(u);
        else if(!label && !urls.has(u)) unlabeled.add(u);
      }
      return;
    }
    if (!label) { if(!urls.has(u)) unlabeled.add(u); return; }
    if (plan.kind==='product' && !(/airpods/i.test(topic) ? /airpods.+pro/i : /running|sneaker/i).test(label+' '+u)) return;
    if (plan.kind==='product' && /airpods/i.test(topic) && /bundle|accessory.kit|replacement|case.for|refurbished/i.test(label+' '+u)) return;
    urls.add(u);
  };
  for (const p of pages) {
    for (const l of linksFor(topic,p.listingLinks)) add(l.split(' -> ')[1] || '',l);
    for (const x of [...(p.offers||[]),...(p.items||[])]) {
      add(x.url,x.name);
      const price=dollars(x.price);
      if(price>0) for(const key of [x.url,x.url.split('?')[0]]) hints.set(key,Math.min(price,hints.get(key)??Infinity));
    }
  }
  for (const h of hits) add(h.url,h.title);
  for (const p of pages) for (const u of p.detailUrls || []) add(u,'');
  for (const url of unlabeled) urls.add(url);
  const checked: Offer[] = [];
  const evaluate = (p:ResearchSource) => {
    if (!webAddress(p.url) || detailKind(p.url)!==plan.kind || isBlockedPage(p)) return;
    const key=new URL(p.url);
    if (key.hostname==='www.apple.com') key.search='';
    key.hash='';
    const matching=detailLead(topic,p);
    if (matching && !o.storeTab && plan.terms && !p.inventoryBlocked && !p.offers?.some(o=>o.url.split('?')[0]===p.url.split('?')[0])) {
      const evidence=listingEvidence(p.url,p.title,plan.terms,pages.filter(source=>!isBlockedPage(source)));
      if (evidence.length && sameItem(evidence[0].name,p.title)) p={...p,offers:evidence};
    }
    if (matching && !leads.has(key.href)) leads.set(key.href,p);
    if (plan.kind==='car') checked.push(...checkedVehicle(topic,p).filter(x=>withinBudget(topic,dollars(x.price))));
    else for (const x of exactOffers(topic,p.url,plan.kind==='rent' && !p.offers?.some(x=>x.rental && x.price) ? rentalFromPage(p) : (p.offers || []),plan.terms)) {
      if (candidate(x,'',topic) && (!o.storeTab || sameStoreAddress(x.url,p.url))) checked.push(x);
    }
  };
  o.log('action','Discovery evidence: '+listingSeeds(topic).map(seed=>{
    const host=new URL(seed.url).hostname;
    const p=pages.find(x=>new URL(x.url).hostname===host);
    return host+'='+(p ? (p.detailUrls?.length || 0) : 'unreadable');
  }).join(', '));
  pages.forEach(evaluate);
  const opened = new Set<string>();
  const scan = async () => {
    const seen=new Set<string>();
    const available=[...urls].filter(u=>{
      if (opened.has(u)) return false;
      if (!o.storeTab) return true;
      const key=storeKey(u);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const batch=comparisonQueue(available,hints,12,36-opened.size,unlabeled);
    await pool(batch,o.storeTab ? 1 : 3,async u=>{
      if (o.signal.aborted) return;
      if (o.storeTab) {
        const key=storeKey(u);
        if (paths.has(key)) return;
        paths.add(key);
      }
      opened.add(u);
      if (o.storeTab) {
        if (o.storeTab.isDestroyed()) throw Error('Shopping tab closed');

        o.progress('Checking product '+opened.size+' on '+new URL(u).hostname);
        o.log('action','Checking product: '+new URL(u).pathname);
      }
      const page = o.storeTab ? await readPageIsolated(u,o.signal,undefined,undefined,'product',o.storeTab) :
        await publicListing(u,o.signal,o.log).catch(()=>null) ?? await readPageIsolated(u,o.signal,/\$\s?\d/,undefined,plan.kind==='product'?'product':undefined).catch(()=>null);
      if (page) {
        evaluate(page);
        if (plan.terms) o.log('action','Inventory evidence: '+new URL(page.url).hostname+' offers='+(page.offers?.length || 0)+', matching name='+productMatches(plan.terms,page.title)+', stock='+(page.offers?.some(x=>x.availability==='InStock') || false));

        if (new URL(u).hostname==='www.reebok.com') o.log('action','Size evidence: variants='+(page.offers?.length || 0)+', sizes='+(page.offers?.filter(x=>x.size).length || 0));
      }
    });
  };
  await scan();
  if (!o.storeTab && opened.size<36 && !o.signal.aborted) {
    const results = await pool(plan.sites,2,site=>webSearch(plan.query+' price listing site:'+site,o.signal).catch(()=>[]));
    const remaining = [...urls];
    urls.clear();
    for (const h of results.flat()) add(h.url,h.title);
    for (const url of remaining) urls.add(url);
    await scan();
  }
  if (o.signal.aborted) throw Error('Aborted');
  o.log('action','Detail pages opened: '+opened.size+', matching offers: '+checked.length);
  const ranked=rankedOffers(checked);
  if (o.storeTab) {
    const distinct=new Map<string,Offer>();
    for (const item of ranked) if (paths.has(storeKey(item.url)) && !distinct.has(storeKey(item.url))) distinct.set(storeKey(item.url),item);
    return [...distinct.values()];
  }
  o.log('action','Comparison: '+ranked.length+' verified, '+(urls.size-opened.size)+' candidate pages not checked');
  return ranked;
}

export function offerAnswer(topic:string, offers:Offer[]) {
  offers=rankedOffers(offers);
  const rows = offers.slice(0,3).map(x=>{
    const name = x.name.replace(/[\r\n[\]<>*]/g,' ').trim();
    const url = x.url.replace(/\(/g,'%28').replace(/\)/g,'%29');
    const details = [x.beds && x.beds+' bedrooms', x.city, x.state, x.size && 'size '+x.size, x.shipping?'available for shipping':x.availability && (x.availability==='LimitedAvailability'?'limited availability':'in stock'), x.estimatedMonthly && 'estimated monthly total $'+x.estimatedMonthly].filter(Boolean).join(', ');
    return '- ['+name+']('+url+') at '+new URL(url).hostname+' for $'+dollars(x.price).toLocaleString('en-US')+(x.rental?'/month':'')+(details?' ('+details+')':'');
  });
  if (offers.some(x=>x.rental)) return '**Lowest advertised monthly rents I found**\n\n'+rows.join('\n')+'\n\nFees and utilities may increase the total. Confirm availability with the landlord.';
  return '**'+(offers.length===1?'One verified listing':'Lowest prices among '+offers.length+' verified listings')+'**\n\n'+rows.join('\n');
}

export async function runResearch(goal: string, o: ResearchOptions): Promise<{ output: string; sources: ResearchSource[] }> {
  const plan=listingPlan(stripQuestion(goal) || goal);
  const seed=plan?.terms && listingSeeds(goal)[0];
  if (o.storeTab && seed && plan?.terms) {
    o.progress('Searching '+new URL(seed.url).hostname);
    o.log('action','Searching: '+plan.query);
    const page=await readPageIsolated(seed.url,o.signal,undefined,undefined,'listing',o.storeTab,plan.query);
    const searchPage=page && !isBlockedPage(page) ? page : null;
    const hits:SearchHit[]=[];
    const relevantLink=searchPage?.detailUrls?.some(u=>productMatches(plan.terms!,u) ||
      searchPage.items?.some(i=>sameStoreAddress(i.url,u) && productMatches(plan.terms!,i.name)));
    if (!relevantLink && !o.signal.aborted && !o.storeTab.isDestroyed()) {
      o.progress('Looking for product pages on '+plan.sites[0]);
      const query=encodeURIComponent('site:'+plan.sites[0]+' '+plan.query);
      for (const engine of ['https://duckduckgo.com/?q=','https://www.bing.com/search?q=','https://www.google.com/search?q=']) {
        if (o.signal.aborted || o.storeTab.isDestroyed()) break;
        const found=await searchInWindow(engine+query,o.signal,o.storeTab);
        o.log('action','Search results on '+new URL(engine).hostname+': '+found.length+' product links');
        hits.push(...found.filter(h=>webAddress(h.url) && new URL(h.url).origin===new URL(seed.url).origin &&
          detailKind(h.url)==='product' && productMatches(plan.terms!,h.title+' '+h.url)));
        if (new Set(hits.map(h=>storeKey(h.url))).size>=3) break;
      }
    }
    if (!searchPage && !hits.length) return {output:'I couldn’t read the retailer results. [Open search]('+seed.url+').',sources:[]};
    const leads=new Map<string,ResearchSource>();
    const offers=await discoverOffers(goal,searchPage?[searchPage]:[],hits,o,leads);
    if (offers.length) return {output:offerAnswer(goal,offers),sources:offers.slice(0,3).map(x=>({url:x.url,title:x.name,text:x.price || ''}))};
    const rows=[...leads.values()].filter(p=>postedPrice(goal,p)).slice(0,3);
    if (rows.length) return {output:'I couldn’t verify every requested detail.\n\n'+rows.map(p=>'[Product page]('+p.url+')'+postedPrice(goal,p)).join('\n'),sources:rows};
    return {output:'I couldn’t verify a matching item’s price and availability. [Open search]('+seed.url+').',sources:searchPage?[searchPage]:[]};
  }
  o={...o,storeTab:null};
  return plan?.terms ? withShoppingSession(()=>research(goal,o)) : research(goal,o);
}

async function research(goal:string,o:ResearchOptions):Promise<{output:string;sources:ResearchSource[]}> {
  const original = stripQuestion(goal) || goal;
  const topic = listingPlan(original) ? original.replace(/’/g,"'").replace(/\bsize\s*:\s*(\d)/ig,'size $1') : original;
  o.progress('Planning searches');
  let queries: string[] = [];
  try {
    const simple = topic.length < 90 && !/\b(compare|research|and|or|between|versus|vs)\b/i.test(topic);
    const fast = o.settings.roles?.action;
    const plan = await askRoleJson<{ queries: string[] }>(
      simple && fast?.model && fast.baseUrl ? 'action' : 'planner',
      o.settings,
      [
        { role: 'system', content: 'Write 2 to 4 short, different web search queries that together answer the question. Today is ' + new Date().toDateString() + '.' },
        { role: 'user', content: `QUESTION: ${topic}${o.memory ? `\nABOUT THE USER:\n${o.memory}` : ''}` },
      ],
      { type: 'object', properties: { queries: { type: 'array', items: { type: 'string', maxLength: 100 }, minItems: 2, maxItems: 4 } } },
      { signal: o.signal, maxTokens: 220 }
    );
    const topicWords = keywords(topic);
    queries = plan.queries
      .map((q) => q.trim())
      .filter((q) => q.length > 3 && !/[{}<>]/.test(q) && (!topicWords.length || keywords(q).some((w) => topicWords.includes(w))));
  } catch (err) {
    if (o.signal.aborted) throw err;
  }
  // "Compare Stripe, Figma, Canva and Notion": each name gets its own search, or the later ones go missing.
  const listing = listingPlan(topic);
  const each = listing ? [] : namedItems(topic);
  const asked = each.length ? attributesAsked(topic) : '';
  queries = each.length
    ? [...each.map((n) => `${n} ${asked}`.trim().slice(0, 100)), ...queries].slice(0, Math.max(4, each.length))
    : [...new Set([topic.slice(0, 120), ...queries])].slice(0, 4);

  const plan = listing;
  if (plan) {
    queries=[plan.query,...plan.sites.map(site=>'site:'+site+' '+plan.query)];
    if (plan.terms) {
      const host=plan.sites[0];
      queries.push('site:'+host+' '+plan.query+' in stock',plan.query+' '+host.split('.')[0]+' price');
    }
    queries=queries.slice(0,6);
  }
  o.progress(`Searching ${queries.length} queries in parallel`);
  o.log('action','Searching: '+queries.join(', '));
  const results = await pool([...new Set(queries)], 4, async q => {
    const hits = await webSearch(q, o.signal).catch(() => [] as SearchHit[]);
    if (hits.length || o.signal.aborted) return hits;
    const simpler = q.replace(/site:\S+|["']/g, '').trim();
    return simpler && simpler !== q ? webSearch(simpler, o.signal).catch(() => [] as SearchHit[]) : [];
  });
  if (o.signal.aborted) throw new Error('Aborted');

  // Interleave result lists and keep at most two pages per site, for source diversity.
  const picked: SearchHit[] = [];
  const perHost = new Map<string, number>();
  const max = Math.max(o.maxSources ?? 6, each.length * 2);
  for (let rank = 0; rank < 10 && picked.length < max + 2; rank++) {
    for (const list of results) {
      const hit = list[rank];
      if (!hit || picked.some((p) => p.url.split('#')[0] === hit.url.split('#')[0])) continue;
      const host = new URL(hit.url).hostname;
      if ((perHost.get(host) ?? 0) >= 2 && !/^(localhost|127\.)/.test(host)) continue;
      perHost.set(host, (perHost.get(host) ?? 0) + 1);
      picked.push(hit);
    }
  }
  // Every compared name gets at least one page of its own, or it ends up with no facts.
  each.forEach((name, i) => {
    const own = (h: SearchHit) => `${h.title} ${h.url}`.toLowerCase().includes(name.toLowerCase());
    if (picked.some(own)) return;
    const hit = results[i]?.find((h) => own(h) && !picked.some((p) => p.url === h.url)) ?? results[i]?.find((h) => !picked.some((p) => p.url === h.url));
    if (hit) picked.splice(Math.min(i * 2, picked.length), 0, hit);
  });
  // Live listings for the exact request go first: they are the only pages that can answer it for that date.
  // Search pages are only discovery inputs. They never attest to a price.
  const seeds=listingSeeds(topic);
  for (const seed of [...seeds].reverse()) {
    if (!picked.some(h=>h.url===seed.url)) picked.unshift(seed);
  }
  const direct = directSources(topic);
  // A search result on the same live site (an undated Google Hotels page) would pass its prices off as the asked date's.
  const liveSite = (u: string) => /google\.com\/travel\/(flights|search|hotels)|cars\.com\/shopping/.exec(u)?.[0] ?? '';
  const liveSites = new Set(direct.map((d) => liveSite(d.url)).filter(Boolean));
  for (let i = picked.length - 1; i >= 0; i--) if (liveSites.has(liveSite(picked[i].url))) picked.splice(i, 1);
  picked.unshift(...direct);
  if (!picked.length) throw new Error('Web search returned no results. Check the internet connection and try again.');

  const missedLive: string[] = [];
  o.progress(`Reading ${Math.min(picked.length, max + 2)} pages`);
  const pages = await pool(picked.slice(0, max + 2), 4, async (hit) => {
    const live = direct.includes(hit);
    const useMarkup=(live && hit.title==='Google Flights search' && airportPair(topic)) || plan?.kind==='car';
    // Use a travel-specific query for public markup while keeping the original search link.
    const lookup=hit.title==='Google Flights search' && airportPair(topic) ? flightLookupUrl(topic,hit.url) : hit.url;
    const markup=useMarkup ? await publicListing(lookup,o.signal,o.log).catch(()=>null) : null;
    const flightTopic=live && hit.title==='Google Flights search' && airportPair(topic) ? topic : undefined;
    // Nearby airports and suggestions can render before the requested itinerary.
    const usable=flightTopic && !datedFare(flightTopic,markup?.flightView) ? null : markup;
    let page = usable ?? await readPageIsolated(hit.url, o.signal, live ? /\$\s?\d/ : undefined,flightTopic,seeds.some(seed=>seed.url===hit.url)?'listing':plan?.kind==='product' && detailKind(hit.url)==='product'?'product':undefined).catch(() => null);
    // "Just a moment..." and other human checks are not the site's content.
    if (page && isBlockedPage(page)) {
      o.log('warn', `${new URL(hit.url).hostname} showed a human check, so it was skipped`);
      page = null;
    }
    // A live search without a single price did not load (an error page, an empty shell).
    if (page && live && !page.flightView?.rows.length && !/\$\s?\d/.test(page.text)) page = null;
    remember(hit.url, !!page);
    if (page) o.log('action', `Read: ${page.title.slice(0, 70)}`);
    else if (live) missedLive.push(hit.title.includes(':') ? hit.title.replace(/:\s*/, ' (').replace(/, cheapest first$/, '') + ')' : hit.title);
    return page ? ({ ...page, title: page.title || hit.title, about: live ? hit.about : undefined, priceFirst: live && hit.priceFirst } as ResearchSource) : null;
  });
  if (o.signal.aborted) throw new Error('Aborted');
  const readable = pages.filter((p): p is ResearchSource => p !== null);
  const route = direct.find(d=>d.title==='Google Flights search');
  const departure=route && datesIn(topic)[0];
  const liveFlight=route && pages[picked.indexOf(route)];
  if (route) o.log('action','Flight evidence: rows='+ (liveFlight?.flightView?.rows.length || 0)+', date='+!!liveFlight?.flightView?.departure+', one way='+!!liveFlight?.flightView?.oneWay);
  if (route && airportPair(topic)) {
    const link=route.url.replace(/\(/g,'%28').replace(/\)/g,'%29');
    const fare=datedFare(topic,liveFlight?.flightView);
    if (liveFlight && fare) return {output:'Lowest one-way fare I found for '+fare.from+' to '+fare.to+' on '+fare.date+' is $'+fare.price+'. [Check Google Flights]('+link+').',sources:[liveFlight]};
    const backups=await pool(alternateFlightPages(topic),2,async hit=>{
      const p=await readPageIsolated(hit.url,o.signal,/\$\d/,topic).catch(()=>null);
      const view=p && !isBlockedPage(p) && new URL(p.url).origin===new URL(hit.url).origin ? p.flightView : undefined;
      o.log('action','Flight evidence: '+hit.title+' rows='+(view?.rows.length || 0)+', date='+!!view?.departure+', one way='+!!view?.oneWay);
      const quote=datedFare(topic,view);
      return p && quote ? {quote,hit,p} : null;
    });
    if (o.signal.aborted) throw Error('Aborted');
    const best=backups.filter(x=>x!==null).sort((a,b)=>a.quote.price-b.quote.price)[0];
    if (best) {
      const {quote,hit,p}=best;
      return {output:'Lowest one-way fare I found for '+quote.from+' to '+quote.to+' on '+quote.date+' is $'+quote.price+'. [Check '+hit.title+']('+hit.url+').',sources:[p]};
    }
    return {output:'I couldn’t confirm a one-way fare for that exact route and date. [Check Google Flights]('+link+').'+datedFlightSearch(topic),sources:[]};
  }
  if (route && departure && (!liveFlight || !datesIn(liveFlight.text).includes(departure) ||
      (/\bone[ -]way/i.test(topic) && !/\bone[ -]way/i.test(liveFlight.text)))) {
    return {output:'I couldn’t verify a live fare for the requested date. [Check the route and dates on Google Flights]('+route.url.replace(/\(/g,'%28').replace(/\)/g,'%29')+').'+datedFlightSearch(topic), sources:[]};
  }
  // Cars.com often shows a human check: look at Autotrader instead, and read CarGurus results by code too.
  let instead = '';
  for (const b of missedLive.length ? backupListings(topic) : []) {
    const site = b.title.split(':')[0];
    if (readable.some((p) => p.url.split('?')[0] === b.url.split('?')[0])) continue;
    const page = await readPageIsolated(b.url, o.signal, site === 'Autotrader' ? /\d mi\. away/ : /\$\s?\d/).catch(() => null);
    if (!page || isBlockedPage(page) || !(site === 'Autotrader' ? carCards(topic, page.text).length : /\$\s?\d{2}/.test(page.text) && page.url.split('?')[0] === b.url)) continue;
    o.log('action', `Read: ${b.title}`);
    readable.unshift({ ...page, title: b.title, about: b.about });
    instead = ` I checked ${site} instead.`;
    break;
  }
  for (const p of readable) if (/\b(autotrader|cargurus)\.com$/.test(new URL(p.url).hostname)) p.cards = carCards(topic, p.text);
  // Companies: facts and today's worth from pages that have them, read first so they are never cut.
  if (each.length && COMPANY.test(topic)) {
    const own = (await pool(each, 4, (name) => companyPages(name, /\b(valuations?|market (?:cap|value)|worth)\b/i.test(topic), o.signal))).flat();
    for (const p of own) o.log('action', `Read: ${p.title.slice(0, 70)}`);
    const urls = new Set(own.map((p) => p.url));
    readable.splice(0, readable.length, ...own, ...readable.filter((p) => !urls.has(p.url)));
  }
  // A compared name whose page was blocked or empty: open its next search results until one reads.
  for (const [i, name] of each.entries()) {
    const has = (p: { title: string; url: string; text: string }) => `${p.title} ${p.url} ${p.text.slice(0, 3000)}`.toLowerCase().includes(name.toLowerCase());
    const wiki = { title: `${name} - Wikipedia`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(name.replace(/\s+/g, '_'))}` };
    // Wikipedia for each compared name (founding year, headquarters, leaders), plus search results if nothing read.
    // A short article can lack the CEO or headquarters, so one other page about the company is read too.
    const article = readable.some((p) => /wikipedia\.org/.test(p.url) && has(p));
    const other = readable.some((p) => !/wikipedia\.org|stockanalysis\.com/.test(p.url) && has(p));
    const tries = [...(other ? [] : (results[i] ?? []).filter((h) => !picked.slice(0, max + 2).some((p) => p.url === h.url)).slice(0, 3)), ...(article ? [] : [wiki])];
    for (const hit of tries) {
      if (o.signal.aborted) break;
      const page = await readPageIsolated(hit.url, o.signal).catch(() => null);
      if (page && !isBlockedPage(page) && has(page) && !/\brefers? to:?/i.test(page.text.slice(0, 1500))) {
        o.log('action', `Read: ${page.title.slice(0, 70)}`);
        readable.push(page);
        break;
      }
    }
  }
  // Job postings, listings to apply to, "give me the links": the addresses must reach the notes, and search
  // pages rarely show dates or levels, so the best-matching postings are opened and read themselves.
  const wantsLinks = /\b(links?|urls?|apply|postings?|jobs?|listings?)\b/i.test(topic);
  if (wantsLinks) {
    const seen = new Set(readable.map((r) => r.url));
    const ranked = [...new Set(readable.flatMap((r) => (r.links ? postingLinks(r.links, 15) : [])))]
      .filter((l) => !seen.has(l.split(' -> ')[1]) && !SEARCH_PAGE.test(l.split(' -> ')[1]) && !/\bjobs\b|\bsign ?in\b|\blog ?in\b/i.test(l.split(' -> ')[0]) && !/linkedin\.com\/(login|authwall|signup)/i.test(l.split(' -> ')[1]))
      .map((l) => ({ l, s: postingScore(topic, l.split(' -> ')[0]) + (/\b(entry[- ]level|new grad|junior|associate)\b/i.test(l) && JUNIOR.test(topic) ? 2 : 0) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.l);
    // Up to five postings that actually open, trying the next when one does not load.
    let got = 0;
    let fits = 0;
    const titles = new Set<string>();
    // Up to ten postings, until three of them fit.
    for (let i = 0; i < ranked.length && i < 14 && got < 10 && fits < 3 && !o.signal.aborted; i += 4) {
      const opened = await pool(ranked.slice(i, i + 4), 4, async (l) => {
        const page = await readPageIsolated(l.split(' -> ')[1], o.signal).catch(() => null);
        return page && !isBlockedPage(page) && !/\b(sign in|log in|sign up|join linkedin|login)\b/i.test(page.title) && !/linkedin\.com\/?($|\?|login|authwall|signup)/i.test(page.url) ? { ...page, title: `${l.split(' -> ')[0]} (posting)` } : null;
      });
      for (const page of opened) {
        if (!page) continue;
        // The same job listed under several addresses is read once.
        const key = (page.job ? `${page.job.title}|${page.job.company}` : page.text.slice(0, 200)).toLowerCase();
        if (titles.has(key)) continue;
        titles.add(key);
        o.log('action', `Read: ${page.title.slice(0, 70)}`);
        readable.push(page);
        got++;
        if (checkPostings(topic, [page])[0].fits) fits++;
      }
    }
  }
  const leads=new Map<string,ResearchSource>();
  const matches = await discoverOffers(topic,readable,results.flat(),o,leads);
  o.log('action','Matching detail pages: '+leads.size);
  if (!matches.length && !leads.size && plan?.terms) {
    const search=listingSeeds(topic)[0];
    if (search) return {output:'I couldn’t verify a matching in-stock item and price. [Check the retailer search]('+search.url+').',sources:[]};
  }
  if (!matches.length && !leads.size && plan?.kind==='car') {
    const alternatives=listingSeeds(topic).slice(0,3).map(h=>'['+new URL(h.url).hostname+']('+h.url+')');
    return {output:'I couldn’t confirm the price of an individual vehicle. Search '+plan.query+' on '+alternatives.join(', ')+'.',sources:[]};
  }
  if (!matches.length && !leads.size && plan?.kind==='rent') {
    const seed=listingSeeds(topic)[0];
    if (seed) return {output:'I couldn’t verify an individual listing or monthly rent. [Search '+plan.query+' on Apartments.com]('+seed.url+').',sources:[]};
  }
  if (!matches.length && leads.size) {
    const advertised=(p:ResearchSource)=>postedPrice(topic,p) ? Math.min(...(p.offers||[]).filter(o=>o.url===p.url && dollars(o.price)>0).map(o=>dollars(o.price))) : Infinity;
    const sources=[...leads.values()].sort((a,b)=>advertised(a)-advertised(b) || Number(!!postedPrice(topic,b))-Number(!!postedPrice(topic,a)) || a.url.localeCompare(b.url)).slice(0,3);
    const rows=sources.map(p=>'- ['+p.title.replace(/[\r\n[\]<>*\\]/g,' ').slice(0,160)+']('+p.url.replace(/\(/g,'%28').replace(/\)/g,'%29')+')'+postedPrice(topic,p));
    const size=/\bsize\s+(\d+(?:\.\d+)?)/i.exec(topic)?.[1];
    const warning=sources.some(p=>postedPrice(topic,p).includes('available for shipping')) && /\bnew\b/i.test(topic)
      ? 'Shipping and price are shown where confirmed. I couldn’t confirm new condition for those items.' : size ? 'Stock and final pricing for size '+size+' could not be verified.' : 'Availability and all requested details could not be verified.';
    return {output:'**Unverified options**\n\n'+warning+' Any prices shown are advertised prices only.\n\n'+rows.join('\n'),sources};
  }
  if (plan && matches.length) {
    return {output:offerAnswer(topic,matches), sources:matches.slice(0,3).map(x=>({url:x.url,title:x.name,text:x.price || ''}))};
  }
  const relevant = readable.filter((p) => onTopic(topic, p) || !!p.about || / \(posting\)$/.test(p.title));
  // Every compared name keeps a page among the sources, even past the usual count.
  // Every opened posting stays (code checks them all); other pages keep the usual limit.
  const isPosting = (p: ResearchSource) => / \(posting\)$/.test(p.title);
  const pool_ = relevant.length ? relevant : readable;
  const sources = [...pool_.filter((p) => !isPosting(p)).slice(0, max + each.length * 2), ...pool_.filter(isPosting)];
  if (!sources.length) throw new Error('Found results, but none of the pages could be read.');

  const notes: string[] = [];
  const used: ResearchSource[] = [];
  for (let i = 0; i < sources.length; i++) {
    if (o.signal.aborted) throw new Error('Aborted');
    o.progress(`Taking notes ${i + 1}/${sources.length}`);
    const s = sources[i];
    try {
      const n = await askRoleJson<{ facts: string[] }>(
        'planner',
        o.settings,
        [
          { role: 'system', content: `List facts from the page that are about the topic of the question, even if they answer only part of it. Copy numbers, names and dates exactly. For a price, say what it is for: the date, the item or route, the seller and where it is. A small dollar figure right under a listing's price is a price drop, not the price. When the question wants links, copy each item's address exactly from LINKS ON THE PAGE. If the page is about something else, the only item must be "none". ${UNTRUSTED_NOTE}` },
          { role: 'user', content: `QUESTION: ${topic}\n\nPAGE: ${s.title}${s.about ? `\nTHIS PAGE IS: ${s.about}` : ''}\n${datedAgo(s.text).slice(0, wantsLinks ? 6000 : 8000)}${wantsLinks && s.links ? `\n\nLINKS ON THE PAGE (text -> address):\n${s.links.slice(0, 5000)}` : ''}` },
        ],
        {
          type: 'object',
          properties: { facts: { type: 'array', items: { type: 'string', maxLength: wantsLinks ? 450 : 300 }, minItems: 1, maxItems: 10 } },
        },
        { signal: o.signal, maxTokens: 900 }
      );
      // A live search's own date and year count as on the page, though it may show only "Sat, Jan 2".
      let facts = groundedFacts(n.facts, `${datedAgo(s.text)}${s.about ? `\n${s.about}` : ''}${wantsLinks && s.links ? `\n${s.links}` : ''}`);
      // The date and level check is code's, not the model's.
      if (/ \(posting\)$/.test(s.title)) {
        const c = checkPostings(topic, [s])[0];
        facts = [`Checked by code: ${c.title}; posted ${c.date || 'date not shown'} (within the asked time: ${c.fresh}); level fits: ${c.level}; place fits: ${c.place}; link ${c.url}`, ...facts];
      }
      // Small models drop addresses when taking notes: postings found on the page are added by code.
      if (wantsLinks && s.links) facts = [...facts, ...postingLinks(s.links).map((l) => `Posting: ${l}`)].slice(0, 16);
      // A live listing that the model could not summarize still has its prices: pass those lines on as they are.
      if (!facts.length && s.about) facts = priceLines(s.text);
      // Listing pages split each car or room over many short lines; small models lose the first ones.
      // The top listings, in the page's own order, always reach the answer.
      // A public company's old funding rounds lose to its value today, whichever page the model prefers.
      const aged = sources.filter((x) => x.worth && x !== s).map((x) => x.worth!.name.toLowerCase());
      facts = s.worth
        ? [s.worth.fact]
        : facts.map((f) => (/\b(valuation|valued|funding)\b/i.test(f) && aged.some((n) => `${s.title} ${f}`.toLowerCase().includes(n)) ? f.replace(/\$\s?[\d.,]+\s*(?:[bmt]illion|trillion|[BMT])\b/gi, '(an older figure)') : f));
      // With real cars on offer, a price guide's "from $22,700" is not one of them.
      if (!s.cards?.length && sources.some((x) => x.cards?.length)) facts = facts.map((f) => withoutGuidePrice(`${s.title} ${s.url}`, f));
      if (s.cards?.length) facts = [...s.cards.map((b) => `Listing: ${b}`), ...facts].slice(0, 14);
      if (s.priceFirst) facts = [...listingBlocks(s.text).map((b, j) => `Listing ${j + 1} in the page's order: ${b}`), ...facts].slice(0, 14);
      if (facts.length) {
        used.push(s);
        notes.push(`[${used.length}] ${s.title}${s.about ? `\n(${s.about})` : ''}\n${facts.map((f) => `- ${f}`).join('\n')}`);
      }
    } catch (err) {
      if (o.signal.aborted) throw err;
    }
  }
  if (!used.length) {
    // Small models sometimes return nothing; let the writer judge the raw text instead of giving up.
    for (const s of sources.slice(0, 4)) {
      used.push(s);
      notes.push(`[${used.length}] ${s.title}\n${s.text.slice(0, 1200)}`);
    }
  }

  o.progress('Writing the answer');
  const guidance = o.takeGuidance();
  const draft = await askRole(
    'planner',
    o.settings,
    [
      {
        role: 'system',
        content: `Answer the question in clear markdown using only the numbered notes. Start with the direct answer. If the question asks for the cheapest, lowest or best option, name that one option first with its price and where it is listed, then a few runners-up. Only use prices for the date, place, year and model the question asks about; never give a price for a different date or model as the answer, and say so plainly if the notes have none that match. Use one set of units (°F, miles and dollars for US places) and convert or drop figures in others. Give the number of reviews behind a rating; one from only a handful of reviews is weak evidence. If nothing in the notes meets every condition, still give the closest match first and say plainly which condition it misses, instead of answering with nothing. When the question allows shipping or delivery, a listing anywhere in the country counts unless the notes say it cannot be shipped. A price quoted while the market is open, or for today before 4 PM Eastern, is not a close; for "the latest close" give the last full trading day's close. "Posted in the last week" means dated within 7 days before NOW; dates in brackets after "ago" are worked out for you. A posting whose "Checked by code" line says yes for time, level and place fits the request: list it first, with its link. A page marked "(posting)" is the job or listing itself: trust its date, level and location over a search page's, and put postings that meet every condition first, each with its link. For a figure that changes over time (a valuation, a price, a headcount), give the most recent dated one and its date. For a company whose shares trade publicly, its latest valuation is today's market cap, not an old funding round. When the question asks for links or where to apply, give each item's address from the notes as a markdown link. Never pass over a cheaper listing only because the notes do not mention shipping. Compare listings by their own price; give any shipping or delivery fee separately rather than adding it to one listing only. A page marked as a live search is the most reliable source for prices on its date or model. When the question asks for a list (ingredients, steps), give the whole list from one source; if the notes only have part of it, say so. Put the source number in brackets like [1] after every fact. If the notes do not answer the question, say so plainly. Say what they leave open, and point out where sources disagree. Do not add a sources list. ${UNTRUSTED_NOTE}`,
      },
      { role: 'user', content: `NOW: ${new Date().toString()}\n\nNOTES (untrusted):\n${notes.join('\n\n')}\n\nQUESTION: ${topic}${guidance ? `\nUSER GUIDANCE: ${guidance}` : ''}` },
    ],
    { signal: o.signal, maxTokens: 1300, temperature: 0.1 }
  );
  const body = ensureCitations(cleanCitations(draft.replace(/\n#+\s*(sources|references)\b[\s\S]*$/i, '').trim(), used.length), notes);
  const list = used.map((s, i) => `${i + 1}. [${s.title.replace(/[[\]]/g, '').slice(0, 110)}](${s.url})`).join('\n');
  // Links: the model retypes addresses and gets digits wrong, so only addresses copied from a page survive,
  // and the postings found are listed by code with their own titles.
  let linked = body;
  let postings = '';
  const listingUrls = used.flatMap((u) => (u.listingLinks ?? []).map((l) => l.split(' -> ')[1]));
  if (!wantsLinks) {
    // Listing links in the notes: only addresses copied exactly from a page survive.
    const allowed = new Set([...used.map((u) => u.url), ...listingUrls]);
    linked = linked
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t: string, u: string) => (!allowed.has(u) ? t : /^https?:/.test(t) ? `[View this listing](${u})` : m))
      .replace(/(?<![(<])https?:\/\/[^\s)\]]+/g, (u) => (allowed.has(u) ? u : ''));
  }
  if (wantsLinks) {
    const found = used.flatMap((u) => (u.links ? postingLinks(u.links) : []));
    const allowed = new Set([...used.map((u) => u.url), ...listingUrls, ...found.map((l) => l.split(' -> ')[1]), ...used.flatMap((u) => (u.links ?? '').split('\n').map((l) => l.split(' -> ')[1]).filter(Boolean))]);
    linked = linked
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t: string, u: string) => (allowed.has(u) && !/^https?:\/\/[^/]+\/?$/.test(u) ? m : t))
      .replace(/(?<![(<])https?:\/\/[^\s)\]]+/g, (u) => (allowed.has(u) ? u : '(link not copied correctly)'));
    // A mistyped address on a line naming a posting found on a page: put that posting's real address there.
    const byTitle = used.flatMap((u) => (u.links ?? '').split('\n')).map((l) => l.split(' -> ')).filter((x) => x[1] && x[0].length >= 12);
    linked = linked.split('\n').map((line) => {
      if (!/link not copied correctly|no link/i.test(line)) return line;
      const hit = byTitle.find(([t]) => line.toLowerCase().includes(t.toLowerCase().slice(0, 40)));
      return hit ? line.replace(/\(link not copied correctly\)|no link provided[^.]*\.?/i, `[link](${hit[1]})`) : line;
    }).join('\n');
    const checked = checkPostings(topic, used.filter((u) => / \(posting\)$/.test(u.title)));
    const fit = checked.filter((c) => c.fits);
    const line = (c: PostingCheck) => `- [${c.title.replace(/[[\]]/g, '')}](${c.url}): posted ${c.date || 'date not shown'}`;
    const maybe = checked.filter((c) => c.maybe);
    const best =
      (fit.length ? `## Postings that fit\n\nChecked on each posting's own page:\n\n${fit.slice(0, 5).map(line).join('\n')}\n\n` : '') +
      (maybe.length ? `## Might fit (check the level)\n\nRight date and place; the posting does not say what level it is:\n\n${maybe.slice(0, 5).map(line).join('\n')}\n\n` : '');
    // Opened postings (by their address or job number, not title) are not listed again as "not opened".
    const idOf = (u: string) => (/(\d{5,})/.exec(u)?.[1] ?? u.split('?')[0]).toLowerCase();
    const openedIds = new Set([...checked.map((c) => idOf(c.url)), ...used.filter((u) => / \(posting\)$/.test(u.title)).map((u) => idOf(u.url))]);
    const titlesSeen = new Set(checked.map((c) => c.title.toLowerCase()));
    const others = [...new Set(found)].filter((l) => postingScore(topic, l.split(' -> ')[0]) > 0 && !/\bjobs\b/i.test(l.split(' -> ')[0]) && !SEARCH_PAGE.test(l.split(' -> ')[1]) && !openedIds.has(idOf(l.split(' -> ')[1])) && !titlesSeen.has(l.split(' -> ')[0].toLowerCase()) && (titlesSeen.add(l.split(' -> ')[0].toLowerCase()), true));
    if (others.length) postings = `\n\n## More postings found (not opened)\n\n${others.slice(0, 8).map((l) => `- [${l.split(' -> ')[0].replace(/[[\]]/g, '')}](${l.split(' -> ')[1]})`).join('\n')}`;
    // The model sometimes says "none fit" beside postings code has checked: that line would mislead.
    // The model's own "none fit" verdict is wrong too often beside code's checks: when postings were checked,
    // its sweeping "do not contain any" lines are dropped and code's lists say what fits.
    if (checked.length) linked = linked.split('\n').filter((l) => !/\bnotes do not (contain|include|list|provide|have) (any|three|3)\b/i.test(l)).join('\n');
    if (checked.length && !fit.length && !maybe.length) linked = `None of the ${checked.length} postings opened fit every condition (checked on each posting's own page).\n\n${linked}`;
    linked = best + linked;
  }
  // The cheapest live listing is stated by code: the model has passed over it for a dearer one it liked better.
  let cheapest = '';
  const listed = used.flatMap((u) => (u.cards ?? (u.priceFirst ? listingBlocks(u.text) : [])).map((b) => ({ b, site: u.title.split(':')[0], link: listingLink(b, linksFor(topic, u.listingLinks)), source: u.url })));
  const priceOf = (t: string) => Number(/\$\s?([\d,]+)/.exec(t)?.[1]?.replace(/,/g, '') ?? NaN);
  const inState = stateOnly(topic);
  const local = inState ? listed.filter((x) => new RegExp(`,\\s*${STATE_ABBR[inState]}\\b`).test(x.b)) : listed;
  if (local.length) {
    const low = local.reduce((a, c) => (priceOf(c.b) < priceOf(a.b) ? c : a));
    const first = priceOf(linked);
    if (!Number.isNaN(priceOf(low.b)) && (Number.isNaN(first) || priceOf(low.b) < first)) {
      cheapest = `**Cheapest listing found (${/cargurus/i.test(low.site) ? 'CarGurus' : low.site.replace(/^.*\bCars\.com.*/, 'Cars.com')}):** ${low.b}. [${low.link ? 'View this listing' : 'Check source results'}](${low.link || low.source}).${/ship|deliver/i.test(topic) ? ' Shipping to you is not confirmed on the listing; ask the dealer.' : ''}\n\n`;
    }
  }
  const flight = direct.find(d => d.title === 'Google Flights search');
  if (flight) linked = flightResults(topic, linked, flight.url);
  const isCar = !!carAsked(topic);
  if (!flight && !isCar && !/\b(jobs?|internships?)\b/i.test(topic)) linked = await linkItems(topic, linked, used, results.flat(), o);
  // Car listings are matched by price; anything else priced and still without a link points at the page it came from.
  linked = cheapest + linkListings(linked, isCar ? used.flatMap((u) => linksFor(topic, u.listingLinks)) : [], isCar || direct.length || SHOPPING.test(topic) ? used.map((u) => u.url) : []);
  if (listingPlan(topic)) {
    linked = linked.replaceAll('[See it on this page]', '[Source, not a verified listing]');
    if (isCar && !matches.length) {
      linked = '**Individual vehicle listings could not be verified.**\n\n' + linked
        .replaceAll('[View this listing]', '[Check vehicle details]')
        .replaceAll('Cheapest listing found', 'Unverified price')
        .replaceAll('Listings at this price', 'Possible matches');
    }
  }
  // Said in code, not left to the model: without the live listing, "cheapest" is only the cheapest found elsewhere.
  const missed = missedLive.length ? `**Note:** ${missedLive.join(' and ')} could not be read this time (the site blocked the request or did not load).${instead} This may not be the cheapest available.\n\n` : '';
  return { output: `${missed}${linked}${postings}\n\n## Sources\n\n${list}`, sources: used };
}
