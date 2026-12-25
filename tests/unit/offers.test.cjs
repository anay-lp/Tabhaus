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

test('explicit offer price and variant ownership survive linked data nesting',()=>{
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const data={'@type':'ProductGroup',name:"Men's Running Shoes", hasVariant:[{'@type':'Product',size:'10',offers:{url:'/ip/123?size=10',availability:'InStock',priceSpecification:{price:69,priceCurrency:'USD'}}}]};
  const offers=offersFromJson([JSON.stringify(data)],url);
  assert.equal(exactOffers('cheapest mens running shoes size 10',url,offers).length,1);
  assert.equal(exactOffers('cheapest mens running shoes size 9',url,offers).length,0);
  assert.equal(exactOffers(topic,url.replace('123','456'),offers).length,0);
});

test('reject articles and accessories, require inventory and condition for new electronics',()=>{
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const q='find me the cheapest new airpods pro';
  const x={name:'Apple AirPods Pro 3',url,price:'149',currency:'USD',availability:'InStock',condition:'NewCondition'};
  assert.equal(exactOffers(q,url,[x]).length,1);
  for (const extra of [{name:'Bundle - Apple AirPods Pro 3 + Black Accessory Kit'},{name:'Case for Apple AirPods Pro 3'},{condition:'UsedCondition'},{availability:''},{currency:'CAD'}])
    assert.equal(exactOffers(q,url,[{...x,...extra}]).length,0);
  const article='https://example.org/deals/airpods';
  assert.equal(exactOffers(q,article,[{...x,url:article}]).length,0);
});

test('vehicle page needs a matching title, a single price and a vehicle URL',()=>{
  const {checkedVehicle}=require('../../dist-service/researchAgent.js');
  const q='find me the cheapest 2023 f150';
  const car={title:'Used 2023 Ford F-150 XL',url:'https://www.autotrader.com/cars-for-sale/vehicle/730123456',text:'Used 2023 Ford F-150 XL $13,999'};
  assert.equal(checkedVehicle(q,car).length,1);
  for(const extra of [{url:'https://www.autotrader.com/cars-for-sale/all-cars/2023/ford/f150'},{title:'2022 Ford F150'},{text:car.text+' $19,999'},{text:car.text+' sold'}])
    assert.equal(checkedVehicle(q,{...car,...extra}).length,0);
});

test('rental detail requires a specific street, bedroom count and monthly price',()=>{
  const {rentalFromPage}=require('../../dist-service/researchAgent.js');
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const q='find the cheapest 2 bedroom apartment for rent in Missoula, Montana right now';
  const p={title:'1420 Main St, Missoula',url:'https://www.zillow.com/homedetails/1420-Main-St-Missoula-MT/123_zpid/',text:'1420 Main St, Missoula, MT 59801\n2 beds $1,100/mo'};
  assert.equal(exactOffers(q,p.url,rentalFromPage(p)).length,1);
  for(const text of ['Average $1,100/mo',p.text+' 3 beds',p.text+' $1,200/mo',p.text+' unavailable']) assert.deepEqual(rentalFromPage({...p,text}),[]);
});

test('the five fixed prompts select the intended routes without changing user constraints',async()=>{
  const {listingPlan}=require('../../dist-service/researchAgent.js');
  const {TASKS}=await import('../eval/cases.mjs');
  const ids=['product-airpods','product-shoes','rent','car-f150-2023','flight-bos-mia'];
  assert.deepEqual(ids.map(id=>listingPlan(TASKS.find(t=>t.id===id).prompt)?.kind),['product','product','rent','car',undefined]);
  assert.equal(listingPlan('cheapest case for AirPods Pro'),null);
});

