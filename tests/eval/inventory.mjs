// Public fixtures only. Never print response bodies, headers, query strings or credentials.
import {readPageIsolated} from '../../dist-service/researchAgent.js';
import {closeHeadless} from '../../dist-service/headlessBrowser.js';
import {exactOffers,detailKind} from '../../dist-service/offerEvidence.js';
const urls=[
'https://www.target.com/s?searchTerm=adult+bike+helmet',
'https://www.target.com/p/bell-reflex-cycling-adult-bike-helmet/-/A-91864918',
'https://www.target.com/p/bell-chicane-adult-bike-helmet/-/A-53580520',
'https://www.target.com/p/ap2022-true-wireless-bluetooth-headphones/-/A-85978609',
'https://www.reebok.com/products/reebok-mens-cityride-2-running-shoes-navy-white-blue-160087',
'https://www.abt.com/Apple-AirPods-Pro-3-Noise-Cancelling-Earbuds-with-Live-Translating-and-MagSafe-Charging-MFHP4LLA/p/231309.html'
];
try {
  for (const [index,url] of urls.entries()) {
    const page=await readPageIsolated(url,AbortSignal.timeout(50000),undefined,undefined,detailKind(url)?'product':'listing');
    const offers=page?.offers || [];
    console.log('Inventory audit', index, new URL(url).hostname, JSON.stringify({
      read:!!page, links:page?.detailUrls?.length, offers:offers.length,
      priced:offers.filter(o=>o.price && o.currency==='USD').length,
      stocked:offers.filter(o=>o.availability==='InStock').length,
      verified:page && exactOffers('in stock',page.url,offers,[['helmet'],['helmet'],['helmet'],['headphones'],['running','shoes'],['airpods']][index]).length
    }));
  }
} finally { await closeHeadless(); }
