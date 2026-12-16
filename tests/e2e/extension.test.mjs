// The side panel in a real browser. AB_BROWSER=/path/to/browser runs it elsewhere (a scratch profile, never the user's).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launch, startModel, startSite, until, sleep, ROOT, EXTENSION_ID as ID, BROWSER } from './harness.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

let site, model, a, ctx, panel, page, dir;
const openBrowser = () => {
  const ext = path.join(ROOT, 'chrome/extension');
  return chromium.launchPersistentContext(dir, {
    headless: false,
    executablePath: BROWSER,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-features=DisableLoadExtensionCommandLineSwitch', '--window-size=1100,800'],
  });
};
before(async () => {
  site = await startSite();
  model = await startModel();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-ext-'));
  // Only the background service: the extension must work with no Tabhaus window at all.
  a = await launch({ site, model, env: { AGENT_BROWSER_BRIDGE: dir }, browser: false });
  ctx = await openBrowser();
  panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${ID}/panel/panel.html`);
  page = await ctx.newPage();
});
after(async () => {
  await ctx?.close().catch(() => {});
  await a?.close();
  site?.server.close();
  model?.server.close();
  site?.server.closeAllConnections();
  model?.server.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true });
});

const text = () => panel.evaluate(() => document.body.innerText);
const ask = async (q) => {
  await page.bringToFront();
  await panel.evaluate((t) => {
    const el = document.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, t);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, q);
  await sleep(150);
  await panel.evaluate(() => document.querySelector('[aria-label="Send"]').click());
  await until(async () => ['Working', 'Needs your answer'].includes(await status()), 'start', 8000);
};
const press = (label) => panel.evaluate((l) => [...document.querySelectorAll('[data-testid="approval-card"] button')].find((b) => b.innerText.includes(l)).click(), label);
const status = () => panel.evaluate(() => document.querySelector('[role="status"]').innerText);
const finished = (t = 60000) => until(async () => ['Done', 'Not finished'].includes(await status()), 'finish', t);
const card = () => until(() => panel.evaluate(() => document.querySelector('[data-testid="approval-card"]')?.innerText), 'approval');

test('connects to the app and renders', async () => {
  await until(async () => /What can I take off your plate/.test(await text()), 'panel');
  await until(() => panel.evaluate(() => new Promise((r) => {
    const p = chrome.runtime.connect({ name: 'panel' });
    p.onMessage.addListener((m) => m.event === 'connection' && (r(m.connected), p.disconnect()));
  })), 'connection', 20000);
});

test('works in the tab the user is on, shows visuals, gates the commit, clicks once', async () => {
  site.state.orders = 0;
  await page.goto(`${site.url}/shop`);
  let n = 0;
  model.ctl.browser = (c) => [
    () => ({ thought: 't', action: 'type', target: c.user.match(/\[(ag-\d+)\] <input[^\n]*Coupon/)?.[1] ?? '', value: 'SAVE10' }),
    () => ({ thought: 'c', action: 'click', target: c.user.match(/\[(ag-\d+)\] <button[^\n]*Place order/)?.[1] ?? '', value: '' }),
    () => ({ thought: 'd', action: 'done', target: '', value: 'Order placed with the coupon.' }),
  ][Math.min(n++, 2)]();
  await ask('type the coupon and place the order on this page');
  if (/need your answer/i.test(await card())) await press('Save and start');
  await until(async () => /Place order/.test(await card()), 'order approval');
  assert.equal(site.state.orders, 0);
  assert.equal(await page.inputValue('#coupon'), 'SAVE10');
  assert.ok(await page.evaluate(() => document.getElementById('agent-visuals-root').shadowRoot.getElementById('__agent_cursor__').classList.contains('active')));
  await press('Approve');
  await finished();
  assert.match(await text(), /Order placed with the coupon/);
  assert.equal(site.state.orders, 1);
  await until(() => page.evaluate(() => document.getElementById('agent-visuals-root').shadowRoot.getElementById('__agent_hud__').style.display === 'none'), 'cleanup', 8000);
});

test('email with approval, real typing in a rich editor', async () => {
  site.state.emails.length = 0;
  await page.goto(`${site.url}/mail`);
  await ask('email sam@example.com about lunch on Friday');
  await until(async () => /need your answer|Lunch on Friday/i.test(await card()), 'card');
  if (/need your answer/i.test(await card())) {
    await panel.evaluate(() => {
      for (const el of document.querySelectorAll('[data-testid="approval-card"] input')) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Riley');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await sleep(150);
    await press('Save and start');
    await until(async () => /Lunch on Friday/.test(await card()), 'preview');
  }
  await press('Approve');
  await finished();
  assert.equal(site.state.emails.length, 1);
  assert.equal(site.state.emails[0].to, 'sam@example.com');
});

test('other work stays in a background tab, even when a link opens a new one', async () => {
  await page.goto(`${site.url}/shop?blank`);
  let n = 0;
  model.ctl.browser = (c) => (++n === 1 ? { thought: 'c', action: 'click', target: c.user.match(/\[(ag-\d+)\] <a[^\n]*Details/)?.[1] ?? '', value: '' } : { thought: 'd', action: 'done', target: '', value: 'Saw it.' });
  const front = () => panel.evaluate(() => chrome.tabs.query({ active: true, lastFocusedWindow: true }).then((t) => t[0]?.url));
  const mine = await front().catch(() => '');
  await ask('open the details of the alpha product');
  const urls = new Set();
  for (let i = 0; i < 400 && !['Done', 'Not finished'].includes(await status()); i++) { urls.add(await front()); await sleep(100); }
  assert.equal(await status(), 'Done');
  assert.ok(page.url().endsWith('/shop?blank'), page.url());
  assert.equal(await front(), page.url(), String(mine));
  assert.ok([...urls].every((u) => u === page.url() || !u), [...urls].join(' '));
  const all = await panel.evaluate(() => chrome.tabs.query({}).then((t) => t.map((x) => [x.url, x.active])));
  assert.ok(all.some(([u, on]) => u.includes('/article/alpha') && !on), JSON.stringify(all));
});

test('canvas game through real input', async () => {
  await page.goto(`${site.url}/game`);
  await ask('play the game until 10');
  await finished(120000);
  assert.match(await text(), /Score went from 0 to [1-9]/);
  assert.ok(await page.evaluate(() => window.__trusted && window.__keys.length > 3));
});

test('a link that opens a new tab keeps the agent on the right page', async () => {
  await page.goto(`${site.url}/shop`);
  await page.evaluate(() => document.querySelector('a[href="/article/alpha"]').setAttribute('target', '_blank'));
  const count = ctx.pages().length;
  let n = 0;
  model.ctl.browser = (c) => (++n === 1 ? { thought: 'c', action: 'click', target: c.user.match(/\[(ag-\d+)\] <a[^\n]*Details/)?.[1] ?? '', value: '' } : { thought: 'd', action: 'done', target: '', value: 'Saw it.' });
  await ask('click details on this page');
  await finished();
  await until(() => page.url().includes('/article/alpha'), 'same tab');
  await until(() => ctx.pages().length === count, 'extra tab closed', 4000);
});

test('stop works and the debugger lets go of the tab', async () => {
  await page.goto(`${site.url}/mail`);
  await ask('email sam@example.com about lunch on Friday');
  await card();
  await panel.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Stop').click());
  await until(async () => (await status()) === 'Ready', 'stopped');
  await until(() => panel.evaluate(() => !document.querySelector('[data-testid="approval-card"]')), 'card gone');
  await sleep(4500);
  // Attaching again fails only while the extension still holds the tab.
  const held = await panel.evaluate(async () => {
    const out = [];
    for (const t of await chrome.tabs.query({})) {
      if (!/\/mail/.test(t.url)) continue;
      try {
        await chrome.debugger.attach({ tabId: t.id }, '1.3');
        await chrome.debugger.detach({ tabId: t.id });
        out.push(false);
      } catch { out.push(true); }
    }
    return out;
  });
  assert.ok(held.length && !held.includes(true), String(held));
});

test('closing and reopening the panel mid-task keeps the task, and follow-ups wait their turn', async () => {
  await page.goto(`${site.url}/mail`);
  await ask('email sam@example.com about lunch on Friday');
  await card();
  await panel.reload();
  await until(async () => (await status().catch(() => '')) === 'Needs your answer', 'status restored', 10000);
  assert.match(await card(), /Friday|lunch/i);
  await panel.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Stop').click());
  await until(async () => (await status()) === 'Ready', 'stopped');
  await until(() => panel.evaluate(() => document.querySelector('[data-testid="unfinished"]')?.innerText), 'resume offer', 8000);
  await panel.evaluate(() => document.querySelector('[data-testid="unfinished"] [aria-label="Dismiss"]').click());
  // A slow task, so there is time to line up the next one.
  let n = 0;
  model.ctl.delay = 700;
  model.ctl.browser = () => (n++ < 2 ? { thought: 'w', action: 'wait', target: '', value: String(n) } : { thought: 'd', action: 'done', target: '', value: 'First finished.' });
  await page.goto(`${site.url}/shop`);
  await ask('look around on this page');
  await panel.evaluate(() => {
    const el = document.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'hello');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(150);
  await panel.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Do next').click());
  await until(async () => /Next: hello/.test(await text()), 'queued', 2000);
  await until(async () => /Hello from the local model/.test(await text()), 'queued task ran', 30000);
  model.ctl.delay = 0;
  assert.match(await text(), /First finished/);
});

test('Do next survives closing the panel: the app runs it on its own', async () => {
  let n = 0;
  model.ctl.delay = 700;
  model.ctl.browser = () => (n++ < 2 ? { thought: 'w', action: 'wait', target: '', value: String(n) } : { thought: 'd', action: 'done', target: '', value: 'First finished.' });
  await page.goto(`${site.url}/shop`);
  await ask('look around on this page');
  await panel.evaluate(() => {
    const el = document.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'hello');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(150);
  await panel.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Do next').click());
  await until(async () => /Next: hello/.test(await text()), 'queued', 2000);
  const before = model.ctl.calls.length;
  await panel.close();
  await until(() => model.ctl.calls.slice(before).some((c) => c.schema?.properties?.response), 'queued task ran with the panel closed', 30000);
  model.ctl.delay = 0;
  panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${ID}/panel/panel.html`);
  await until(() => panel.evaluate(() => window.agentBrowser.getAgentState().then((s) => JSON.stringify(s.logs).includes('Hello from the local model') && s.queue.length === 0)), 'result kept for the reopened panel', 15000);
});

