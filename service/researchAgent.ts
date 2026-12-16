import { askRole, askRoleJson, type RoutingSettings } from './modelRouter';
import { safeExecute } from './agentVisuals';
import { HUMAN_CHECK, scrubUntrusted, sleep, UNTRUSTED_NOTE, type LogLevel } from './agentContext';
import { safeHttpUrl } from './browserLoop';
import { withIsolatedPage } from './headlessBrowser';

export interface ResearchSource {
  title: string;
  url: string;
  text: string;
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
  /** Each listing card's price and its own page, as "$12,345 -> address", read from the page's links. */
  listingLinks?: string[];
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
async function searchInWindow(url: string, signal: AbortSignal): Promise<SearchHit[]> {
  if (signal.aborted) return [];
  return withIsolatedPage(UA, async (tab) => {
    await Promise.race([tab.loadURL(url), sleep(12_000, signal)]);
    for (let i = 0; i < 8 && !signal.aborted && !tab.isDestroyed(); i++) {
      const raw = (await safeExecute<SearchHit[]>(tab, `Array.from(document.querySelectorAll('a[data-testid="result-title-a"], li.b_algo h2 a, a.result__a')).map((a) => ({ title: a.innerText.trim(), url: a.href }))`, 3000)) ?? [];
      const hits = parseSearchHtml(raw.map((h) => `<a class="result__a" href="${h.url.replace(/&/g, '&amp;').replace(/"/g, '%22')}">${h.title.replace(/</g, '&lt;')}</a>`).join(''));
      if (hits.length) return hits;
      await sleep(600, signal);
    }
    return [];
  }).catch(() => []);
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

/** The car a question wants to buy: "cheapest 2024 Cadillac Escalade". */
function carAsked(q: string): Car | null {
  const car = new RegExp(`\\b((?:19|20)\\d{2})\\s+(${MAKES})\\s+([a-z0-9][a-z0-9-]*)(?:\\s+([a-z0-9][a-z0-9-]*))?`, 'i').exec(q);
  if (!car || !LISTINGS.test(q)) return null;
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
      about: `Live Google Flights results for "${q.slice(0, 200)}"${day ? `, departing ${day}` : ''}. Every fare on it is for that route and date.`,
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

/** Reads one page in a throwaway, windowless browser context that has none of the user's cookies or logins. */
export async function readPageIsolated(url: string, signal: AbortSignal, ready?: RegExp): Promise<ResearchSource | null> {
  if (signal.aborted || !safeHttpUrl(url)) return null;
  return withIsolatedPage(UA, async (tab) => {
    const onAbort = () => void tab.close();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await Promise.race([tab.loadURL(url), sleep(14_000, signal)]);
      if (tab.isDestroyed()) return null;
      const grab = () =>
        safeExecute<{ title: string; text: string; links: string; job: string; cardLinks: string[] }>(
          tab,
          `(() => {
            const root = (document.querySelector('article, main, [role="main"], #content') || document.body).cloneNode(true);
            root.querySelectorAll('script, style, nav, footer, aside, noscript, svg, form, [aria-hidden="true"]').forEach((e) => e.remove());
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
            const cardPrice = /\\$\\s?\\d{1,3}(,\\d{3})+(?!\\s*\\/\\s*mo)/;
            const cardLinks = Array.from(document.querySelectorAll('a[href]'))
              .filter((a) => /\\/(vehicledetail|vehicle|vdp|listing|listings|inventory)\\/[^?#]*\\d{4,}|[?&#](listing|listingId|vin)=\\w{4,}/i.test(a.href))
              .map((a) => {
                const href = a.href.replace(/#(?!listing=).*$/, '').slice(0, 300);
                if (cardSeen.has(href)) return '';
                let c = a;
                for (let k = 0; k < 8 && c.parentElement && !cardPrice.test(c.innerText || ''); k++) c = c.parentElement;
                const m = cardPrice.exec(c.innerText || '');
                if (!m) return '';
                cardSeen.add(href);
                return m[0].replace(/\\s/g, '') + ' -> ' + href;
              })
              .filter(Boolean)
              .slice(0, 60);
            return { title: document.title, text: lines.join('\\n').slice(0, 12000), links, job, cardLinks };
          })()`,
          4000
        );
      let page = await grab();
      // Search pages draw their results a few seconds after loading.
      for (let i = 0; ready && i < 12 && !signal.aborted && !tab.isDestroyed() && !(page && ready.test(page.text)); i++) {
        await sleep(1000, signal);
        page = (await grab()) ?? page;
      }
      if ((page?.text.length ?? 0) < 300) {
        await sleep(1500, signal);
        if (tab.isDestroyed()) return null;
        page = (await grab()) ?? page;
      }
      if (!page || page.text.length < 120) return null;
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
      return { title: page.title || url, url: tab.getURL() || url, text: scrubUntrusted(head + page.text).text, links: page.links ? scrubUntrusted(page.links).text : undefined, job, listingLinks: (page.cardLinks ?? []).filter((l) => !!safeHttpUrl(l.split(' -> ')[1] ?? '')) };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }).catch(() => null);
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

/** A listing's own page, found by its price among the page's listing cards: "" when none or several prices match. */
export function listingLink(block: string, links: string[] | undefined): string {
  const price = /\$\s?(\d{1,3}(?:,\d{3})+)/.exec(block)?.[1];
  if (!price || !links?.length) return '';
  const hits = [...new Set(links.filter((l) => l.split(' -> ')[0] === `$${price}`).map((l) => l.split(' -> ')[1]))];
  return hits.length === 1 ? hits[0] : '';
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

export async function runResearch(goal: string, o: ResearchOptions): Promise<{ output: string; sources: ResearchSource[] }> {
  const topic = stripQuestion(goal) || goal;
  o.progress('Planning searches');
  let queries: string[] = [];
  try {
    const plan = await askRoleJson<{ queries: string[] }>(
      'planner',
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
  const each = namedItems(topic);
  const asked = each.length ? attributesAsked(topic) : '';
  queries = each.length
    ? [...each.map((n) => `${n} ${asked}`.trim().slice(0, 100)), ...queries].slice(0, Math.max(4, each.length))
    : [...new Set([topic.slice(0, 120), ...queries])].slice(0, 4);

  o.progress(`Searching ${queries.length} queries in parallel`);
  o.log('action', `Searching: ${queries.map((q) => `"${q}"`).join(', ')}`);
  const results = await Promise.all(queries.map((q) => webSearch(q, o.signal).catch(() => [] as SearchHit[])));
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
    let page = await readPageIsolated(hit.url, o.signal, live ? /\$\s?\d/ : undefined).catch(() => null);
    // "Just a moment..." and other human checks are not the site's content.
    if (page && isBlockedPage(page)) {
      o.log('warn', `${new URL(hit.url).hostname} showed a human check, so it was skipped`);
      page = null;
    }
    // A live search without a single price did not load (an error page, an empty shell).
    if (page && live && !/\$\s?\d/.test(page.text)) page = null;
    if (page) o.log('action', `Read: ${page.title.slice(0, 70)}`);
    else if (live) missedLive.push(hit.title.replace(/:\s*/, ' (').replace(/, cheapest first$/, '') + ')');
    return page ? ({ ...page, title: page.title || hit.title, about: live ? hit.about : undefined, priceFirst: live && hit.priceFirst } as ResearchSource) : null;
  });
  if (o.signal.aborted) throw new Error('Aborted');
  const readable = pages.filter((p): p is ResearchSource => p !== null);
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
      const withLink = (b: string) => (listingLink(b, s.listingLinks) ? `${b}, link ${listingLink(b, s.listingLinks)}` : b);
      if (s.cards?.length) facts = [...s.cards.map((b) => `Listing: ${withLink(b)}`), ...facts].slice(0, 14);
      if (s.priceFirst) facts = [...listingBlocks(s.text).map((b, j) => `Listing ${j + 1} in the page's order: ${withLink(b)}`), ...facts].slice(0, 14);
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
        content: `Answer the question in clear markdown using only the numbered notes. Start with the direct answer. If the question asks for the cheapest, lowest or best option, name that one option first with its price and where it is listed, then a few runners-up. Only use prices for the date, place, year and model the question asks about; never give a price for a different date or model as the answer, and say so plainly if the notes have none that match. Use one set of units (°F, miles and dollars for US places) and convert or drop figures in others. Give the number of reviews behind a rating; one from only a handful of reviews is weak evidence. If nothing in the notes meets every condition, still give the closest match first and say plainly which condition it misses, instead of answering with nothing. When the question allows shipping or delivery, a listing anywhere in the country counts unless the notes say it cannot be shipped. A price quoted while the market is open, or for today before 4 PM Eastern, is not a close; for "the latest close" give the last full trading day's close. "Posted in the last week" means dated within 7 days before NOW; dates in brackets after "ago" are worked out for you. A posting whose "Checked by code" line says yes for time, level and place fits the request: list it first, with its link. A page marked "(posting)" is the job or listing itself: trust its date, level and location over a search page's, and put postings that meet every condition first, each with its link. For a figure that changes over time (a valuation, a price, a headcount), give the most recent dated one and its date. For a company whose shares trade publicly, its latest valuation is today's market cap, not an old funding round. When the question asks for links or where to apply, give each item's address from the notes as a markdown link. When a listing in the notes has a link, give it as a markdown link beside that listing. Never pass over a cheaper listing only because the notes do not mention shipping. Compare listings by their own price; give any shipping or delivery fee separately rather than adding it to one listing only. A page marked as a live search is the most reliable source for prices on its date or model. When the question asks for a list (ingredients, steps), give the whole list from one source; if the notes only have part of it, say so. Put the source number in brackets like [1] after every fact. If the notes do not answer the question, say so plainly. Say what they leave open, and point out where sources disagree. Do not add a sources list. ${UNTRUSTED_NOTE}`,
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
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t: string, u: string) => (allowed.has(u) ? m : t))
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
  const listed = used.flatMap((u) => (u.cards ?? (u.priceFirst ? listingBlocks(u.text) : [])).map((b) => ({ b, site: u.title.split(':')[0], link: listingLink(b, u.listingLinks) || u.url })));
  const priceOf = (t: string) => Number(/\$\s?([\d,]+)/.exec(t)?.[1]?.replace(/,/g, '') ?? NaN);
  const inState = stateOnly(topic);
  const local = inState ? listed.filter((x) => new RegExp(`,\\s*${STATE_ABBR[inState]}\\b`).test(x.b)) : listed;
  if (local.length) {
    const low = local.reduce((a, c) => (priceOf(c.b) < priceOf(a.b) ? c : a));
    const first = priceOf(linked);
    if (!Number.isNaN(priceOf(low.b)) && (Number.isNaN(first) || priceOf(low.b) < first)) {
      cheapest = `**Cheapest listing found (${/cargurus/i.test(low.site) ? 'CarGurus' : low.site.replace(/^.*\bCars\.com.*/, 'Cars.com')}):** ${low.b}. [View this listing](${low.link}).${/ship|deliver/i.test(topic) ? ' Shipping to you is not confirmed on the listing; ask the dealer.' : ''}\n\n`;
    }
  }
  linked = cheapest + linked;
  // Said in code, not left to the model: without the live listing, "cheapest" is only the cheapest found elsewhere.
  const missed = missedLive.length ? `**Note:** ${missedLive.join(' and ')} could not be read this time (the site blocked the request or did not load).${instead} This may not be the cheapest available.\n\n` : '';
  return { output: `${missed}${linked}${postings}\n\n## Sources\n\n${list}`, sources: used };
}
