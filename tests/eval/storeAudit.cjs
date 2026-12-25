// Require search -> observed link -> same-tab product navigation -> matching
// price and inventory. All inputs are scoped to this one task.
function storeAudit(trace, path, rows) {
  const discovered=new Set(), prices=new Map(), repeated=new Set();
  const seen=new Set();
  for(const destination of path) {
    if(seen.has(destination)) repeated.add(destination);
    seen.add(destination);
  }
  for(const line of trace.split('\n')) {
    const [kind,source,payload]=line.trim().split(' ');
    if(kind==='STORE_LINKS' && payload) {
      const start=path.indexOf(source);
      if(start<0) continue;
      for(const link of payload.split(',')) if(path.indexOf(link)>start) discovered.add(link);
    }
    if(kind==='STORE_STOCK' && discovered.has(source)) {
      if(!prices.has(source)) prices.set(source,new Set());
      prices.get(source).add(Number(payload));
    }
  }
  const unique=new Set(rows.map(r=>r.key));
  const ok=rows.length>0 && unique.size===rows.length && rows.every(({key,cents})=>
    !repeated.has(key) && prices.get(key)?.size===1 && prices.get(key).has(cents));
  return {ok,discovered:discovered.size,stocked:prices.size,duplicateAnswers:rows.length-unique.size};
}
module.exports={storeAudit};