test('a confirm dialog does not freeze the agent and is never accepted', async () => {
  site.state.confirmed = 0;
  await page.goto(`${site.url}/confirm`);
  let n = 0;
  let saw = '';
  model.ctl.browser = (c) => {
    if (++n === 1) return { thought: 'c', action: 'click', target: c.user.match(/\[(ag-\d+)\] <button[^\n]*Continue/)?.[1] ?? '', value: '' };
    saw = c.user;
    return { thought: 'd', action: 'done', target: '', value: 'Clicked continue.' };
  };
  await ask('click continue on this page');
  await finished(30000);
  assert.equal(site.state.confirmed, 0);
  assert.equal(await page.textContent('#r'), 'asked');
  assert.match(saw, /pop-up \(confirm\) "Submit your answers now\?" and it was cancelled/);
});

test('a form that targets a new tab is kept in the agent\'s tab, no extra tab ever opens', async () => {
  await page.goto(`${site.url}/formblank`);
  let created = 0;
  const count = () => created++;
  ctx.on('page', count);
  let n = 0;
  model.ctl.browser = (c) => (++n === 1 ? { thought: 'g', action: 'click', target: c.user.match(/\[(ag-\d+)\] <button[^\n]*Go/)?.[1] ?? '', value: '' } : { thought: 'd', action: 'done', target: '', value: 'Opened.' });
  await ask('click go on this page');
  await finished();
  await until(() => page.url().includes('/article/alpha'), 'same tab');
  ctx.off('page', count);
  assert.equal(created, 0);
});

