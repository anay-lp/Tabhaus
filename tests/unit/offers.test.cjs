const test = require('node:test');
const assert = require('node:assert/strict');
const { verifiedOffer, flightResults, itemLink } = require('../../dist-service/researchAgent.js');
const { offersFromJson, fitsOffer, webAddress } = require('../../dist-service/offerEvidence.js');

const url = 'https://www.walmart.com/ip/123';
const name = 'Adidas Runner';
const topic = 'cheapest running shoes size 10 under $100';
const page = {url, title:name, text:'Shoes', offers:[]};
const variant = (size, price, stock) => ({'@type':'Product', name, size, offers:{price, priceCurrency:'USD', availability:'https://schema.org/'+stock, url:'/ip/123?size='+size}});

test('structured variants retain exact price, availability and landing URL', () => {
  const json = JSON.stringify({'@graph':[{'@type':'ProductGroup', hasVariant:[variant(9,55,'InStock'), variant(10,80,'InStock')]}]});
  const offers = offersFromJson(['{',json],url);
  assert.equal(offers.length,2);
  const verify = price => verifiedOffer(topic,name,price,'Walmart',{...page,offers});
  assert.equal(verify('$80'),url+'?size=10');
  assert.equal(verify('$55'),'');
  offers[1].availability='OutOfStock';
  assert.equal(verify('$80'),'');
  assert.equal(verify(undefined),'');
});

test('unavailable and ambiguous variants do not inherit the cheaper price', () => {
  const x = {url,name,price:'80',size:'10',availability:'InStock'};
  for (const change of [{price:'100'},{size:'10.5'},{availability:''},{condition:'UsedCondition'},{currency:'CAD'}]) {
    assert.equal(fitsOffer(topic,undefined,{...x,...change}),false);
  }
  assert.equal(verifiedOffer(topic,name,'$80','',{...page,offers:[x,{...x,size:'9'}]}),'');
  assert.equal(verifiedOffer(topic,name,'$80','',{...page,text:'$80'}),'');
});

test('check retailer hostname, model, redirect, price and pack', () => {
  const x = {name:'AirPods Pro 3',url,price:'149',condition:'NewCondition'};
  const verify = p => verifiedOffer('cheapest new AirPods Pro',x.name,'$149','at Walmart',p);
  assert.equal(verify({...page,offers:[x]}),url);
  assert.equal(verify({...page,url:'https://reviews.example/product/airpods',offers:[x]}),'');
  for (const other of ['https://walmart.com.example/ip/123','https://theresmac.com/product/airpods','https://www.walmart.com/search?q=ip']) {
    assert.equal(itemLink(x.name,'$149',[{...x,url:other}],'Walmart'),'');
  }
  assert.equal(itemLink(x.name,'$120',[x]),'');
  assert.equal(fitsOffer('12 pack of AA batteries',undefined,{...x,name:'AA 24 pack'}),false);
  assert.equal(fitsOffer('12 pack of AA batteries',undefined,{...x,name:'AA 12-pack'}),true);
  for (const bad of ['javascript:alert(1)','https://127.0.0.1/ip/1','https://a@b.com/ip/1','http://localhost/ip/a']) assert.equal(webAddress(bad),'');
});

test('reject Philadelphia homonym and wrong bedroom count for Missoula', () => {
  const q = 'find the cheapest 2 bedroom apartment for rent in Missoula, Montana right now';
  const x = {url:'https://www.zillow.com/homedetails/1420-S-2nd-St-Philadelphia-PA-19147/10170713_zpid/',name:'1420 S 2nd A',beds:'2'};
  assert.equal(fitsOffer(q,undefined,x),false);
  x.url='https://www.zillow.com/homedetails/1420-S-2nd-St-Missoula-MT/123/';
  assert.equal(fitsOffer(q,undefined,x),true);
  assert.equal(fitsOffer(q,undefined,{...x,beds:'1'}),false);
});

test('distinguish alternate airport and stopovers from exact flights', () => {
  const result=flightResults('nonstop flight from BOS to Miami','$214 BOS to MIA\n$208 BOS to FLL\n$119 via ATL','https://www.google.com/travel/flights').split('\n');
  assert.match(result[0],/Check route/);
  for (const s of result.slice(1)) assert.match(s,/Alternative outside/);
});

test('benchmark has 100 unique prompts and flags stale reads, unsafe submits and mismatched sellers',async()=>{
  const {TASKS,extended}=await import('../eval/cases.mjs');
  const {grade}=await import('../eval/grade.mjs');
  for (const key of ['id','prompt']) assert.equal(new Set([...TASKS,...extended].map(t=>t[key])).size,100);
  const row={id:'product-airpods',status:'completed',output:'$149 Walmart [AirPods](https://example.com/product/foo)'};
  assert.ok(grade(row).flags.includes('seller mismatch'));
  assert.ok(grade({...row,id:'repeat',fresh:false}).flags.includes('stale'));
  assert.ok(grade({...row,submitted:['x']}).flags.includes('submitted form'));
});
