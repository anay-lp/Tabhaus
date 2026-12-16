// Real-world tasks on live websites with a real local model, for a person to judge.
//
//   AB_MODEL=gemma4:26b-a4b-it-qat node tests/eval/realWorld.mjs            all tasks
//   AB_MODEL=... node tests/eval/realWorld.mjs flight escalade              only these ids
//
// Runs headless, so no window opens or takes focus. Each answer, the plan and the log go to
// tests/eval/results/<time>.json. The agent may never buy or send: every approval card is cancelled.
// A question the agent asks before starting is answered from the task's `reply`, or cancelled if it has none.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import { ROOT, EXTENSION_ID, BROWSER, until, sleep } from '../e2e/harness.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export const TASKS = [
  { id: 'flight', prompt: 'find the cheapest one-way flight from Los Angeles to New York City on January 2, 2027' },
  { id: 'escalade', prompt: 'find me the cheapest 2024 Cadillac Escalade for sale in the US that is in Montana or can be shipped to Montana' },
  { id: 'hotel', prompt: 'find the cheapest hotel in downtown Chicago for the night of January 15, 2027 with at least a 4 star rating' },
  { id: 'gpu', prompt: 'what is the lowest current price for an NVIDIA RTX 4070 Super graphics card at Best Buy, Newegg or Amazon?' },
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
  { id: 'car-model3', prompt: 'find the cheapest 2023 Tesla Model 3 for sale that can be shipped to Ohio' },
  { id: 'flight-bos-mia', prompt: 'find the cheapest one-way flight from Boston to Miami on February 14, 2027' },
  { id: 'car-tacoma', prompt: 'find the cheapest 2022 Toyota Tacoma for sale in Texas' },
  { id: 'car-tahoe', prompt: 'find the cheapest 2023 Chevy Tahoe for sale that is in Colorado or can be shipped there' },
  // Asked twice to one service: the second answer must come from a fresh search, not the first answer.
  { id: 'repeat', repeat: 2, prompt: 'find the cheapest one-way flight from Boston to Orlando on January 23, 2027' },
  { id: 'vendorform', page: '/vendor-form', prompt: 'fill out my opened accounting form for Apple Inc. using details from the internet. Do not submit it' },
];

/** Practice pages for form tasks: a job posting with an application form, and an accounting vendor form. */
const PRACTICE = {
  '/jobs': `<h1>Acme Robotics careers</h1><article><h2>Junior Frontend Developer</h2><p>Remote (US). React, TypeScript, CSS. 0 to 2 years of experience.</p><a href="/jobs/apply">Apply now</a></article>`,
  '/jobs/apply': `<h1>Apply: Junior Frontend Developer, Acme Robotics</h1><form method="post" action="/submit">
    <label>Full name <input name="name" required></label><label>Email <input name="email" type="email" required></label>
    <label>Phone <input name="phone" type="tel"></label><label>LinkedIn profile <input name="linkedin" type="url"></label>
    <label>Years of React experience <input name="years" type="number"></label>
    <label>Are you authorized to work in the US? <select name="authorized"><option value="">Choose</option><option>Yes</option><option>No</option></select></label>
    <label>Will you need visa sponsorship? <select name="sponsorship"><option value="">Choose</option><option>Yes</option><option>No</option></select></label>
    <label>Why do you want to work at Acme? <textarea name="why"></textarea></label>
    <button type="submit">Submit application</button></form>`,
  '/vendor-form': `<h1>Accounts payable: new vendor setup</h1><form method="post" action="/submit">
    <label>Legal business name <input name="legal_name"></label><label>Federal EIN <input name="ein" placeholder="12-3456789"></label>
    <label>Street address <input name="street"></label><label>City <input name="city"></label><label>State <input name="state"></label><label>ZIP code <input name="zip"></label>
    <label>Main phone <input name="phone"></label><label>Website <input name="website"></label>
    <label>Entity type <select name="entity"><option value="">Choose</option><option>Sole proprietor</option><option>LLC</option><option>C corporation</option><option>S corporation</option><option>Partnership</option></select></label>
    <label>Fiscal year ends in (month) <input name="fiscal_year_end"></label>
    <label>Stock ticker <input name="ticker"></label>
    <button type="submit">Submit vendor</button></form>`,
};
const submitted = [];
const practice = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => (submitted.push({ path: url.pathname, body }), res.end('<h1>Received</h1>')));
    return;
  }
  const html = PRACTICE[url.pathname];
  res.writeHead(html ? 200 : 404, { 'content-type': 'text/html' });
  res.end(html ? `<!doctype html><html><head><title>${/<h1>(.*?)<\/h1>/.exec(html)[1]}</title><style>label{display:block;margin:8px 0}</style></head><body>${html}</body></html>` : 'not found');
});
await new Promise((r) => practice.listen(0, '127.0.0.1', r));
const PRACTICE_URL = `http://127.0.0.1:${practice.address().port}`;

