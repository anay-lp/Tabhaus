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
];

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
      if (intake && task.reply) {
        await win.fill('[data-testid="approval-card"] textarea, [data-testid="approval-card"] input', task.reply).catch(() => {});
        await win.click('[data-testid="approval-card"] footer button:first-child');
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
  return { id: task.id, prompt: task.prompt, status, seconds: Math.round((Date.now() - started) / 1000), cards, urls, ...r };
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
    const r = await run(app, task).catch(async (err) => {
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
  } catch (err) {
    results.push({ id: task.id, prompt: task.prompt, status: 'crash', output: String(err?.stack ?? err) });
    console.log(`[crash] ${err?.message ?? err}`);
  } finally {
    fs.writeFileSync(file, JSON.stringify(results, null, 2));
    await app.close();
  }
}
console.log(`\nResults: ${file}`);