test('a shared product URL keeps size-specific stock but rejects conflicting size 10 offers',()=>{
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const shoe=(size,price,availability)=>({'@type':'Product',size,offers:{price,availability,priceCurrency:'USD'}});
  const variants=[shoe(9,45,'OutOfStock'),shoe('US 10',72,'InStock')];
  const read=()=>exactOffers(topic,url,offersFromJson([JSON.stringify({'@type':'ProductGroup',name:"Men's Running Shoes",url,hasVariant:variants})],url));
  assert.deepEqual(read().map(x=>x.price),['72']);
  variants.push(shoe(10,80,'InStock'));
  assert.deepEqual(read(),[]);
});

test('list URLs are candidates, never verified prices',()=>{
  const links=[];
  const data={'@type':'ItemList',itemListElement:['/ip/123','/search?q=abc','javascript:void(0)'].map(url=>({'@type':'ListItem',url}))};
  assert.deepEqual(offersFromJson([JSON.stringify(data)],url,links),[]);
  assert.deepEqual(links,[url]);
});

test('detail leads need a matching page, even when price verification fails',()=>{
  const {detailLead}=require('../../dist-service/researchAgent.js');
  const q='find the cheapest 2 bedroom apartment for rent in Missoula, Montana right now';
  const p={title:'North Russell Apts, Missoula, MT',text:'2 beds',url:'https://www.rent.com/montana/missoula-apartments/north-russell-4-123456'};
  assert.ok(detailLead(q,p));
  for(const extra of [{title:'Bozeman, MT'},{text:'3 beds'},{title:'Access Denied'},{url:'https://www.rent.com/montana/missoula-apartments/2-bedroom'}]) assert.equal(detailLead(q,{...p,...extra}),false);
  assert.ok(detailLead('cheapest mens running shoes size 10 from a good brand',{...page,title:"Nike Men's Running Shoes"}));
  assert.ok(!detailLead('cheapest new airpods pro',{...page,title:'AirPods Pro accessory bundle'}));
});


test('graph product fragment resolves on its own page with explicit child offers',()=>{
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const data={'@graph':[{'@type':['Thing','https://schema.org/Product'],'@id':'#product',name:'Apple AirPods Pro 3',
    offers:{'@type':'AggregateOffer',lowPrice:90,offers:[{price:180,priceCurrency:'USD',availability:'https://schema.org/InStock/',itemCondition:'NewCondition'}]}}]};
  const read=()=>exactOffers('cheapest new AirPods Pro',url,offersFromJson([JSON.stringify(data)],url));
  assert.deepEqual(read().map(x=>x.price),['180']);
  data['@graph'][0]['@id']='/ip/987#product';
  assert.deepEqual(read(),[]);
});
test('empty vehicle metadata permits a single cash price but not financing or contradictory inventory',()=>{
  const {checkedVehicle}=require('../../dist-service/researchAgent.js');
  const q='cheapest 2023 f150',title='2023 Ford F-150',url='https://www.autotrader.com/cars-for-sale/vehicle/730123456';
  const page={title,url,offers:[{name:title,url}],text:title+' $ 18990'};
  assert.equal(checkedVehicle(q,page)[0].price,'18990');
  for(const suffix of [' down','/mo',' off',' MSRP',' $19,500'])
    assert.deepEqual(checkedVehicle(q,{...page,text:page.text+suffix}),[]);
  assert.deepEqual(checkedVehicle(q,{...page,offers:[{name:title,url,availability:'SoldOut'}]}),[]);
});
test('another seller gets a slot even when the first domain has many links',()=>{
  const {listingBatch}=require('../../dist-service/researchAgent.js');
  const group=Array.from({length:8},(_,i)=>url+i);
  const second='https://www.target.com/p/other';
  assert.deepEqual(listingBatch([...group,second]),[group[0],second,...group.slice(1,4)]);
});
test('discovery searches preserve the rental location and never become evidence',()=>{
  const {listingSeeds}=require('../../dist-service/researchAgent.js');
  const {detailKind}=require('../../dist-service/offerEvidence.js');
  const seeds=listingSeeds('find the cheapest 2 bedroom apartment for rent in Missoula, Montana right now');
  assert.equal(seeds[0].url,'https://www.apartments.com/missoula-mt/2-bedrooms/');
  for (const hit of [...seeds,...listingSeeds('cheapest new AirPods Pro')]) assert.equal(detailKind(hit.url),'');
  assert.deepEqual(listingSeeds('cheapest case for AirPods Pro'),[]);
});
test('small fees on recent cars are not verified purchase prices',()=>{
  const {checkedVehicle}=require('../../dist-service/researchAgent.js');
  const title='2023 Ford F150 SuperCrew Cab',url='https://www.carvana.com/vehicle/4985879';
  const p={title,url,text:title+' $1,140'};
  for(const offers of [[],[{name:title,url,price:'1140',currency:'USD'}]])
    assert.deepEqual(checkedVehicle('cheapest 2023 f150',{...p,offers}),[]);
});
test('login redirects and CDN errors are not sources',()=>{
  const {isBlockedPage}=require('../../dist-service/researchAgent.js');
  for(const title of ['Log in | RealPro Dashboard','ERROR: The request could not be satisfied'])
    assert.ok(isBlockedPage({title,text:'x'.repeat(2000)}));
});