test('the page never learns about the extension, and unlisted calls are refused', async () => {
  assert.equal(await page.evaluate(() => typeof window.agentBrowser), 'undefined');
  const err = await panel.evaluate(() => new Promise((r) => {
    const p = chrome.runtime.connect({ name: 'panel' });
    p.onMessage.addListener((m) => m.event === 'reply' && r(m.error));
    p.postMessage({ rpc: 999, method: 'readPasswordFile', args: [] });
  }));
  assert.match(err, /Not allowed/);
});

test('the agent runs as a plain background service, with no window of its own', async () => {
  assert.equal(a.proc.exitCode, null);
  assert.deepEqual(a.proc.spawnargs.slice(1).map((x) => path.basename(x)), ['main.js', '--background']);
  assert.equal(a.output.join('').match(/electron/i), null);
});

test('a call sent the moment the browser starts is answered, never lost', async () => {
  // The worker connects on load and again when a panel opens; a call made in between used to vanish.
  for (let i = 0; i < 6; i++) {
    await ctx.close();
    ctx = await openBrowser();
    panel = await ctx.newPage();
    await panel.goto(`chrome-extension://${ID}/panel/panel.html`);
    await panel.waitForFunction(() => Boolean(window.agentBrowser));
    const r = await Promise.race([
      panel.evaluate(() => window.agentBrowser.getAgentState().then(() => 'answered', (e) => e.message)),
      sleep(20000).then(() => 'no answer'),
    ]);
    assert.equal(r, 'answered', `start ${i + 1}`);
  }
});

test('says so when the app is closed', async () => {
  await a.close();
  await until(async () => /local service is not running/.test(await text()), 'notice', 10000);
});
