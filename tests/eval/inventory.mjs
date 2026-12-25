// Public fixtures only. Never print response bodies, headers, query strings or credentials.
import {readPageIsolated} from '../../dist-service/researchAgent.js';
import {withShoppingSession,closeHeadless} from '../../dist-service/headlessBrowser.js';
import {exactOffers,detailKind} from '../../dist-service/offerEvidence.js';
process.env.TABHAUS_INVENTORY_AUDIT="1";
const urls=[
'https://www.target.com/s?searchTerm=adult+bike+helmet',
'https://www.target.com/p/bell-reflex-cycling-adult-bike-helmet/-/A-91864918',
'https://www.target.com/p/bell-chicane-adult-bike-helmet/-/A-53580520',
'https://www.target.com/p/ap2022-true-wireless-bluetooth-headphones/-/A-85978609',
'https://www.reebok.com/products/reebok-mens-cityride-2-running-shoes-navy-white-blue-160087',
'https://www.abt.com/Apple-AirPods-Pro-3-Noise-Cancelling-Earbuds-with-Live-Translating-and-MagSafe-Charging-MFHP4LLA/p/231309.html'
];
const verified=new Map();
try {
  await withShoppingSession(async()=>{
    for (const [index,url] of urls.entries()) {
      if (process.env.TABHAUS_SHOW_RESEARCH && !detailKind(url)) continue;
      const page=await readPageIsolated(url,AbortSignal.timeout(50000),undefined,undefined,detailKind(url)?'product':'listing');
      const offers=page?.offers || [];
      if (page && [1,2].includes(index)) {
        const matched=exactOffers('adult bicycle helmet',page.url,offers,['adult','bicycle','helmet']);
        if (matched.length && new URL(page.url).origin===new URL(url).origin) {
          verified.set(page.url,matched[0]);
          console.log('Tabhaus verified',page.url,matched.map(o=>[o.price,o.currency,o.availability,o.shipping?'shipping':'stock']));
        }
      }
      console.log('Inventory audit', index, new URL(url).hostname, JSON.stringify({
        read:!!page, links:page?.detailUrls?.length, offers:offers.length,
        priced:offers.filter(o=>o.price && o.currency==='USD').length,
        stocked:offers.filter(o=>o.availability==='InStock').length,
        verified:page && exactOffers('in stock',page.url,offers,[['helmet'],['helmet'],['helmet'],['headphones'],['running','shoes'],['airpods']][index]).length
      }));
    }
  });
} finally { await closeHeadless(); }

if (verified.size) {
  const {offerAnswer}=await import('../../dist-service/researchAgent.js');
  console.log(offerAnswer('adult bicycle helmet', [...verified.values()]));
}
if (process.env.AB_VERIFY_TARGET && verified.size!==2) throw Error('Both live helmet pages must verify price and availability');