test('posted prices stay separate from confirmed inventory and respect the generation',()=>{
  const {postedPrice}=require('../../dist-service/researchAgent.js');
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const q='cheapest new AirPods Pro',url='https://www.apple.com/shop/buy-airpods/airpods-pro-3';
  const p={title:'Buy AirPods Pro 3 - Apple',text:'',url,offers:[{name:'AirPods Pro 3',price:'249',currency:'USD',url}]};
  assert.match(postedPrice(q,p),/\$249/);
  assert.deepEqual(exactOffers(q,url,p.offers),[]);
  p.offers[0].name='AirPods Pro 2';
  assert.equal(postedPrice(q,p),'');
});
test('shoe colorways with different prices do not imply a price for the requested size',()=>{
  const {postedPrice}=require('../../dist-service/researchAgent.js');
  const title="Men's Road Running Shoes",url='https://www.nike.com/t/runner-abc',q='cheapest mens running shoes size 10';
  const p={title,url,text:'',offers:[{name:title,url:url+'/ABC-003',currency:'USD',price:'65'}]};
  assert.match(postedPrice(q,p),/\$65/);
  p.offers.push({...p.offers[0],url:url+'/ABC-004',price:'80'});
  assert.equal(postedPrice(q,p),'');
});
test('monthly classifieds require matching bedrooms and keep estimated costs separate',()=>{
  const {rentalFromPage,offerAnswer}=require('../../dist-service/researchAgent.js');
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const url='https://www.craigslist.org/view/d/missoula-example/abcdefghijklmnop',name='101 Example St';
  const p={title:name+' - apartment',url,text:'$995 / 2br - Example\nrent period: monthly\nEstimated Total Monthly Leasing Price: $1,225.00\nBase Rent: $995.00',offers:[{url,name,beds:'2',city:'Missoula',state:'MT'}]};
  const q='cheapest 2 bedroom apartment for rent in Missoula, MT';
  const offers=exactOffers(q,url,rentalFromPage(p));
  assert.equal(offers.length,1);
  assert.match(offerAnswer(q,offers),/\$995\/month.*estimated monthly total \$1,225.00/);
  for(const text of [p.text.replace('2br','1br'),p.text.replace('monthly','weekly'),p.text+' already rented',p.text.replace('995.00','1200.00')])
    assert.deepEqual(rentalFromPage({...p,text}),[]);
});
test('dated flight fallback preserves airports, day and direction without inventing a fare',()=>{
  const {datedFlightSearch}=require('../../dist-service/researchAgent.js');
  const q='find the cheapest one-way flight from Boston to Miami on February 14, 2027';
  assert.match(datedFlightSearch(q),/\/BOS-MIA\/2027-02-14\?sort=price_a/);
  for(const other of [q.replace('Boston','New York City'),q.replace('one-way','round trip'),q.replace('flight','nonstop flight')])
    assert.equal(datedFlightSearch(other),'');
});