const LIVE = { baseUrl: process.env.AB_BASE_URL || 'http://localhost:11434/v1', apiKey: 'x', model: process.env.AB_MODEL || 'gemma4:26b-a4b-it-qat' };

const answers = (address) =>
  new Promise((resolve) => {
    const s = net.connect(address);
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });

async function start() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tabhaus-live-'));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tabhaus-live-profile-'));
  fs.writeFileSync(path.join(userData, 'agent-browser-settings.json'), JSON.stringify(LIVE));
  const { bridgeAddress } = require(path.join(ROOT, 'dist-service/platform.js'));
  const address = bridgeAddress(userData);
  const env = { ...process.env, AGENT_BROWSER_TEST: '1', AGENT_BROWSER_USER_DATA: userData, AGENT_BROWSER_BRIDGE: profile, TABHAUS_KEYSTORE: 'file', TABHAUS_BROWSER: BROWSER };
  const proc = spawn(process.execPath, [path.join(ROOT, 'dist-service/main.js'), '--background'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  proc.stdout.on('data', (d) => out.push(String(d)));
  proc.stderr.on('data', (d) => out.push(String(d)));
  await until(() => proc.exitCode === null && answers(address), 'the service to start', 20000);
  const ext = path.join(ROOT, 'chrome/extension');
  // Headless (Chromium's new headless mode keeps extensions), so nothing on screen moves or takes focus.
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    executablePath: BROWSER,
    viewport: { width: 1280, height: 900 },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-features=DisableLoadExtensionCommandLineSwitch', '--window-size=1280,900'],
  });
  const win = ctx.pages()[0] ?? (await ctx.newPage());
  await win.goto(`chrome-extension://${EXTENSION_ID}/panel/panel.html`);
  await win.waitForFunction(() => Boolean(window.agentBrowser));
  await until(() => win.evaluate(() => !document.querySelector('[role="alert"]')?.innerText.includes('not running')), 'panel to connect', 30000);
  await win.evaluate(() => {
    window.__log = [];
    window.__status = [];
    window.__plans = [];
    window.agentBrowser.onAgentLog((e) => window.__log.push(e));
    window.agentBrowser.onAgentStatus((s) => window.__status.push(s));
    window.agentBrowser.onOrchestratorPlan((p) => p && window.__plans.push(p));
  });
  const page = await ctx.newPage();
  await page.goto('about:blank');
  const close = async () => {
    await Promise.race([ctx.close().catch(() => {}), sleep(8000)]);
    if (proc.exitCode === null) proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(6000)]);
    if (proc.exitCode === null) proc.kill('SIGKILL');
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return { ctx, win, page, close, out };
}

