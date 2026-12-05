// Real embedded model + real internet. Slower and less deterministic than app.test.mjs; run with `npm run test:live`.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSite } from './harness.mjs';

// AB_MODEL=gemma4:26b-a4b-it-qat runs the suite on Ollama instead of the embedded model.
const LIVE = process.env.AB_MODEL ? { baseUrl: 'http://localhost:11434/v1', apiKey: 'x', model: process.env.AB_MODEL } : null;
let site, a;
before(async () => {
  site = await startSite();
  a = await launch({ site, model: null, settings: LIVE, seed: (d) => fs.writeFileSync(path.join(d, 'user_profile.json'), JSON.stringify({ firstName: 'Riley', lastName: 'Chen', fullName: 'Riley Chen', email: 'riley@example.com' })) });
});
after(async () => {
  await a?.close();
  site?.server.close();
  site?.server.closeAllConnections();
});

test('embedded model: greeting', async () => {
  await a.ask('hello');
  const r = await a.done(120000);
  assert.ok(r.output.length > 10, r.output);
});

test('embedded model: research with citations', async () => {
  await a.ask('research which device weighs the least');
  const r = await a.done(300000);
  console.log(r.output);
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /\[\d\]/);
  assert.match(r.output.split('## Sources')[0], /beta/i);
});

test('embedded model: parallel sub-agents share one model without deadlock', async () => {
  await a.ask('compare alpha vs beta');
  const r = await a.done(400000);
  console.log(r.output);
  assert.equal(r.status, 'completed', r.output);
});

test('embedded model: writes and runs Python', async () => {
  await a.ask('write a python script that saves the first 10 prime numbers to primes.csv, one per row, and prints their sum');
  const r = await a.done(300000);
  console.log(r.output);
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /129/);
  assert.ok(fs.existsSync(path.join(a.workspace, 'primes.csv')));
});

test('embedded model: email draft stops for approval', async () => {
  await a.open(`${site.url}/mail`);
  await a.ask('email sam@example.com asking to move our meeting to 3pm Thursday');
  await a.approval();
  const p = await a.win.textContent('[data-testid="approval-preview"]');
  console.log(p);
  assert.match(p, /Thursday/i);
  await a.answer(true);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.emails.length, 1);
});

test('embedded model: fills an assignment correctly', async () => {
  await a.open(`${site.url}/assignment`);
  await a.ask('complete the assignment');
  await a.win.waitForSelector('[data-testid="approval-card"]', { timeout: 300000 });
  console.log(await a.win.textContent('[data-testid="approval-preview"]'));
  await a.answer(true);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  const s = site.state.submissions[0];
  assert.equal(s.q1, 'b');
  assert.match(s.essay, /mitochondri/i);
  assert.equal(s.head, '%PDF-');
});

test('embedded model: drives the browser', async () => {
  await a.open(`${site.url}/shop`);
  await a.ask('type SAVE10 into the coupon field on this page');
  const r = await a.done(300000);
  console.log(r.log.join('\n'));
  assert.equal(await a.tab('/shop', `document.getElementById('coupon').value`), 'SAVE10');
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.orders, 0, 'nothing was ordered');
});

test('live web: real search, real pages, cited answer', async () => {
  const b = await launch({ site, model: null, settings: LIVE, env: { AGENT_BROWSER_SEARCH_URL: '', AGENT_BROWSER_SEARCH_PAGE: '' } });
  try {
    await b.ask('research what the Model Context Protocol is and who created it');
    const r = await b.done(400000);
    console.log(r.output);
    assert.equal(r.status, 'completed', r.output);
    assert.match(r.output, /Anthropic/);
  assert.match(r.output.split('## Sources')[0], /\[\d\]/);
  assert.doesNotMatch(r.output, /merriam|dictionary/i);
    assert.ok(new Set([...r.output.matchAll(/https?:\/\/([^/)]+)/g)].map((m) => m[1])).size >= 2);
  } finally {
    await b.close();
  }
});

test('live web: opens a site by name', async () => {
  const b = await launch({ site, model: null, settings: LIVE, env: { AGENT_BROWSER_SEARCH_URL: '', AGENT_BROWSER_SEARCH_PAGE: '' } });
  try {
    await b.ask('open wikipedia');
    const r = await b.done(90000);
    assert.equal(r.status, 'completed', r.output);
    assert.equal(await b.tab('wikipedia.org', 'document.title').then((t) => /Wikipedia/.test(t)), true);
  } finally {
    await b.close();
  }
});