test('storefront sizes bind only to the selected variant on the same product',()=>{
  const {bindStoreSizes,exactOffers}=require('../../dist-service/offerEvidence.js');
  const url='https://www.reebok.com/products/mens-city-running-shoes',name="Men's Running Shoes";
  const options=(id,size)=>'id: "'+id+'", selectedOptions: [{name: "Color", value: "Blue"}, {name: "Size", value: "'+size+'"}]';
  const offers=['111111','222222'].map((id,i)=>({name,url:url+'?variant='+id,price:i?'49.99':'30',currency:'USD',availability:i?'InStock':'OutOfStock'}));
  const q='cheapest mens running shoes size 10';
  const data=options('111111',9)+options('222222',10);
  bindStoreSizes(url+'/other',offers,[data]);
  assert.deepEqual(exactOffers(q,url,offers),[]);
  bindStoreSizes(url,offers,[data]);
  assert.deepEqual(exactOffers(q,url,offers).map(x=>x.price),['49.99']);
  bindStoreSizes(url,offers,[data+options('222222',11)]);
  assert.deepEqual(exactOffers(q,url,offers),[]);
});

test('live fares require a dated one-way selection and a single price for the exact route',()=>{
  const {datedFare}=require('../../dist-service/researchAgent.js');
  const q='cheapest one-way flight from Boston to Miami on February 14, 2027';
  const row='8:10 AM – 11:30 AM BOS – MIA Nonstop $152';
  const view={oneWay:true,departure:'Feb 14, 2027',rows:[row,row.replace('152','135'),row.replace('152','88').replace('MIA','FLL')]};
  assert.equal(datedFare(q,view).price,135);
  for(const extra of [{departure:'Feb 15, 2027'},{oneWay:false},{rows:[row+' $90']},{rows:[row+' Round trip']},{rows:[row.replace('BOS – MIA','MIA – BOS')]}])
    assert.equal(datedFare(q,{...view,...extra}),undefined);
});
test('AirPods discovery keeps the requested generation in the retailer search',()=>{
  const {listingSeeds}=require('../../dist-service/researchAgent.js');
  const hits=listingSeeds('find the cheapest new AirPods Pro 2');
  assert.equal(new URL(hits.find(h=>h.url.includes('www.abt.com')).url).searchParams.get('keywords'),'Apple AirPods Pro 2');
});
test('short price questions route to research without turning purchases into lookups',()=>{
  const {heuristicPlan}=require('../../dist-service/orchestrator.js');
  const q='cheapest mens running shoes size 10 from a good brand';
  assert.equal(heuristicPlan(q,false)[0].agentType,'research');
  assert.equal(heuristicPlan('buy the '+q,false)[0].agentType,'browser');
  assert.notEqual(heuristicPlan(q+' on this page',false)?.[0].agentType,'research');
});

test('rental evaluation recognizes an individual classified while rejecting searches and incomplete offers',async()=>{
  const {grade}=await import('../eval/grade.mjs');
  const url='https://www.craigslist.org/view/d/missoula-example/abcdefghijklmnop';
  const row={id:'rent',status:'completed',output:'[Apartment]('+url+') $1195/month (2 bedrooms, Missoula, MT)'};
  assert.deepEqual(grade(row).flags,[]);
  for(const other of ['https://www.craigslist.org/search/area/missoula',url.replace('craigslist.org','craigslist.org.example.com')])
    assert.ok(grade({...row,output:row.output.replace(url,other)}).flags.includes('missing detail link'));
  for(const field of ['Missoula, MT','2 bedrooms','/month'])
    assert.ok(grade({...row,output:row.output.replace(field,'')}).flags.length);
});
test('expired sale prices cannot enter the offer list',()=>{
  const data={'@type':'Product',name:'Apple AirPods Pro',url,offers:{price:99,priceCurrency:'USD',priceValidUntil:'2001-02-01'}};
  assert.deepEqual(offersFromJson([JSON.stringify(data)],url),[]);
});
test('an accessory is not a headset even if marked new and in stock',()=>{
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const check=name=>exactOffers('cheapest new airpods pro',url,[{name,url,price:'79',currency:'USD',availability:'InStock',condition:'NewCondition'}]);
  assert.deepEqual(check('TUMI Mobile Accessory AirPods Pro Case in Gunmetal'),[]);
  assert.deepEqual(check('AirPods Pro 3 Charging Case'),[]);
  assert.equal(check('Apple AirPods Pro 3 with MagSafe Charging Case').length,1);
});

