// Loaded in the disposable test service only. Match pages without recording query strings.
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
function record(url){
  try {
    const u=new URL(url);
    if(u.protocol==='https:') console.log('LIVE_DOC',createHash('sha256').update(u.origin+u.pathname).digest('hex'));
  } catch {}
}
const launch=chromium.launch.bind(chromium);
chromium.launch=async (...args)=>{
  const b=await launch(...args),context=b.newContext.bind(b);
  b.newContext=async (...opts)=>{
    const ctx=await context(...opts);
    ctx.on('response',r=>{if(r.ok() && r.request().resourceType()==='document' && !r.fromServiceWorker()) record(r.url())});
    return ctx;
  };
  return b;
};
require('node:diagnostics_channel').channel('undici:request:headers').subscribe(({request,response})=>{
  if(response.statusCode===200 && request.method==='GET') record(request.origin+request.path);
});

// Observe the actual extension's DOM reads. Record only hashed links, prices
// and stock flags. Never supply a result to the service or rewrite a read.
const {ChromeTab}=require('../../dist-service/chromeTab.js');
const {storeKey,parseSearchHtml}=require('../../dist-service/researchAgent.js');
const {detailKind,offersFromJson,shippingOffer,visibleOffer,dollars}=require('../../dist-service/offerEvidence.js');
const hash=url=>createHash('sha256').update(storeKey(url)).digest('hex');
const execute=ChromeTab.prototype.executeJavaScript;
ChromeTab.prototype.executeJavaScript=async function(code){
  const value=await execute.call(this,code);
  try {
    const url=this.getURL();
    if (!storeKey(url)) return value;
    if (!detailKind(url)) {
      const links=Array.isArray(value?.hrefs) ? value.hrefs :
        Array.isArray(value) && code.includes('result-title-a') ?
          parseSearchHtml(value.map(h=>`<a class="result__a" href="${h.url}">${h.title}</a>`).join('')).map(h=>h.url) : [];
      const items=[...new Set(links.filter(u=>detailKind(u)==='product').map(hash))];
      if(items.length) console.log('STORE_LINKS',hash(url),items.join(','));
    } else if (detailKind(url)==='product' && Array.isArray(value?.blocks)) {
      const rows=[...offersFromJson(value.blocks,url),...shippingOffer(url,value.panel),...visibleOffer(url,value.panel)];
      for(const o of rows) if(storeKey(o.url)===storeKey(url) && o.currency==='USD' && dollars(o.price)>0 &&
        /^(InStock|LimitedAvailability)$/i.test(o.availability || '') && !/out of stock|sold out|unavailable/i.test(value.panel?.status || ''))
        console.log('STORE_STOCK',hash(url),Math.round(dollars(o.price)*100));
    }
  } catch { /* Missing evidence fails the audit without affecting the read. */ }
  return value;
};
