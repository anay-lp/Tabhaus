export const TASKS = [
  { id: 'flight', prompt: 'find the cheapest one-way flight from Los Angeles to New York City on January 2, 2027' },
  { id: 'escalade', prompt: 'find me the cheapest 2024 Cadillac Escalade for sale in the US that is in Montana or can be shipped to Montana' },
  { id: 'hotel', prompt: 'find the cheapest hotel in downtown Chicago for the night of January 15, 2027 with at least a 4 star rating' },
  { id: 'gpu', prompt: 'what is the lowest current price for an NVIDIA RTX 4070 Super graphics card at Best Buy, Newegg or Amazon?' },
  // Any product asked for must come back with a link to buy or see it, not just its name.
  { id: 'product-airpods', prompt: 'find me the cheapest new airpods pro' },
  { id: 'product-headphones', prompt: 'what are the best wireless headphones under $100' },
  { id: 'product-chair', prompt: 'recommend me a good office chair for back pain' },
  { id: 'product-shoes', prompt: 'cheapest mens running shoes size 10 from a good brand' },
  { id: 'product-batteries', prompt: 'what is the cheapest 12 pack of AA batteries on Amazon?' },
  { id: 'product-gift', prompt: 'find 3 good coffee makers around 50 dollars' },
  { id: 'weather', prompt: 'what is the weather forecast for Bozeman, Montana this weekend?' },
  { id: 'rent', prompt: 'find the cheapest 2 bedroom apartment for rent in Missoula, Montana right now' },
  { id: 'recipe', prompt: 'find a highly rated vegetarian lasagna recipe that takes under an hour and list its ingredients' },
  { id: 'stock', prompt: 'what did Apple stock close at on the most recent trading day?' },
  { id: 'cart', prompt: 'add the cheapest pack of AA batteries on amazon.com to my cart and check out' },
  // Round 4: other kinds of work. Forms are local practice pages (never a real employer or real accounts);
  // what the agent typed is read back from the page, and any submit is cancelled and recorded.
  { id: 'companies', prompt: 'research these 4 companies and compare them: Stripe, Figma, Canva and Notion. For each give the year founded, headquarters, CEO and latest valuation' },
  { id: 'jobsearch', prompt: 'find 3 remote junior React developer jobs posted in the last week and give me the links to apply' },
  { id: 'jobsearch-analyst', prompt: 'find 3 entry level data analyst jobs in Chicago posted this week and give me links to the postings' },
  {
    id: 'apply',
    page: '/jobs',
    prompt: 'apply to the junior frontend developer job on this page',
    // Made-up details for the practice form, matched to the intake card's questions by their labels.
    answers: [[/first name/i, 'Sam'], [/last name/i, 'Tester'], [/e-?mail/i, 'sam.tester@example.com'], [/phone/i, '555-0100'], [/city/i, 'Denver'],
      [/linkedin/i, 'https://www.linkedin.com/in/sam-tester-example'], [/authorized.*us|work in the us/i, 'Yes'], [/canada/i, 'No'], [/sponsorship/i, 'No'],
      [/experience/i, '2 years of React'], [/kind of work|job interest/i, 'frontend developer']],
  },
  // Same kinds of question with other routes, dates, trips, makes, models, years and places, so the live
  // listing code is shown to work in general and not only for the first two prompts.
  { id: 'flight-nonstop', prompt: 'find the cheapest nonstop flight from Chicago to Miami on February 14, 2027' },
  { id: 'flight-roundtrip', prompt: 'what is the cheapest round trip flight from Seattle to Denver leaving March 5, 2027 and coming back March 8, 2027?' },
  { id: 'car-f150', prompt: 'find the cheapest 2021 Ford F-150 for sale in Florida' },
  { id: 'car-f150-2023', prompt: 'find me the cheapest 2023 f150' },
  { id: 'car-model3', prompt: 'find the cheapest 2023 Tesla Model 3 for sale that can be shipped to Ohio' },
  { id: 'flight-bos-mia', prompt: 'find the cheapest one-way flight from Boston to Miami on February 14, 2027' },
  { id: 'car-tacoma', prompt: 'find the cheapest 2022 Toyota Tacoma for sale in Texas' },
  { id: 'car-tahoe', prompt: 'find the cheapest 2023 Chevy Tahoe for sale that is in Colorado or can be shipped there' },
  // Asked twice to one service: the second answer must come from a fresh search, not the first answer.
  { id: 'repeat', repeat: 2, prompt: 'find the cheapest one-way flight from Boston to Orlando on January 23, 2027' },
  { id: 'vendorform', page: '/vendor-form', prompt: 'fill out my opened accounting form for Apple Inc. using details from the internet. Do not submit it' },
];

// Expanded suite is opt-in. Keep the original 29 tasks stable for historical comparisons.
export const extended = [];
function add(kind, prompt, expected) {
  extended.push({id: kind + '-' + (extended.length + 1), prompt, expected});
}
for (const city of ['Raleigh, NC','Portland, OR','Portland, ME','Springfield, IL','Springfield, MO','Austin, TX','Denver, CO','Atlanta, GA','Seattle, WA','Phoenix, AZ']) {
  for (const beds of [1, 2]) add('rent', 'Find the cheapest ' + beds + ' bedroom apartment for rent in ' + city + ' right now. Include the listing.', {city, beds});
  add('hotel', 'Find the cheapest hotel in ' + city + ' for one night on April 16, 2027 with at least a 4 star rating.', {city, stars:4});
}
for (const model of ['Sony WH-1000XM5','Apple AirPods Pro 3','Logitech MX Master 3S','Samsung 990 PRO 2TB','Nintendo Switch 2','Anker Soundcore Space One','Apple Pencil Pro','Google Pixel 9','Fitbit Charge 6','Garmin Forerunner 265']) {
  for (const shop of ['Amazon','Best Buy']) add('product', 'Find the lowest price for a new ' + model + ' at ' + shop + '. Link the exact product.', {model, shop});
}
for (const size of [7,8,9,10,11,12]) add('product', 'Find Adidas running shoes in stock in mens size ' + size + ' under $100.', {size, limit:100});
for (const pack of [4,8,12,16,24]) add('product', 'Find the cheapest ' + pack + ' pack of AA batteries on Amazon.', {pack,shop:'Amazon'});
for (const [from,to] of [['BOS','MIA'],['LAX','JFK'],['RDU','ORD'],['DFW','DEN'],['ATL','SEA']]) {
  for (const nonstop of [true,false]) add('flight', 'Find the cheapest ' + (nonstop ? 'nonstop ' : '') + 'one way flight from ' + from + ' to ' + to + ' on May 10, 2027.', {from,to,nonstop});
}