test('server flight markup requires selected trip type, matching airports and a consistent price',()=>{
  const {flightMarkup,datedFare}=require('../../dist-service/researchAgent.js');
  const q='cheapest one-way flight from Boston to Miami on February 14, 2027';
  const html='<input value="Feb 14, 2027" aria-label="Departure"><span aria-label="Change ticket type."></span><span>One way</span><li><a aria-label="From 151 US dollars. Nonstop flight departing at 5:03 PM. Select flight"></a><span>BOS</span><span>MIA</span><b>$151</b></li>';
  assert.equal(datedFare(q,flightMarkup(html)).price,151);
  for(const changed of [html.replace('MIA','FLL'),html.replace('One way','Round trip'),html.replace('$151','$149'),html.replace('Feb 14','Feb 13')])
    assert.equal(datedFare(q,flightMarkup(changed)),undefined);
});

test('vehicle seeds include the normalized year, make and model and never verify search results',()=>{
  const {listingSeeds}=require('../../dist-service/researchAgent.js');
  const {detailKind}=require('../../dist-service/offerEvidence.js');
  const seeds=listingSeeds('find me the cheapest 2023 f150');
  assert.ok(seeds.some(h=>h.url==='https://www.kbb.com/cars-for-sale/all/2023/ford/f150'));
  assert.ok(seeds.every(h=>!detailKind(h.url)));
});

test('alternate flight searches keep the date and reject off-route fares or non-US currencies',()=>{
  const {alternateFlightPages,datedFare}=require('../../dist-service/researchAgent.js');
  const q='cheapest one-way flight from Boston to Miami on February 14, 2027';
  const pages=alternateFlightPages(q);
  assert.equal(pages.length,2);
  assert.equal(new URL(pages[1].url).searchParams.get('leg1'),'from:BOS,to:MIA,departure:02/14/2027TANYT');
  const view=rows=>({oneWay:true,departure:'Sun, Feb 14, 2027',rows});
  const row='8:10 AM BOS 11:30 AM MIA Nonstop $182';
  assert.equal(datedFare(q,view([row])).price,182);
  assert.equal(datedFare(q,view([row.replace('MIA','FLL'),row+' CAD'])),undefined);
  assert.deepEqual(alternateFlightPages(q.replace('one-way','round trip')),[]);
});

test('public flight query preserves origin, destination, date and extra restrictions',()=>{
  const {flightLookupUrl}=require('../../dist-service/researchAgent.js');
  const q='find the cheapest one-way flight from Boston to Miami on February 14, 2027';
  assert.equal(new URL(flightLookupUrl(q,'original')).searchParams.get('q'),'One way flights from Boston to Miami on February 14 2027');
  assert.equal(flightLookupUrl(q+' after noon','original'),'original');
});

