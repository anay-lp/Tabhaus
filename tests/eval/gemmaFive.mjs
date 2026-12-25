import {readFileSync} from 'node:fs';
const shoppingRun=process.argv.includes('--shopping') || (process.env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).head_commit?.message?.startsWith('[shopping]'));
const wordingRun=process.argv.includes('--wording') || (process.env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).head_commit?.message?.startsWith('[wording]'));
// Only the parent process has access to the Google credential.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const key = process.env.GEMINI_API_KEY?.trim();
delete process.env.GEMINI_API_KEY;
if (wordingRun || process.env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).head_commit?.message?.startsWith('[inventory]')) {
  await import('./shippingFixture.mjs');
  if (!wordingRun) process.env.AB_VERIFY_TARGET='1';
  await import('./inventory.mjs');
  if (!wordingRun) process.exit(0);
}
if (!key) throw Error('Missing GEMINI_API_KEY');
const model = 'gemma-4-26b-a4b-it';
const token = randomUUID();
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
let next = 0, count = 0, blocked = false;
async function infer(body, attempts=5) {
  const prompt = body.messages.map(m => m.role + ': ' + (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n\n');
  const schema = body.response_format?.json_schema?.schema;
  const suffix = schema ? '\nReturn only JSON matching this schema: ' + JSON.stringify(schema) : '';
  // Stay below the local model client's timeout, including retry waits.
  const deadline=Date.now()+(attempts===8 ? 360000 : 165000);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (blocked || ++count > 120) throw Error('Diagnostic request limit reached');
    const at = Math.max(next,Date.now());
    next = at + 6500;
    await sleep(at - Date.now());
    const remaining=deadline-Date.now();
    if (remaining<1000) throw new DOMException('Retry window expired','TimeoutError');
    let r,data;
    try {
      r = await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(Math.min(60000,remaining)),
        headers:{'x-goog-api-key':key,'Content-Type':'application/json'},
        body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt+suffix}]}],
          generationConfig:{thinkingConfig:{thinkingLevel:'minimal'},temperature:body.temperature ?? 0.1,maxOutputTokens:Math.max(512,body.max_tokens || 1024)}})});
      data = await r.json().catch(err=>{
        if (r.ok) throw err;
        return {};
      });
    } catch (err) {
      if (attempt+1>=attempts || !(err.name==='TimeoutError' || ['ECONNRESET','ETIMEDOUT','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT'].includes(err.cause?.code))) throw err;
      console.log('Gemma request',count,'temporary transport failure, retrying');
      await sleep(Math.min(65000,5000*2**attempt));
      continue;
    }
    console.log('Gemma request',count,'HTTP',r.status,data.error?.status || data.candidates?.[0]?.finishReason || '');
    if (r.status===429) {
      const violations=data.error?.details?.flatMap(d=>d.violations || []) || [];
      const daily=violations.some(v=>/perday|per_day|daily/i.test(v.quotaId || ''));
      console.log(daily ? 'Daily quota exhausted' : 'Rate limited, daily limit not confirmed');
      if (daily) { blocked=true; throw Error('Gemma daily quota exhausted'); }
    }
    if (([502,503,504].includes(r.status) && attempt+1<attempts) || (r.status===429 && attempt<2)) {
      const retry = data.error?.details?.find(x=>x.retryDelay)?.retryDelay;
      const delay=1000*Math.max(parseFloat(retry)||0,Number(r.headers.get('retry-after'))||0,r.status===429 ? 15*(attempt+1) : Math.min(25,5*2**attempt));
      if (Date.now()+delay>=deadline) throw Error('Gemma HTTP '+r.status+' retry exceeds request window');
      await sleep(delay);
      continue;
    }
    if ([401,403,429].includes(r.status)) blocked=true;
    if (!r.ok) throw Error('Gemma HTTP '+r.status+' '+(data.error?.status || ''));
    const content=data.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text).join('');
    if (!content) throw Error('Empty Gemma reply');
    return content;
  }
}
// Keep exercising live pages on transient outages. A degraded run stays visibly failed.
let outage=false, replies=0, unavailable=0, retryAt=0;
try {
  await infer({messages:[{role:'user',content:'Reply OK'}],max_tokens:64},8);
} catch (err) {
  if (blocked || !/Gemma HTTP (502|503|504)|TimeoutError/.test(err.name+' '+err.message)) throw err;
  console.warn('Gemma temporarily unavailable. Continuing live page checks with no substitute model.');
  outage=true;
  retryAt=Date.now()+30000;
}
const server=http.createServer(async(req,res)=>{
  if (req.method!=='POST' || req.url!=='/v1/chat/completions' || req.headers.authorization!=='Bearer '+token || req.headers.origin) return res.writeHead(403).end();
  try {
    let raw='';
    for await (const chunk of req) raw+=chunk;
    const body=JSON.parse(raw);
    if(body.model!==model) throw Error('Unexpected model');
    if (outage && Date.now()<retryAt) {
      unavailable++;
      return res.writeHead(503).end('Gemma service unavailable');
    }
    const content=await infer(body,7);
    if (res.destroyed) { unavailable++; return; }
    replies++;
    outage=false;
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content}}]}));
  } catch(e) {
    unavailable++;
    if (/Gemma HTTP (502|503|504)|TimeoutError/.test(e.name+' '+e.message)) {
      outage=true;
      retryAt=Date.now()+30000;
    }
    res.writeHead(502).end(e.message);
  }
});
server.listen(0,'127.0.0.1',()=>{
  const child=spawn(process.execPath,['tests/eval/realWorld.mjs',...(shoppingRun ? ['--shopping'] : wordingRun ? ['--wording'] : ['product-airpods','product-shoes','rent','car-f150-2023','flight-bos-mia'])],{
    stdio:'inherit',env:{...process.env,AB_REQUIRE_EVIDENCE:'1',AB_MODEL:model,AB_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1',AB_PROXY_TOKEN:token}});
  child.once('exit',code=>{
    server.close();
    console.log('Gemma responses:',replies,'unavailable calls:',unavailable);
    process.exitCode=code || (code===null || !replies || unavailable ? 1 : 0);
  });
});