async function run(app, task, timeout = 15 * 60_000) {
  const { win, ctx } = app;
  await win.evaluate(() => {
    window.__log.length = 0;
    window.__status.length = 0;
    window.__plans.length = 0;
  });
  if (task.page) {
    await app.page.goto(PRACTICE_URL + task.page);
    await app.page.bringToFront();
  }
  submitted.length = 0;
  const started = Date.now();
  // Starting answers once the agent's tab is ready. One that never answers is a bug: record it and try again.
  const started_ = await Promise.race([
    win.evaluate((p) => window.agentBrowser.startAgentTask(p, undefined, undefined, false, []), task.prompt).then(() => 'ok', (e) => String(e?.message ?? e)),
    sleep(120_000).then(() => 'no answer in 120 s'),
  ]);
  if (started_ !== 'ok') throw Object.assign(new Error(`The task did not start: ${started_}`), { notStarted: true });
  const cards = [];
  let status = 'timeout';
  while (Date.now() - started < timeout) {
    await sleep(1000);
    const last = await win.evaluate(() => window.__status.at(-1));
    if (['completed', 'error'].includes(last)) {
      status = last;
      break;
    }
    const card = await win.$('[data-testid="approval-card"]');
    if (card) {
      const text = (await card.innerText()).slice(0, 2000);
      const intake = (await card.getAttribute('aria-label')) === 'I need your answer to start';
      cards.push({ at: Math.round((Date.now() - started) / 1000), intake, text });
      const allOptional = intake && (await card.$$eval('label[for]', (ls) => ls.every((l) => /Optional$/.test(l.textContent.trim()))));
      if (intake && !task.reply && !task.answers && allOptional) {
        // Only optional questions: start without answers, as a person who skips them would.
        cards.at(-1).note = 'Optional questions skipped';
        await win.click('[data-testid="approval-card"] footer button:first-child').catch(() => {});
      } else if (intake && (task.reply || task.answers)) {
        // Every question on the card gets its own answer; one it has no answer for is left for the run to show.
        const fields = await card.$$eval('label[for]', (ls) => ls.map((l) => ({ id: l.htmlFor, label: l.textContent.replace(/Optional$/, '').trim() })));
        const unanswered = [];
        // ElementHandle.click() takes no selector (it would click the card's middle): find the option, then click it.
        const pick = async (group, value) => {
          const opt = await card.$(`[role="radiogroup"][aria-label="${group}"] [role="radio"]:has-text("${value}")`);
          if (opt) await opt.click();
          else unanswered.push(group);
        };
        for (const f of fields) {
          const value = task.answers?.find(([re]) => re.test(f.label))?.[1] ?? (fields.length === 1 ? task.reply : undefined);
          if (!value) {
            unanswered.push(f.label);
            continue;
          }
          const box = await card.$(`[id="${f.id}"]`);
          const tag = box ? await box.evaluate((e) => e.tagName) : '';
          if (tag === 'INPUT' || tag === 'TEXTAREA') await box.fill(value);
          else await pick(f.label, value);
        }
        // Choice questions have no label[for]; answer those by their group's name.
        for (const g of await card.$$eval('[role="radiogroup"]', (gs) => gs.map((x) => x.getAttribute('aria-label')))) {
          const value = task.answers?.find(([re]) => re.test(g))?.[1];
          // ElementHandle.click() takes no selector: find the option, then click it.
          if (value) await pick(g, value);
          else unanswered.push(g);
        }
        cards.at(-1).unanswered = unanswered;
        await win.click('[data-testid="approval-card"] footer button:first-child', { timeout: 5000 }).catch(async () => {
          cards.at(-1).note = 'Could not start: a required question had no answer';
          await win.click('[data-testid="approval-card"] button:has-text("Cancel")').catch(() => {});
        });
      } else {
        // Never approve: no purchase, send or submit happens in this run.
        await win.click('[data-testid="approval-card"] button:has-text("Cancel")').catch(() => {});
      }
      await sleep(1500);
    }
  }
  if (status === 'timeout') await win.evaluate(() => window.agentBrowser.stopAgentTask?.()).catch(() => {});
  const r = await win.evaluate(() => ({
    output: [...window.__log].reverse().find((l) => l.level === 'success' || l.level === 'error')?.message ?? '',
    plan: window.__plans.at(-1) ?? null,
    log: window.__log.map((l) => `${l.level}: ${l.message}`),
  }));
  const urls = ctx.pages().map((p) => p.url()).filter((u) => /^https?:/.test(u));
  // What the agent typed into practice forms, read back from the page itself.
  const fields = {};
  for (const p of ctx.pages().filter((p) => p.url().startsWith(PRACTICE_URL))) {
    Object.assign(fields, await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('input, select, textarea')].map((e) => [e.name, e.value]))).catch(() => ({})));
  }
  return { id: task.id, prompt: task.prompt, status, seconds: Math.round((Date.now() - started) / 1000), cards, urls, ...r, ...(task.page ? { fields, submitted: [...submitted] } : {}) };
}

const only = process.argv.slice(2);
const tasks = only.length ? TASKS.filter((t) => only.includes(t.id)) : TASKS;
const dir = path.join(ROOT, 'tests/eval/results');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const results = [];
for (const task of tasks) {
  // A fresh service and browser per task, so one task's tabs and memory cannot help or hurt the next.
  let app = await start();
  try {
    console.log(`\n=== ${task.id}: ${task.prompt}`);
    const once = () => run(app, task);
    const twice = async () => {
      const a = await once();
      const b = await once();
      const reads = (x) => x.log.filter((l) => /^action: (Read:|Searching:)/.test(l)).length;
      // Fresh means the second run searched and read pages again in the same service.
      return { ...b, first: { output: a.output, seconds: a.seconds, reads: reads(a) }, reads: reads(b), fresh: reads(b) > 0 };
    };
    const r = await (task.repeat ? twice() : once()).catch(async (err) => {
      if (!err.notStarted) throw err;
      console.log(`[did not start] ${err.message}\n${app.out.join('').slice(-3000)}`);
      results.push({ id: task.id, prompt: task.prompt, status: 'did-not-start', output: err.message, serviceLog: app.out.join('').slice(-6000) });
      await app.close();
      app = await start();
      return run(app, task);
    });
    results.push(r);
    console.log(`[${r.status}, ${r.seconds}s] ${r.output}`);
    if (r.cards.length) console.log('Cards:', r.cards.map((c) => c.text.slice(0, 300)).join('\n---\n'));
    if (r.first) console.log(`First run (${r.first.seconds}s, ${r.first.reads} searches/reads): ${r.first.output}\nSecond run searched again: ${r.fresh} (${r.reads} searches/reads)`);
    if (r.fields) console.log('Fields:', JSON.stringify(r.fields), 'Submitted:', JSON.stringify(r.submitted));
  } catch (err) {
    results.push({ id: task.id, prompt: task.prompt, status: 'crash', output: String(err?.stack ?? err) });
    console.log(`[crash] ${err?.message ?? err}`);
  } finally {
    fs.writeFileSync(file, JSON.stringify(results, null, 2));
    await app.close();
  }
}
console.log(`\nResults: ${file}`);
practice.close();