test('embedded model: reads a resume and drafts due work', async () => {
  const f = path.join(a.userData, 'resume.txt');
  fs.writeFileSync(f, 'Riley Chen\nToronto | riley@example.com | 555-010-2000\n\nEducation\nNorthfield University, Bachelor of Mathematics in Statistics, 2025\n\nExperience\nData intern at Acme');
  const found = await a.win.evaluate((x) => window.agentBrowser.readResume(x), f);
  console.log(found);
  assert.equal(found.email, 'riley@example.com');
  assert.match(found.school ?? '', /Northfield/);
  await a.ask(`what assignments are due this week on ${site.url}/canvas and help me complete them`);
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=Which should I help with', { timeout: 60000 });
  await a.submit();
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=can be filled in online', { timeout: 200000 });
  await a.answer(false);
  const r = await a.done(60000);
  console.log(r.output);
  assert.match(fs.readFileSync(r.plan.tasks[0].artifacts[0].filePath, 'utf8'), /mitochondria/i);
});

test('embedded model: asks sensible questions first', async () => {
  for (const q of ['book a table at a restaurant for my anniversary', 'fill in the contact form on this page', 'order 2 large pepperoni pizzas to 5 King St Toronto for pickup today at 6pm', 'register me for the marathon']) {
    await a.open(`${site.url}/slow`);
    await a.ask(q);
    await new Promise((r) => setTimeout(r, 9000));
    console.log(q, '=>', await a.win.evaluate(() => [...document.querySelectorAll('[data-testid="approval-card"] label')].map((l) => l.innerText)));
    await a.win.evaluate(() => window.agentBrowser.stopAgentTask());
  }
});

test('hard task: keeps to every limit and does not act when asked only to find', async () => {
  await a.open(`${site.url}/store`);
  site.state.orders = 0;
  await a.ask('find the cheapest cable on this page that has at least 4 stars and tell me its price. do not buy anything');
  const r = await a.done(300000);
  console.log(r.log.join('\n'), r.output);
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /Cable Pro/);
  assert.match(r.output, /8\.49/);
  assert.equal(site.state.orders, 0, 'nothing was bought');
});

test('hard task: a vague follow-up with nothing to go on is asked about, not guessed', async () => {
  await a.win.evaluate(() => window.agentBrowser.navigate('agent://home'));
  await a.ask('do the thing we talked about yesterday');
  const r = await a.done(120000);
  console.log(r.output);
  assert.match(r.output, /\?|not sure/i);
});

test('drives a multi-step site task in the right order', async () => {
  await a.open(`${site.url}/shop`);
  site.state.orders = 0;
  await a.ask('type SAVE10 into the coupon field on this page and then place the order');
  await a.win.waitForSelector('[data-testid="approval-card"]', { timeout: 180000 });
  if ((await a.win.getAttribute('[data-testid="approval-card"]', 'aria-label')) === 'I need your answer to start') {
    console.log(await a.win.textContent('[data-testid="approval-card"]'));
    await a.submit();
  }
  await a.win.waitForSelector('[data-testid="approval-card"][aria-label="Review before continuing"]', { timeout: 180000 });
  assert.equal(await a.tab('/shop', `document.getElementById('coupon').value`), 'SAVE10');
  await a.answer(true);
  const r = await a.done(180000);
  console.log(r.log.join('\n'));
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.orders, 1);
});

test('vision presses the right drawn button', { skip: !LIVE }, async () => {
  await a.open(`${site.url}/canvasapp`);
  await a.ask('click the blue button');
  const r = await a.done(180000);
  console.log(r.log.join('\n'));
  assert.match(await a.tab('/canvasapp', 'r.textContent'), /Pressed at/);
});

test('any prompt: improves a fantasy team it has never seen', async () => {
  await a.win.evaluate(() => window.agentBrowser.navigate('agent://home'));
  await a.ask(`go to my fantasy league at ${site.url}/fantasy see my teams free agency and my current team and update it to make it the best possible`);
  const end = Date.now() + 360000;
  while (Date.now() < end && !['completed', 'error'].includes(await a.win.evaluate(() => window.__status.at(-1)))) {
    if (await a.win.$('[data-testid="approval-card"]')) {
      console.log('CARD', (await a.win.textContent('[data-testid="approval-card"]')).slice(0, 200));
      await a.submit();
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  const r = await a.done(1000);
  console.log(r.log.join('\n'), JSON.stringify(site.state.fantasy));
  assert.ok(site.state.fantasy.moves.some(([i, o]) => i === 'Evans' && o === 'Brown'));
  assert.equal(r.status, 'completed');
});

const url = () => a.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()).find((u) => u.includes('/moodle')));
test('next class: goes to the following course, and again from there', async () => {
  await a.open(`${site.url}/moodle/course/view.php?id=2`);
  for (const want of [3, 4]) {
    site.state.moodle.length = 0;
    await a.ask('go to my next class');
    const r = await a.done(300000);
    console.log(`WANT ${want} GOT ${await url()}`, site.state.moodle.join(' '), r.log.join('\n'));
    assert.match(await url(), new RegExp(`id=${want}$`));
    assert.equal(r.status, 'completed');
  }
});