test('equivalent wording takes the same research path across product types',async()=>{
  const {listingPlan}=require('../../dist-service/researchAgent.js');
  const {heuristicPlan}=require('../../dist-service/orchestrator.js');
  const {wording}=await import('../eval/wording.mjs');
  const pairs=['sedan','gear','shoes'].map(id=>wording.filter(x=>x.id.startsWith(id)).map(x=>x.prompt));
  pairs.push(['Find the cheapest 2020 Honda Civic. Include the price and a link.','How little could I pay for a 2020 Honda Civic?'],
    ['Find wireless keyboards under $65 at Walmart','Show me wireless keyboards below $65 at Walmart'],
    ['Lowest price for a ceramic coffee mug at Target','Find the most affordable ceramic coffee mug at Target']);
  for(const pair of pairs){
    const plans=pair.map(listingPlan);
    assert.ok(plans.every(Boolean),pair.join(' / '));
    assert.equal(plans[0].kind,plans[1].kind);
    assert.equal(plans[0].query.toLowerCase(),plans[1].query.toLowerCase());
    for(const q of pair) assert.deepEqual(heuristicPlan(q,false)?.map(x=>x.agentType),['research'],q);
  }
});
test('budget boundaries, accessories and separate actions survive normalization',()=>{
  const {listingPlan}=require('../../dist-service/researchAgent.js');
  const {exactOffers}=require('../../dist-service/offerEvidence.js');
  const url='https://www.walmart.com/ip/534321';
  const item={url,name:'Wireless Keyboard',currency:'USD',availability:'InStock',price:'42'};
  const check=(budget,x=item)=>{
    const q='Find a wireless keyboard at Walmart '+budget;
    return exactOffers(q,url,[x],listingPlan(q).terms);
  };
  assert.equal(check('below $42').length,0);
  assert.equal(check('no more than $42').length,1);
  assert.equal(check('under $43',{...item,name:'Wireless Keyboard Cover'}).length,0);
  assert.equal(check('under $43',{...item,availability:'OutOfStock'}).length,0);
  for(const q of ['cheapest running shoes size 8 and socks','cheapest 2020 Honda Civic and order it','cheapest 2020 Honda Civic in Texas','cheapest running shoes size 9 or 10'])
    assert.equal(listingPlan(q),null,q);
});

test('comparison includes late bargains and is independent of discovery and completion order',()=>{
  const {comparisonQueue,rankedOffers}=require('../../dist-service/offerEvidence.js');
  const urls=Array.from({length:20},(_,i)=>'https://shop.example/product/'+i);
  const hints=new Map([[urls[18],3],[urls[19],5]]);
  const plan=comparisonQueue(urls,hints);
  assert.equal(plan.length,12);
  assert.equal(plan[0],urls[18]);
  assert.deepEqual(comparisonQueue([...urls].reverse(),hints),plan);
  const offers=plan.map((url,i)=>({name:'Desk',url,price:String(120-i)}));
  assert.equal(rankedOffers(offers)[0].price,'109');
  assert.deepEqual(rankedOffers([...offers].reverse()),rankedOffers(offers));
  const conflict={...offers[11],price:'22'};
  assert.equal(rankedOffers([...offers,conflict])[0].price,'110');
});
test('visible inventory requires a unique price, explicit stock and an enabled control',()=>{
  const {visibleOffer,exactOffers}=require('../../dist-service/offerEvidence.js');
  const url='https://store.example/product/87952';
  const p={name:'Desk Lamp',prices:['$14.99'],condition:'New',enabled:true,status:'In stock'};
  const check=x=>exactOffers('new desk lamp under $20',url,visibleOffer(url,{...p,...x}),['desk','lamp']);
  assert.equal(check({})[0].price,'14.99');
  for(const extra of [{enabled:false},{status:'OnlineOnly'},{status:'Sold out'},{prices:['$10','$15']},{condition:'Used'},{prices:['$21']}])
    assert.deepEqual(check(extra),[]);
});

test('retailer cards must agree on one exact destination and respect stock and condition',()=>{
  const {listingEvidence,exactOffers}=require('../../dist-service/offerEvidence.js');
  for(const host of ['market.example','outlet.example']){
    const base='https://'+host, url=base+'/p/574?variant=red', name='Red Camping Stove';
    const terms=['camping','stove'];
    const offer={name,url,price:'29.95',availability:'InStock',currency:'USD',condition:'New'};
    const read=(offers,source=base+'/search')=>listingEvidence(url,name,terms,[{url:source,offers}]);
    const verify=rows=>exactOffers('new camping stove under $35',url,rows,terms);
    assert.equal(verify(read([offer]))[0].price,'29.95');
    assert.deepEqual(read([offer],'https://other.example/search'),[]);
    assert.deepEqual(read([{...offer,url:base+'/p/574?variant=blue'}]),[]);
    for(const change of [{price:'39'},{availability:'OutOfStock'},{condition:''},{currency:'CAD'},{name:'Travel Mug'}]){
      assert.deepEqual(verify(read([{...offer,...change}])),[]);
      assert.deepEqual(read([offer,{...offer,...change}]),[]);
    }
  }
});

