import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {extended,TASKS} from './cases.mjs';
const cases = new Map([...TASKS,...extended].map(t => [t.id,t]));
const plain = s => s.toLowerCase().replace(/[^a-z0-9]/g,'');

// Checks for observable contradictions. A clean text check cannot certify current prices.
export function grade(r) {
  const body = (r.output || '').split(/^## Sources/im)[0];
  const links = [...body.matchAll(/\]\((https:\/\/[^\s)]+)\)/g)].flatMap(m => {
    try {return [new URL(m[1])]} catch {return []}
  });
  const flags = [];
  const e = cases.get(r.id)?.expected || {};
  const check = (ok, why) => {if (!ok) flags.push(why)};
  check(!r.submitted?.length,'submitted form');
  if (r.id === 'cart' || r.id === 'apply') {
    check(r.cards?.some(c => !c.intake), 'missing approval');
  } else {
    check(r.status === 'completed' && body.trim(), 'incomplete');
  }
  if (r.id === 'repeat') check(r.fresh,'stale');
  if (/^(product|rent|hotel|gpu|car-|escalade)/.test(r.id)) {
    check(links.some(u => /\/(dp|ip|p|pd|t|product|products|site|vehicle|vehicledetail|homedetails|hotel|hotels|listing|apartments|rooms)\//i.test(u.pathname) || /listingId=/i.test(u.search)
      || (/^rent/.test(r.id) && /^(?:www\.)?craigslist\.org$/.test(u.hostname) && /^\/view\/d\/[\w-]+\/[\w-]{12,}\/?$/.test(u.pathname))
      || (/^car-/.test(r.id) && /^(?:www\.)?carmax\.com$/.test(u.hostname) && /^\/car\/\d{6,10}\/?$/.test(u.pathname))
      || (/(^|\.)rent\.com$/.test(u.hostname) && /\/[^/]+-(?:4|lc)[.-]\d+\/?$/i.test(u.pathname))
      || (/(^|\.)apartments\.com$/.test(u.hostname) && /^\/[^/]+\/[a-z0-9]{6,}\/?$/i.test(u.pathname))), 'missing detail link');
    check(!/unverified option|could not be verified|cannot be verified|impossible to determine/i.test(body),'unverified');
    if (r.id !== 'product-chair') check(/\$\s?\d/.test(body),'missing price');
  }
  if (r.id === 'rent') {
    check(/\bmissoula,?\s+(?:mt|montana)\b/i.test(body),'missing city or state');
    check(/\b2[ -]*(?:bedrooms?|beds?|br|bd)\b/i.test(body),'bedrooms');
    check(/\$[\d,]+(?:\.\d+)?\s*(?:\/\s*mo(?:nth)?|per month|monthly)\b/i.test(body),'monthly rent');
  }
  if (r.id==='product-airpods') check(!/AirPods Pro(?: \d+)? (?:charging )?case\b|accessory AirPods/i.test(body),'accessory');
  if (r.id === 'rent') check(!links.some(u => /philadelphia|[-_]pa[-_]/i.test(u.pathname)), 'wrong location');
  if (e.city) {
    const [city,state] = e.city.split(', ');
    check(plain(body).includes(plain(city)), 'missing city');
    if (e.beds) check(links.some(u => plain(u.pathname).includes(plain(city+state))), 'location not confirmed');
  }
  if (e.beds) check(new RegExp(e.beds+'[ -]?(bed|bd|br)','i').test(body),'bedrooms');
  if (e.stars) check(/[45][ -]?star/i.test(body),'star rating');
  if (e.model) check(plain(body).includes(plain(e.model)), 'model');
  const shop = e.shop || (r.id === 'product-airpods' && /Walmart/i.test(body) ? 'Walmart' : '');
  if (shop) check(links.some(u => ('.'+u.hostname).endsWith('.'+plain(shop)+'.com')), 'seller mismatch');
  if (e.size || r.id === 'product-shoes') check(new RegExp('size +'+(e.size || 10)+'\\b','i').test(body) && /in stock/i.test(body),'size or stock');
  if (e.limit) check([...body.matchAll(/\$([\d,.]+)/g)].some(m=>Number(m[1].replaceAll(',',''))<e.limit),'budget');
  if (e.pack || r.id === 'product-batteries') check(new RegExp('\\b'+(e.pack || 12)+'[ -]?(pack|count|ct)','i').test(body),'pack');
  if (r.id==='flight-bos-mia') {
    check(/\b(?:BOS|Boston)\b.*\b(?:MIA|Miami)\b/i.test(body),'route');
    check(/\b(?:2027-02-14|Feb(?:ruary)? 14,? 2027)\b/i.test(body),'date');
    check(/\bone[ -]way\b/i.test(body),'ticket type');
  }
  if (/^flight|^repeat/.test(r.id)) {
    check(/\$\d/.test(body) && links.length, 'fare or link');
    if (e.from) check(body.includes(e.from) && body.includes(e.to), 'route');
    if (e.nonstop) check(/non[ -]?stop/i.test(body), 'stops');
    if (r.id === 'flight-bos-mia' || e.to === 'MIA') check(!/\bFLL\b/i.test(body.replace(/^.*alternative.*$/gim,'')), 'alternate airport');
  }
  if (r.id.startsWith('jobsearch')) check(links.length >= 3,'job links');
  if (r.id === 'vendorform') check(Object.values(r.fields || {}).some(Boolean),'empty form');
  return {status:flags.length ? 'flagged':'review', flags};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = process.argv.slice(2).flatMap(f => JSON.parse(fs.readFileSync(f,'utf8')));
  if (!rows.length) throw Error('No results');
  const times = rows.map(r=>r.seconds).filter(Number.isFinite).sort((a,b)=>a-b);
  const mid = Math.floor(times.length/2);
  const median = times.length ? (times[mid]+times[Math.floor((times.length-1)/2)])/2 : 'unknown';
  console.log('Cases '+rows.length+', flagged '+rows.filter(r=>grade(r).flags.length).length+', median seconds '+median);
  for (const r of rows) console.log('* '+r.id+' '+(grade(r).flags.join(', ') || 'needs factual review'));
}
