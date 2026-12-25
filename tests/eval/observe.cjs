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