test('unlisted retailer domains constrain both wording and advertised price',()=>{
  const {listingPlan,postedPrice}=require('../../dist-service/researchAgent.js');
  const topic='Find the cheapest folding wagon at gearhut.shop under $80';
  assert.deepEqual(listingPlan(topic),listingPlan('Lowest price for a folding wagon from www.gearhut.shop under $80'));
  assert.deepEqual(listingPlan(topic).terms,['folding','wagon']);
  const url='https://gearhut.shop/product/dune',title='Dune Folding Wagon';
  const read=(url,price)=>postedPrice(topic,{title,url,text:title,offers:[{url,name:title,price,currency:'USD'}]});
  assert.match(read(url,'62.50'),/62\.5/);
  assert.equal(read(url,'80'),'');
  assert.equal(read('https://gearhut.shop.example/product/dune','1'),'');
});

test('dated shipping requires a single price and an enabled purchase for this product',()=>{
  const {shippingOffer,exactOffers}=require('../../dist-service/offerEvidence.js');
  const u='https://goods.example/p/satchel';
  const panel={name:'Canvas Satchel',enabled:true,prices:[],amounts:['$24.70'],shipping:'Shipping Arrives by Fri, Jan 8',status:'',condition:''};
  const read=change=>shippingOffer(u,{...panel,...change});
  assert.equal(read({})[0].price,'24.7');
  assert.equal(exactOffers('cheapest canvas satchel',u,read({}),['canvas','satchel']).length,1);
  assert.equal(exactOffers('new canvas satchel',u,read({}),['canvas','satchel']).length,0);
  for(const p of [{blocked:true},{enabled:false},{shipping:'Pickup Ready tomorrow'},{shipping:'Shipping Check availability'},{amounts:['$3','$8']},{status:'Sold out'},{prices:['$21.50']}])
    assert.deepEqual(read(p),[]);
});

test('duplicated accessible airport labels must agree with the visible itinerary',()=>{
  const {datedFare}=require('../../dist-service/researchAgent.js');
  const q='one-way flight from Denver to Seattle on March 7, 2027';
  const read=row=>datedFare(q,{departure:'Mar 7, 2027',oneWay:true,rows:[row]});
  assert.equal(read('DEN 1:45 PM SEA Nonstop $96 DEN 1:45 PM SEA').price,96);
  assert.equal(read('DEN – SEA 1:45 PM Nonstop $96 DEN – PDX'),undefined);
});

test('store pages share only per-origin task context and never reuse page content',async t=>{
  const {chromium}=require('playwright');
  const {withShoppingSession,withStorePage}=require('../../dist-service/headlessBrowser.js');
  const {EventEmitter}=require('node:events');
  let contexts=0,reads=0,closes=0,browsersClosed=0;
  t.mock.method(chromium,'launch',async()=>({
    close:async()=>{browsersClosed++},
    newContext:async()=>{
      const id=++contexts;
      return {newPage:async()=>Object.assign(new EventEmitter(),{
        url:()=> 'about:blank', id, isClosed:()=>false,waitForLoadState:async()=>{}, close:async()=>{closes++}
      })};
    }
  }));
  const signal=new AbortController().signal;
  const visit=(host)=>withStorePage('https://'+host+'/product/demo',signal,async tab=>{
    reads++;
    return tab.page.id;
  });
  await withShoppingSession(async()=>{
    assert.deepEqual(await Promise.all([visit('a.example'),visit('a.example'),visit('b.example')]),[1,1,2]);
  });
  assert.equal(await withShoppingSession(()=>visit('a.example')),3);
  assert.deepEqual([reads,closes,browsersClosed],[4,4,2]);
});

