import { withinBudget, productMatches } from './listingIntent';
export interface Offer {
  name: string;
  url: string;
  price?: string;
  size?: string;
  availability?: string;
  shipping?: boolean;
  condition?: string;
  currency?: string;
  sku?: string;
  city?: string;
  state?: string;
  beds?: string;
  rental?: boolean;
  estimatedMonthly?: string;
  stars?: string;
  variantGroup?: number;
}

export function webAddress(raw: string, base?: string): string {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== 'https:' || u.username || u.password || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
        /\.(local|internal|localhost)$/i.test(u.hostname) || /[\s<>]/.test(raw)) return '';
    return u.href;
  } catch { return ''; }
}

// Keep one offer per variant. Never borrow a sibling's price, stock or size.
export function offersFromJson(blocks: string[], base: string, discovered?: string[]): Offer[] {
  const out: Offer[] = [];
  const str = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 200) : '';
  const list = (x: unknown) => Array.isArray(x) ? x : x ? [x] : [];
  let budget = 500;
  const groups = new Map<object,number>();
  const types = (x:any):string[] => list(x?.['@type']).map(v=>str(v).replace(/^https?:\/\/schema\.org\//i,''));
  function visit(x: any, depth: number, parent?: any) {
    if (!x || typeof x !== 'object' || depth > 6 || --budget < 0 || out.length >= 80) return;
    for (const child of [x['@graph'], x.hasVariant, x.itemListElement, x.item, x.mainEntity]) {
      for (const v of list(child).slice(0, 80)) visit(v, depth + 1, child === x.hasVariant ? x : undefined);
    }
    // ListItem often has only a URL, so keep it for discovery, never as price evidence.
    if (x['@type']==='ListItem') {
      const target = x.url || (typeof x.item==='string' ? x.item : x.item?.url || x.item?.['@id']);
      const url = typeof target==='string' && webAddress(target,base);
      if (url && detailKind(url)) discovered?.push(url);
      return;
    }
    if (!types(x).some(t=>/^(Product|IndividualProduct|Car|Vehicle|Hotel|Apartment|Accommodation|SingleFamilyResidence|VacationRental|RealEstateListing)$/i.test(t))) return;
    const name = str(x.name || x.address?.streetAddress || parent?.name);
    const raw = list(x.offers || {}).slice(0,20);
    const offers = raw.flatMap(o=>types(o).includes('AggregateOffer') && o.offers ? list(o.offers).slice(0,20) : [o]);
    for (const o of offers) {
      if (!o || !name || out.length >= 80) continue;
      const until=str(o.priceValidUntil);
      if (/^\d{4}-\d{2}-\d{2}$/.test(until) && until<new Date().toISOString().slice(0,10)) continue;
      const target = str(o.url || x.url || parent?.url);
      // A fragment identifies the product on this page, never a list sibling.
      const id = typeof x['@id']==='string' ? webAddress(x['@id'],base) : '';
      const samePage = id && id.split('#')[0]===base.split('#')[0];
      if (!target && (!detailKind(base) || (depth > 0 && !samePage))) continue;
      const url = webAddress(target || base, base);
      if (!url) continue;
      const spec = list(o.priceSpecification).find(v=>v?.price != null);
      const rental = /LeaseOut|Rent/i.test(str(o.businessFunction)) || /month|MON\b/i.test(str(spec?.unitText || spec?.unitCode));
      if (parent && !groups.has(parent)) groups.set(parent,groups.size+1);
      out.push({ name, url, rental, variantGroup:groups.get(parent), price: str(o.price ?? spec?.price), currency: str(o.priceCurrency || spec?.priceCurrency), sku: str(x.sku),
        availability: str(o.availability).trim().replace(/\/$/,'').split('/').pop(), condition: str(o.itemCondition || x.itemCondition).split('/').pop(),
        size: str(x.size?.name || x.size || o.size?.name || o.size).trim().replace(/^US\s+(\d+(?:\.\d+)?)$/i,'$1'), city: str(x.address?.addressLocality), state: str(x.address?.addressRegion),
        beds: str(x.numberOfBedrooms?.value ?? x.numberOfBedrooms), stars: str(x.starRating?.ratingValue) });
    }
  }
  for (const block of blocks.slice(0, 20)) {
    if (block.length > 200000) continue;
    try { for (const root of list(JSON.parse(block)).slice(0, 80)) visit(root, 0); } catch { /* malformed publisher data */ }
  }
  return out;
}

export const dollars = (s = '') => /^\$?\s*\d[\d,]*(?:\.\d{1,2})?$/.test(s.trim()) ? Number(s.replace(/[$,\s]/g, '')) : NaN;
export function placeMatches(topic: string, offer: Offer): boolean {
  if (!/\b(apartments?|rent(?:al)?s?|hotels?)\b/i.test(topic)) return true;
  const city = /\b(?:in|near)\s+(?:downtown\s+)?([a-z]+(?:\s+[a-z]+){0,3}?)(?=,|[?.!]|\s+(?:for|right|with|under|on|at|from|today)\b|$)/i.exec(topic)?.[1];
  if (!city) return true;
  const words = (x: string) => ' ' + x.toLowerCase().replace(/[^a-z]+/g, ' ').trim() + ' ';
  const path = words(new URL(offer.url).pathname);
  const region = /,\s*([A-Z]{2})\b/.exec(topic)?.[1];
  if (region && (offer.state ? words(offer.state) !== words(region) : !path.includes(words(region)))) return false;
  if (offer.city && words(offer.city) !== words(city)) return false;
  if (/\/homedetails\//i.test(offer.url) && !path.includes(words(city))) return false;
  return !!offer.city || path.includes(words(city)) || words(offer.name).includes(words(city));
}

export function fitsOffer(topic: string, price: string | undefined, x: Offer): boolean {
  if (!webAddress(x.url) || !placeMatches(topic, x)) return false;
  if (x.availability && !/^(InStock|LimitedAvailability)$/i.test(x.availability)) return false;
  if (x.currency && x.currency !== 'USD' && (price?.includes('$') || topic.includes('$'))) return false;
  const value = dollars(x.price);
  if (price && (!Number.isFinite(value) || dollars(price) !== value)) return false;
  if (!withinBudget(topic,value)) return false;
  const size = /\bsize\s+(\w+(?:\.\d+)?)/i.exec(topic)?.[1];
  if (size && (x.size?.toLowerCase() !== size.toLowerCase() || !x.availability)) return false;
  const pack = /\b(\d+)[ -]?(?:pack|count|ct)\b/i;
  if (pack.test(topic) && pack.exec(topic)?.[1] !== pack.exec(x.name)?.[1]) return false;
  if (/\bnew\b/i.test(topic) && !/\b(apartments?|rent|hotels?)\b/i.test(topic) && !/^(new|newcondition)$/i.test(x.condition || '') && !/\bnew\b/i.test(x.name)) return false;
  if (!/\b(used|refurbished|renewed)\b/i.test(topic) && /used|refurbished|renewed/i.test(x.name + ' ' + x.condition)) return false;
  const beds = /\b(\d+)[ -]?(?:bedroom|br)/i.exec(topic)?.[1];
  if (beds && beds !== (x.beds || /\b(\d+)[ -]?(?:bedroom|br|bd)/i.exec(x.name)?.[1])) return false;
  const stars = /\b(\d)[ -]?star/i.exec(topic)?.[1];
  return !stars || Number(x.stars) >= Number(stars);
}

// Detail-page paths only. A search page or an affiliate redirect is not a listing.
export function detailKind(raw: string) {
  if (!webAddress(raw)) return '';
  const {pathname:p,hostname:h} = new URL(raw);
  if (/\/(search|reviews?|guides?|category|compare|deals)(\/|$)/i.test(p)) return '';
  if (/^(?:www\.)?carmax\.com$/.test(h) && /^\/car\/\d{6,10}\/?$/.test(p)) return 'car';
  if (/\/(vehicledetail|vehicle|vdp|cars-for-sale\/(?:vehicle|all-cars\/vehicle))\/[\w-]{5,}/i.test(p)) return 'car';
  if (/(^|\.)craigslist\.org$/.test(h) && /^\/view\/d\/[\w-]+\/[\w-]{12,}\/?$/i.test(p)) return 'rent';
  if (/(^|\.)realtor\.com$/.test(h) && /^\/rentals\/details\/[^/]+_M[\d-]+\/?$/i.test(p)) return 'rent';
  if (/(^|\.)apple\.com$/.test(h) && /^\/shop\/buy-airpods\/airpods-pro(?:-[\w-]+)?\/?$/i.test(p)) return 'product';
  if (/(^|\.)rent\.com$/.test(h) && /\/[^/]+-(?:4|lc)[.-]\d+\/?$/i.test(p)) return 'rent';
  if (/\/homedetails\/[^/]+\/\d+_zpid|\/apa\/d\/.+\/\d+\.html|\/apartments\/.+\/[\w-]{5,}/i.test(p) ||
      (/(^|\.)apartments\.com$/.test(h) && /^\/[^/]+\/[a-z0-9]{6,}\/?$/i.test(p))) return 'rent';
  if (/\/(dp|ip|p|t|pd|product|products|sku|itm|gp\/product)\/[^/]+|\/site\/.+\/\d+\.p|\/prd\/.+|\/product-detail\/.+/i.test(p)) return 'product';
  return '';
}

export function airpodsAccessory(name:string) {
  return /\b(?:accessor(?:y|ies)|replacement|covers?|protective|skin|ear tips?|single earbud|left only|right only|case only|case for|charging case for|airpods pro(?: \d+)? (?:charging )?cases?)\b/i.test(name);
}

export function exactOffers(topic: string, url: string, offers: Offer[], terms?:string[]): Offer[] {
  const kind = detailKind(url);
  if (!kind) return [];
  const path = (s:string) => new URL(s).origin + new URL(s).pathname.replace(/\/$/, '');
  const own = offers.filter(x => webAddress(x.url) && path(x.url) === path(url));
  const valid = own.filter(x => {
    if (!(dollars(x.price) > 0) || x.currency !== 'USD' || !fitsOffer(topic, x.price, x)) return false;
    if (kind === 'rent') return !!x.city && !!x.beds && /\brent(?:al)?\b/i.test(topic) && !!x.rental;
    if (kind !== 'product' || !/^(InStock|LimitedAvailability)$/i.test(x.availability || '')) return false;
    if (terms) return productMatches(terms,x.name);
    if (/\bairpods pro\b/i.test(topic)) {
      if (!/\bairpods pro\b/i.test(x.name) || airpodsAccessory(x.name) || /renewed|refurbished/i.test(x.name)) return false;
      if (!/\bbundle\b/i.test(topic) && /\bbundle\b|accessory kit/i.test(x.name)) return false;
      const gen = /airpods pro\s+(\d+)/i.exec(topic)?.[1];
      return (!gen || gen === /airpods pro\s+(\d+)/i.exec(x.name)?.[1]) && /^(New|NewCondition)$/i.test(x.condition || '');
    }
    return /\brunning shoes\b/i.test(topic) && /\brunning\b/i.test(x.name) && /\bshoes?\b/i.test(x.name)
      && (!/\bmen['’]?s\b/i.test(topic) || /\bmen['’]?s\b/i.test(x.name)) && !/kids|youth|women['’]?s/i.test(x.name);
  });
  // A single product page can host multiple explicit size variants.
  // Keep contradictory offers for the requested size ambiguous.
  return valid.filter(x => !own.some(y=>y.url===x.url &&
    !(x.variantGroup && x.variantGroup===y.variantGroup && x.size && y.size && x.size!==y.size && /\bsize\s+\d/i.test(topic)) &&
    (!valid.includes(y) || y.price!==x.price || y.size!==x.size || y.name!==x.name)));
}

// Match the storefront's explicit size selector to a structured Offer by variant ID.
// Read only the option fields. Never evaluate publisher JavaScript or infer sizes from SKUs.
export function bindStoreSizes(page:string, offers:Offer[], scripts:string[]):void {
  if (!webAddress(page)) return;
  const root=new URL(page);
  if (root.hostname!=='www.reebok.com' || !root.pathname.startsWith('/products/')) return;
  const sizes=new Map<string,Set<string>>();
  for (const script of scripts.slice(0,4)) {
    if (script.length>100000) continue;
    for (const m of script.matchAll(/\bid:\s*"(\d{6,22})",\s*selectedOptions:\s*\[([^\]]{1,1500})\]/g)) {
      for (const option of m[2].matchAll(/\bname:\s*"Size",\s*value:\s*"(\d{1,2}(?:\.5)?)"/g)) {
        if (!sizes.has(m[1])) sizes.set(m[1],new Set());
        sizes.get(m[1])!.add(option[1]);
      }
    }
  }
  for (const offer of offers) {
    if (!webAddress(offer.url)) continue;
    const u=new URL(offer.url);
    if (u.origin!==root.origin || u.pathname!==root.pathname || u.searchParams.getAll('variant').length!==1) continue;
    const values=sizes.get(u.searchParams.get('variant')!);
    if (values?.size===1 && !offer.size) offer.size=[...values][0];
    else if (values && (values.size!==1 || !values.has(offer.size || ''))) offer.size='';
  }
}

// A search card price is a scheduling hint only. Never put it in the answer.
export function comparisonQueue(urls:string[], hints:Map<string,number>, perHost=12, maximum=36, uncertain=new Set<string>()) {
  const groups=new Map<string,string[]>();
  const rank=(a:string,b:string)=>Number(uncertain.has(a))-Number(uncertain.has(b)) || (hints.get(a)??Infinity)-(hints.get(b)??Infinity) || a.localeCompare(b);
  for(const url of [...new Set(urls)].sort(rank)) {
    const host=new URL(url).hostname.replace(/^www\./,'');
    if(!groups.has(host)) groups.set(host,[]);
    groups.get(host)!.push(url);
  }
  const queue:string[]=[];
  for(let i=0;i<perHost && queue.length<maximum;i++){
    const round=[...groups.values()].map(g=>g[i]).filter(Boolean).sort(rank);
    if(!round.length) break;
    queue.push(...round.slice(0,maximum-queue.length));
  }
  return queue;
}

export function rankedOffers(offers:Offer[]){
  const unique=new Map<string,Offer>();
  const conflicts=new Set<string>();
  for(const x of offers){
    if(!(dollars(x.price)>0)) continue;
    const prev=unique.get(x.url);
    if(prev && dollars(prev.price)!==dollars(x.price)) conflicts.add(x.url);
    if(!prev || x.name.localeCompare(prev.name)<0) unique.set(x.url,x);
  }
  return [...unique.values()].filter(x=>!conflicts.has(x.url))
    .sort((a,b)=>dollars(a.price)-dollars(b.price) || a.url.localeCompare(b.url));
}

export interface StockPanel {
  name:string; prices:string[]; status:string; condition:string; enabled:boolean; blocked?:boolean; shipping?:string; amounts?:string[];
}
export function visibleOffer(url:string,p?:StockPanel):Offer[] {
  if (!p?.enabled || !p.name || detailKind(url)!=='product' || !/^(?:in stock|available for shipping)$/i.test(p.status.trim())) return [];
  const amounts=new Set(p.prices.map(v=>/^\$[\d,]+(?:\.\d{2})?$/.test(v.trim()) ? dollars(v) : NaN));
  if(amounts.size!==1 || !([...amounts][0]>0)) return [];
  return [{url,name:p.name,availability:'InStock',condition:p.condition,price:String([...amounts][0]),currency:'USD'}];
}

// Only a retailer's own listing may fill a blank detail page. Keep query
// parameters because two variants can share a path.
export function listingEvidence(url:string,title:string,terms:string[],pages:{url:string,offers?:Offer[]}[]) {
  if (detailKind(url)!=='product' || !productMatches(terms,title)) return [];
  const key=(s:string)=>s.split('#')[0];
  const rows=pages.filter(p=>webAddress(p.url) && !detailKind(p.url) && new URL(p.url).origin===new URL(url).origin)
    .flatMap(p=>p.offers || []).filter(o=>key(o.url)===key(url));
  if (!rows.length || rows.some(o=>!productMatches(terms,o.name) || o.currency!=='USD' ||
    !(dollars(o.price)>0) || dollars(o.price)!==dollars(rows[0].price) || o.availability!==rows[0].availability ||
    o.condition!==rows[0].condition || o.size!==rows[0].size || o.sku!==rows[0].sku || o.name!==rows[0].name)) return [];
  return [rows[0]];
}

// A dated, selected shipping method is evidence for shipping only. Pickup
// and delivery controls can have different availability for the same SKU.
export function shippingOffer(url:string,p?:StockPanel):Offer[] {
  if (!p?.shipping || !p.enabled || p.blocked || (p.status && !/^(in stock|available for shipping)$/i.test(p.status))) return [];
  if (!/^shipping\s+(?:arrives?|get it|delivers?|ships?)\s+(?:by\s+|on\s+)?(?:today|tomorrow|(?:[a-z]{3,9},?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})(?:,? selected)?$/i.test(p.shipping)) return [];
  const amounts=p.amounts || [];
  const sale=/^(\$\d+(?:\.\d{2})?)\s+(?:reg\.?|was|regular price)\s+(\$\d+(?:\.\d{2})?)$/i.exec(amounts[0] || '');
  const discount=/^\$(\d+(?:\.\d{2})?)\s+off$/i.exec(amounts[1] || '');
  const current=sale && dollars(sale[1])<dollars(sale[2]) && (amounts.length===1 ||
    (amounts.length===2 && discount && Math.round((dollars(sale[2])-dollars(sale[1]))*100)===Math.round(dollars(discount[1])*100)));
  const prices=[...p.prices,...(current && sale ? [sale[1]] : amounts)];
  return visibleOffer(url,{...p,prices,status:'available for shipping'}).map(o=>({...o,shipping:true}));
}
