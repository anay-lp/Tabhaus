// Parse the request separately from the requested answer format. Keep the original
// user text for model prompts, and never discard an unrecognized second task.
export function listingIntent(text:string) {
  const normalized=text.replace(/’/g,"'").replace(/\s+/g,' ').trim()
    .replace(/\b(?:no more than|not more than|maximum of|budget of|up to)\s+(?=\$?\d)/ig,'at most ')
    .replace(/\b(?:less than|below)\s+(?=\$?\d)/ig,'under ')
    .replace(/\bsize\s*:?\s*(\d+(?:\.\d+)?)/ig,'size $1')
    .replace(/\b(bike|bicycling)\b/ig,'bicycle');
  const low=/\b(?:cheapest|lowest|best (?:price|deal)|least expensive|most affordable|least (?:i|we) (?:can|could) (?:spend|pay)|how (?:little|cheap(?:ly)?) (?:can|could) (?:i|we) (?:pay|spend|get|find)|minimum price|low(?:est)? cost)\b/i.test(normalized);
  const budget=/\b(under|at most)\s*\$?(\d[\d,]*(?:\.\d{1,2})?)/i.exec(normalized);
  const shopping=low || !!budget && /\b(find|show|price|cost|link|shop|stock|sale|recommend)\b/i.test(normalized);
  const core=normalized
    .replace(/\b(?:price|prices|cost|link|url)\s+and\s+(?:a |the |its )?(?:direct )?(?:product |listing )?(?:link|url|price|cost)\b/ig,'price')
    .replace(/\band\s+(?=(?:its |the |a )?(?:price|link|url)\b)/ig,' ')
    .replace(/\b(?:and\s+)?(?:include|send|give|show|share|provide)\s+(?:me\s+)?(?:a |the |its )?(?:direct )?(?:product |listing )?(?:price|link|url)\b/ig,' ')
    .replace(/\s+/g,' ').trim();
  const multiple=/\b(and|or|compare|versus|vs|except|excluding|without|instead|then)\b/i.test(core);
  const action=/\b(buy|order|purchase|book|reserve|apply|submit|checkout|cart|click|this page|my account|sign in|send an email)\b/i.test(core);
  return {core,shopping,low,multiple,action,budget:budget ? {limit:Number(budget[2].replace(/,/g,'')),inclusive:budget[1].toLowerCase()==='at most'}:null};
}

export function withinBudget(text:string,price:number) {
  const b=listingIntent(text).budget;
  return !b || (b.inclusive ? price<=b.limit : price<b.limit);
}

// Conservative search terms for unfamiliar products. All descriptive words
// must match before a retailer offer can be selected.
export function productTerms(text:string) {
  const core=listingIntent(text).core.toLowerCase()
    .replace(/\b([^.!?]{1,100}?)\s+for an? (adult|child|teen)\b/g,'$2 $1')
    .replace(/\b(?:under|at most|size)\s*\$?[\d,.]+/g,' ')
    .replace(/\bbest buy\b/g,'bestbuy')
    .replace(/\b(?:in stock|for sale|how little|least expensive|best price|most affordable)\b/g,' ');
  return [...new Set((core.match(/[a-z0-9]+/g)||[]).filter(w=>!/^(?:a|an|the|find|show|get|give|can|could|would|you|me|please|i|we|for|to|it|keep|its|what|s|is|in|at|on|from|new|link|price|cost|direct|listing|cheapest|lowest|pay|spend|recommend|online|available|where|one|with)$/.test(w)))];
}
export function productMatches(terms:string[],name:string) {
  const words=new Set(name.toLowerCase().replace(/\bbike\b/g,'bicycle').match(/[a-z0-9]+/g));
  return terms.length>0 && terms.every(w=>words.has(w) || words.has(w+'s')) &&
    !/\b(replacement|accessory|accessories|cover|case|parts|refill|compatible with)\b/i.test(name);
}
