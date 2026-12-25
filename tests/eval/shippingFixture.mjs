// Separate synthetic DOM regression. No network requests or live scores.
import assert from 'node:assert/strict';
import {HeadlessTab,closeHeadless} from '../../dist-service/headlessBrowser.js';
import {readPageIsolated} from '../../dist-service/researchAgent.js';
const load=HeadlessTab.prototype.loadURL;
const url='https://shop.example/products/satchel';
try {
  HeadlessTab.prototype.loadURL=async function(address){
    await this.page.route(address,r=>r.fulfill({contentType:'text/html',body:`
      <main><section><h1>Canvas Satchel</h1>
      <div>$28.49 reg $30.49</div><div>$2 off</div>
      <button>Pickup</button>
      <button aria-label="Shipping Arrives by Fri, Jan 8" onclick="this.setAttribute('aria-pressed','true')">Shipping<br>Arrives by Fri, Jan 8</button>
      <div>Free shipping for orders over $50</div>
      <button>Add to cart</button></section>
      <script type="application/ld+json">{"@type":"Product","url":"/products/another","name":"Other bag","offers":{"price":"9.99","priceCurrency":"USD","availability":"InStock"}}</script>
      <section>Other bags $9.99<button>Add to cart</button></section><p>More information about this product and the return policy.</p></main>`}));
    await load.call(this,address);
  };
  const page=await readPageIsolated(url,AbortSignal.timeout(20000),undefined,undefined,'product');
  assert.equal(page?.offers?.length,2);
  assert.equal(page.offers[0].url,url);
  assert.equal(page.offers[0].shipping,true);
  assert.equal(page.offers[0].price,'28.49');
  console.log('Shipping fixture passed');
} finally {
  HeadlessTab.prototype.loadURL=load;
  await closeHeadless();
}