test('visible shopping follows discovered links in one tab and ranks fresh detail prices',async()=>{
  const {runResearch,listingSeeds}=require('../../dist-service/researchAgent.js');
  const q='Cheapest cotton bath towel at Target under $30';
  const seed=listingSeeds(q)[0].url;
  const links=['oak','elm','pine'].map(id=>new URL('/p/'+id,seed).href);
  const visited=[];
  let url='';
  const tab={
    isDestroyed:()=>false,isLoading:()=>false,getURL:()=>url,
    loadURL:async u=>{visited.push(u);url=u},
    executeJavaScript:async code=>{
      if (code==='location.href'||code.startsWith('document.readyState')) return url;
      const name='Cotton Bath Towel';
      const i=links.indexOf(url);
      const base={title:name,text:name.repeat(25),job:'',links:'',cardLinks:[],hrefs:[],items:[]};
      if(url===seed) return {...base,hrefs:links,items:links.map((url,i)=>({url,name,price:String(i+1)})),
        blocks:[JSON.stringify({'@type':'Product',name,url:links[0],offers:{price:1,priceCurrency:'USD'}})]};
      return {...base,blocks:[JSON.stringify({'@type':'Product',name,url,
        offers:{price:[18,9,4][i],priceCurrency:'USD',availability:i===2?'OutOfStock':'InStock'}})]};
    }
  };
  const result=await runResearch(q,{storeTab:tab,signal:AbortSignal.timeout(10000),progress(){},log(){}});
  assert.equal(visited[0],seed);
  assert.deepEqual(new Set(visited.slice(1)),new Set(links));
  assert.deepEqual(result.sources.map(s=>s.url),[links[1],links[0]]);
  assert.match(result.output,/for \$9 /);
});

test('visible navigation accepts normalized searches but rejects another variant or seller',()=>{
  const {sameStoreAddress}=require('../../dist-service/researchAgent.js');
  assert.ok(sameStoreAddress('https://shop.example/s?q=tea%20cup','https://shop.example/s?q=tea+cup&utm_source=test'));
  assert.ok(!sameStoreAddress('https://shop.example/p/mug?size=8','https://shop.example/p/mug?size=12'));
  assert.ok(!sameStoreAddress('https://shop.example/p/mug','https://other.example/p/mug'));
});

test('a store answer needs a discovered, freshly visited link and matching live price',()=>{
  const {storeAudit}=require('../eval/storeAudit.cjs');
  const trace='STORE_LINKS search lamp,bulb\nSTORE_STOCK lamp 1249';
  const path=['search','lamp'];
  const item={key:'lamp',cents:1249};
  assert.ok(storeAudit(trace,path,[item]).ok);
  for(const [events,visits,rows] of [
    [trace,path,[item,item]], [trace,[...path,'lamp'],[item]], [trace,path,[{...item,cents:1250}]],
    [trace,['lamp','search'],[item]], [trace,['search','bulb'],[item]],
    ['STORE_STOCK lamp 1249',path,[item]], ['STORE_LINKS search lamp',path,[item]],
    [trace+'\nSTORE_STOCK lamp 1499',path,[item]]
  ]) assert.equal(storeAudit(events,visits,rows).ok,false);
});

test('visible retailer route preserves the requested query and rejects competing query parameters',()=>{
  const {storeSearchMatches}=require('../../dist-service/researchAgent.js');
  const seed='https://goods.example/search?q=wool%20socks';
  assert.ok(storeSearchMatches(seed+'&source=box',seed));
  for(const wrong of [seed+'&q=shoes',seed.replace('socks','hat'),seed.replace('goods','other')])
    assert.equal(storeSearchMatches(wrong,seed),false);
});
