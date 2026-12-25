// Public fixtures only. Never print response bodies, headers, query strings or credentials.
import {chromium} from 'playwright';
const urls=[
'https://www.target.com/p/bell-reflex-cycling-adult-bike-helmet/-/A-91864918',
'https://www.target.com/p/bell-chicane-adult-bike-helmet/-/A-53580520',
'https://www.target.com/p/ap2022-true-wireless-bluetooth-headphones/-/A-85978609',
'https://www.reebok.com/products/reebok-mens-cityride-2-running-shoes-navy-white-blue-160087',
'https://www.abt.com/Apple-AirPods-Pro-3-Noise-Cancelling-Earbuds-with-Live-Translating-and-MagSafe-Charging-MFHP4LLA/p/231309.html'
];
const browser=await chromium.launch();
try{
for(const [index,url] of urls.entries()){
 const p=await browser.newPage({locale:'en-US'});
 const stats={}, fields=new Set();
 p.on('response',async r=>{
  if(!['xhr','fetch'].includes(r.request().resourceType()))return;
  const host=new URL(r.url()).hostname;
  if(!host.endsWith('.'+new URL(url).hostname.slice(4)))return;
  stats[r.status()]=(stats[r.status()]||0)+1;
  if(!r.ok() || !r.headers()['content-type']?.includes('json'))return;
  try{
   const body=await r.text();
   for(const m of body.matchAll(/"([a-z_]*(?:retail|stock|currency|condition|price|fulfillment|availability)[a-z_]*)"\s*:/ig)) fields.add(m[1]);
  }catch{}
 });
 await p.goto(url,{waitUntil:'domcontentloaded',timeout:30000}).catch(()=>{});
 await p.waitForTimeout(12000);
 console.log('Inventory audit',index,stats,[...fields].slice(0,35).join(','),await p.evaluate(()=>({
   heading:!!document.querySelector('h1'),ld:document.querySelectorAll('script[type="application/ld+json"]').length,
   amounts:document.body.innerText.match(/\$[\d,.]+/g)?.slice(0,5),signals:document.body.innerText.match(/in stock|out of stock|add to cart|condition: new|sold out|unavailable|access denied/ig)?.slice(0,8)
 })));
 await p.context().close();
}
}finally{await browser.close()}
