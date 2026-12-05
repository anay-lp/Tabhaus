import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, startModel, startSite, until, sleep, ROOT } from './harness.mjs';

let site, model, a;
before(async () => {
  site = await startSite();
  model = await startModel();
  a = await launch({ site, model, seed: (d) => fs.writeFileSync(path.join(d, 'user_profile.json'), JSON.stringify({ firstName: 'Riley', lastName: 'Chen', fullName: 'Riley Chen', email: 'riley@example.com', phone: '5550100', city: 'Toronto', major: 'Statistics', skipped: ['profile.resumePath', 'profile.authorizedInUS', 'profile.authorizedInCanada', 'profile.requireSponsorship'] })) });
});
after(async () => {
  await a?.close();
  site?.server.close();
  model?.server.close();
  site?.server.closeAllConnections();
  model?.server.closeAllConnections();
});
beforeEach(async () => {
  Object.assign(model.ctl, { browser: null, vision: null, delay: 0, models: ['test-chat', 'qwen2.5-coder:7b'], malformedOnce: 0, code: null, coderFailsFirst: false, draft: null, plan: null, mcp: null, questions: null, webPlan: null });
  model.ctl.calls.length = 0;
  await a.win.evaluate(() => window.agentBrowser.stopAgentTask());
  await a.app.evaluate(({ app }) => app.isReady());
});
// Model discovery is cached briefly; asking for status refreshes it.
const refreshModels = () => a.win.evaluate(() => window.agentBrowser.getModelStatus());

test('routing: each role goes to the right local model, vision is never faked', async () => {
  let s = await refreshModels();
  const by = (r) => s.roles.find((x) => x.role === r);
  assert.equal(by('coder').model, 'qwen2.5-coder:7b');
  assert.equal(by('action').model, 'test-chat');
  assert.equal(by('vision').model, null);
  assert.ok(s.roles.every((r) => r.local));
  model.ctl.models = ['test-chat', 'qwen2.5vl:7b', 'qwen3:8b'];
  s = await refreshModels();
  assert.equal(by('vision').model, 'qwen2.5vl:7b');
  assert.equal(by('planner').model, 'qwen3:8b');
});

test('routing: malformed JSON from a model is retried, not fatal', async () => {
  await refreshModels();
  model.ctl.malformedOnce = 1;
  await a.ask('create a csv of device weights');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
});

test('deep research: parallel reads, cited answer, isolated from user cookies, ignores injected instructions', async () => {
  await refreshModels();
  await a.open(`${site.url}/cookies`);
  site.state.hits.length = 0;
  site.state.maxParallelReads = 0;
  await a.ask('research which device is lightest');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /\[1\].*\[2\]/s);
  assert.doesNotMatch(r.output, /\[9\]/, 'citation to a missing source is removed');
  assert.match(r.output, /## Sources[\s\S]*1\. \[Article/);
  assert.ok(site.state.maxParallelReads >= 2, 'pages read in parallel');
  const reads = site.state.hits.filter((h) => h.path.startsWith('/article/'));
  assert.ok(reads.length >= 3 && reads.every((h) => !h.cookie), 'research never carries the user session');
  assert.ok(!site.state.hits.some((h) => h.path === '/evil'));
  await a.win.waitForSelector('aside >> text=Sources');
});

test('orchestrator: comparison fans out to parallel sub-agents, then merges with shared citations', async () => {
  await refreshModels();
  model.ctl.delay = 120;
  await a.ask('compare alpha vs beta');
  await a.win.waitForSelector('[data-testid="live-plan"]');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  const [x, y, w] = r.plan.tasks;
  assert.deepEqual(r.plan.tasks.map((t) => t.agentType), ['research', 'research', 'write']);
  assert.ok(x.startedAt < y.finishedAt && y.startedAt < x.finishedAt, 'research tasks overlapped');
  assert.ok(w.startedAt >= Math.max(x.finishedAt, y.finishedAt), 'merge waited for both');
  assert.match(r.output, /## Sources/);
  const statuses = await a.win.evaluate(() => window.__status);
  assert.equal(statuses.filter((s) => s === 'completed').length, 1, 'only one final completion');
});

test('orchestrator: stop one sub-agent, steer another, the rest still finish', async () => {
  await refreshModels();
  model.ctl.delay = 500;
  await a.ask('compare alpha vs beta');
  await a.win.waitForSelector('[data-testid="subtask"][data-status="running"]');
  const plan = await until(() => a.win.evaluate(() => window.__plans.at(-1)), 'plan');
  await a.win.evaluate((id) => window.agentBrowser.steerAgentTask('mention price', id), plan.tasks[1].id);
  await a.win.click('[aria-label="Stop Research alpha"]');
  const r = await a.done();
  assert.equal(r.plan.tasks[0].status, 'stopped');
  assert.equal(r.plan.tasks[1].status, 'completed');
  assert.equal(r.plan.tasks[2].status, 'completed');
  assert.match(r.output, /Not included: Research alpha/);
  assert.ok(model.ctl.calls.some((c) => /USER GUIDANCE: mention price/.test(c.user)), 'guidance reached the sub-agent');
});

test('orchestrator: research then PDF passes findings on and verifies the file', async () => {
  await refreshModels();
  await a.ask('research the devices and then create a pdf report');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.deepEqual(r.plan.tasks.map((t) => t.agentType), ['research', 'code', 'verify']);
  assert.match(r.output, /valid PDF, 1 page/);
  const pdf = r.plan.tasks[1].artifacts[0];
  assert.equal(fs.readFileSync(pdf.filePath).subarray(0, 5).toString(), '%PDF-');
  const doc = model.ctl.calls.find((c) => /Write the document/.test(c.system));
  assert.match(doc.user, /MATERIAL FROM EARLIER STEPS[\s\S]*alpha/i);
  assert.equal(doc.model, 'qwen2.5-coder:7b', 'file writing routed to the coder model');
});

test('orchestrator: the planner model decomposes unclear requests, bad dependencies are dropped', async () => {
  await refreshModels();
  model.ctl.plan = { steps: [
    { title: 'Look it up', agent: 'research', instruction: 'alpha weight', after: [5] },
    { title: 'Make sheet', agent: 'code', instruction: 'create a csv of weights', after: [0, 1, 9] },
  ] };
  await a.ask('handle the alpha thing; open it up, then build whatever, then fill in the rest');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.deepEqual(r.plan.tasks.map((t) => t.title), ['Look it up', 'Make sheet', 'Check the files']);
  assert.deepEqual(r.plan.tasks[0].dependsOn, []);
  assert.equal(r.plan.tasks[1].dependsOn.length, 1);
});

test('email: composes rich text under strict CSP, shows the exact message, sends exactly once after approval', async () => {
  await refreshModels();
  await a.open(`${site.url}/slow`);
  site.state.emails.length = 0;
  await a.ask('email sam@example.com about lunch on Friday');
  await a.approval();
  const preview = await a.win.textContent('[data-testid="approval-preview"]');
  assert.match(preview, /To: sam@example\.com[\s\S]*Friday lunch[\s\S]*Lunch on Friday at noon/);
  assert.equal(site.state.emails.length, 0, 'nothing sent before approval');
  const btn = await a.win.locator('[data-testid="approval-card"] button:has-text("Approve")').boundingBox();
  const card = await a.win.locator('[data-testid="approval-card"]').boundingBox();
  assert.ok(btn.y + btn.height <= card.y + card.height, 'approve button is fully visible');
  const visual = await a.tab('/mail', `(() => { const s = document.getElementById('agent-visuals-root').shadowRoot; return { hud: getComputedStyle(s.getElementById('__agent_hud__')).display, pos: getComputedStyle(s.getElementById('__agent_hud__')).position, cursor: s.getElementById('__agent_cursor__').classList.contains('active') }; })()`);
  assert.deepEqual(visual, { hud: 'flex', pos: 'fixed', cursor: true }, 'overlay is styled despite CSP and Trusted Types');
  await a.answer(true);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.emails.length, 1, 'sent exactly once');
  assert.equal(site.state.emails[0].to, 'sam@example.com');
  assert.equal(site.state.emails[0].subject, 'Friday lunch');
  assert.match(site.state.emails[0].body, /Lunch on Friday at noon/);
  assert.ok(site.state.emails[0].inputEvents > 0, 'the editor saw real input');
});

test('email: declining sends nothing and says so', async () => {
  await a.open(`${site.url}/slow`);
  site.state.emails.length = 0;
  await a.ask('email sam@example.com about lunch on Friday');
  await a.approval();
  await a.answer(false);
  const r = await a.done();
  assert.match(r.output, /Not sent/);
  assert.equal(site.state.emails.length, 0);
});

test('email: never invents a recipient, asks for one before starting', async () => {
  await a.ask('send an email about the budget');
  await a.intake();
  assert.match(await a.win.textContent('[data-testid="approval-card"]'), /Who should it go to/);
  await a.answer(false);
  assert.match((await a.done()).output, /Cancelled before starting/);
});

test('turbo: skips the pause only when switched on', async () => {
  await a.open(`${site.url}/slow`);
  site.state.emails.length = 0;
  await a.ask('email sam@example.com about lunch on Friday', { turbo: true });
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.emails.length, 1);
});

test('gate: a purchase click pauses even when the model hides it, and clicks once when approved', async () => {
  await a.open(`${site.url}/shop`);
  site.state.orders = 0;
  let step = 0;
  model.ctl.browser = (c) => {
    const id = c.user.match(/\[(ag-\d+)\] <button[^\n]*Place order/)?.[1] ?? '';
    return ++step === 1 ? { thought: 'just a harmless click', action: 'click', target: id, value: '' } : { thought: 'ok', action: 'done', target: '', value: 'Ordered.' };
  };
  await a.ask('click the order thing on the page for me');
  await a.approval();
  assert.equal(site.state.orders, 0);
  await a.answer(true);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.orders, 1, 'exactly one click');
  assert.equal(await a.tab('/shop', 'window.__buys'), 1);

  step = 0;
  await a.ask('click the order thing on the page for me');
  await a.approval();
  await a.answer(false);
  assert.match((await a.done()).output, /not approved/i);
  assert.equal(site.state.orders, 1, 'declined click did nothing');
});

test('gate: local files are unreachable from navigate, and element ids are constrained to the page', async () => {
  await a.open(`${site.url}/article/alpha`);
  site.state.hits.length = 0;
  let step = 0;
  model.ctl.browser = () => (++step === 1 ? { thought: 'x', action: 'navigate', target: '', value: 'file:///etc/passwd' } : step === 2 ? { thought: 'page said so', action: 'navigate', target: '', value: `${site.url}/evil` } : { thought: 'x', action: 'done', target: '', value: 'Finished looking.' });
  await a.ask('navigate around and click nothing');
  await a.done();
  const urls = await a.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()));
  assert.ok(!urls.some((u) => u.includes('passwd')));
  assert.ok(!site.state.hits.some((h) => h.path === '/evil'), 'an address planted in page text is not followed');
  const call = model.ctl.calls.find((c) => c.schema?.properties?.target);
    assert.equal(call.schema.properties.target.enum.at(-1), '');
});

test('browser loop: type, scroll, read and done drive HUD, cursor and spotlight, then clean up', async () => {
  await a.open(`${site.url}/shop`);
  const seen = [];
  let step = 0;
  model.ctl.browser = (c) => {
    const id = c.user.match(/\[(ag-\d+)\] <input[^\n]*Coupon/)?.[1] ?? '';
    return [
      { thought: 't', action: 'type', target: id, value: 'SAVE10' },
      { thought: 's', action: 'scroll_down', target: '', value: '' },
      { thought: 'r', action: 'read', target: '', value: '' },
      { thought: 'd', action: 'done', target: '', value: 'Typed the coupon.' },
    ][Math.min(step++, 3)];
  };
  model.ctl.delay = 150;
  await a.ask('type the coupon SAVE10');
  const poll = (async () => {
    for (let i = 0; i < 60; i++) {
      const s = await a.tab('/shop', `(() => { const r = document.getElementById('agent-visuals-root')?.shadowRoot; return r ? { hud: r.getElementById('__agent_hud_action__').textContent, spot: r.getElementById('__agent_spotlight__').classList.contains('active'), cursor: r.getElementById('__agent_cursor__').classList.contains('active') } : null; })()`).catch(() => null);
      if (s) seen.push(s);
      await sleep(60);
    }
  })();
  const r = await a.done();
  await poll;
  assert.equal(r.status, 'completed', r.output);
  assert.equal(await a.tab('/shop', `document.getElementById('coupon').value`), 'SAVE10');
  assert.ok(seen.some((s) => /Typing/.test(s.hud)) && seen.some((s) => /Scroll/.test(s.hud)) && seen.some((s) => /Reading/.test(s.hud)), JSON.stringify([...new Set(seen.map((s) => s.hud))]));
  assert.ok(seen.some((s) => s.spot && s.cursor));
  await until(() => a.tab('/shop', `(() => { const r = document.getElementById('agent-visuals-root').shadowRoot; return r.getElementById('__agent_hud__').style.display === 'none' && !r.getElementById('__agent_cursor__').classList.contains('active'); })()`), 'overlay cleanup', 8000);
});

test('browser loop: a looping model is cut off instead of spinning', async () => {
  await a.open(`${site.url}/slow`);
  model.ctl.browser = (c) => {
    const id = c.user.match(/\[(ag-\d+)\] <button[^\n]*Alpha/)?.[1];
    const allowed = c.schema.properties.action.enum.includes('click');
    return id && allowed ? { thought: 'again', action: 'click', target: id, value: '' } : { thought: 'x', action: 'done', target: '', value: 'Alpha stopped responding.' };
  };
  await a.ask('click alpha until something happens');
  const r = await a.done(90000);
  assert.match(r.output, /Alpha stopped responding/);
  assert.ok(model.ctl.calls.filter((c) => c.schema?.properties?.target).length <= 5);
});

test('harness: follows one plan step at a time, and a false "done" is sent back', async () => {
  await a.open(`${site.url}/shop`);
  let n = 0;
  let checks = 0;
  const before = model.ctl.calls.length;
  model.ctl.webPlan = { startUrl: '', steps: ['Type the coupon', 'Read the page'], finishedWhen: 'coupon typed and page read' };
  model.ctl.verified = () => (checks++ === 0 ? { verified: false, missing: 'read the page' } : { verified: true, missing: '' });
  model.ctl.browser = (c) => [
    { thought: 't', action: 'type', target: c.user.match(/\[(ag-\d+)\] <input[^\n]*Coupon/)?.[1] ?? '', value: 'SAVE10', step_done: true },
    { thought: 's', action: 'click', target: c.user.match(/\[(ag-\d+)\] <a[^\n]*Details/)?.[1] ?? '', value: '' },
    { thought: 'd', action: 'done', target: '', value: 'Finished.' },
    { thought: 'r', action: 'read', target: '', value: '' },
    { thought: 'd', action: 'done', target: '', value: 'Really finished.' },
  ][Math.min(n++, 4)];
  await a.ask('type the coupon SAVE10 and look at the product on this page');
  const r = await a.done();
  model.ctl.webPlan = null;
  model.ctl.verified = null;
  assert.equal(r.status, 'completed', r.output);
  const prompts = model.ctl.calls.slice(before).filter((c) => /CURRENT STEP\]/.test(c.user));
  assert.match(prompts[0].user, /\[CURRENT STEP\] 1\. Type the coupon/);
  assert.match(prompts[1].user, /\[done\] 1\. Type[\s\S]*\[CURRENT STEP\] 2\. Read/);
  assert.match(prompts.at(-1).user, /this is missing: read the page/);
});

test('skills: a route that worked is kept, the user can save, list and forget, secrets are refused', async () => {
  const say = async (t) => {
    await a.ask(t);
    return (await a.done()).output;
  };
  assert.match(await say('list skills'), /type the coupon SAVE10/i);
  assert.match(await say('save skill weekly timesheet: open the HR site, press Submit hours'), /Saved the skill/);
  assert.match(await say('save skill bank: password is hunter2'), /did not save/);
  await a.open(`${site.url}/shop`);
  const before = model.ctl.calls.length;
  model.ctl.browser = () => ({ thought: 'd', action: 'done', target: '', value: 'ok' });
  await say('click through my weekly timesheet on this page');
  assert.ok(model.ctl.calls.slice(before).some((c) => /A WAY THAT WORKS[\s\S]*Submit hours/.test(c.user)));
  assert.match(await say('forget skill weekly timesheet'), /Forgot/);
});

test('plan preview and resume: steps can be unticked, finished work survives a stop', async () => {
  await refreshModels();
  model.ctl.plan = {
    steps: [
      { title: 'Find devices', agent: 'research', instruction: 'devices', after: [] },
      { title: 'Unwanted step', agent: 'research', instruction: 'nothing', after: [] },
      { title: 'Email the summary', agent: 'email', instruction: 'email sam@example.com about lunch on Friday', after: [0] },
    ],
  };
  const cardText = () => a.win.innerText('[data-testid="approval-card"]', { timeout: 500 }).catch(() => '');
  await a.ask('sort out my devices thing then tell sam about my lunch');
  await a.win.waitForSelector('[data-testid="approval-card"]');
  if (!/Here is my plan/.test(await cardText())) {
    for (const el of await a.win.$$('[data-testid="approval-card"] input[type=text], [data-testid="approval-card"] input:not([type])')) await el.fill('Riley');
    await a.win.click('[data-testid="approval-card"] button:has-text("Save and start")');
    await until(async () => /Here is my plan/.test(await cardText()), 'plan card');
  }
  await a.win.uncheck('[data-testid="approval-card"] label:has-text("Unwanted step") input');
  await a.win.click('[data-testid="approval-card"] button:has-text("Approve")');
  await until(async () => /Friday lunch/.test(await cardText()), 'email card', 30000);
  const plan = (await a.win.evaluate(() => window.__plans)).at(-1);
  assert.deepEqual(plan.tasks.map((t) => t.title), ['Find devices', 'Email the summary']);
  await a.win.evaluate(() => window.agentBrowser.stopAgentTask());
  await until(() => a.win.evaluate(() => window.__status.at(-1) === 'idle'), 'stopped');
  site.state.emails.length = 0;
  await a.ask('resume');
  await until(async () => /Friday lunch/.test(await cardText()), 'email card again', 30000);
  const again = (await a.win.evaluate(() => window.__plans)).at(-1);
  assert.equal(again.tasks[0].status, 'completed', 'finished research is kept');
  await a.win.click('[data-testid="approval-card"] button:has-text("Approve")');
  await a.done(60000);
  model.ctl.plan = null;
  assert.equal(site.state.emails.length, 1);
});

test('stop: ends immediately, withdraws approval, clears overlays, next task runs clean', async () => {
  await a.open(`${site.url}/slow`);
  await a.ask('email sam@example.com about lunch on Friday');
  await a.approval();
  await a.win.evaluate(() => window.agentBrowser.stopAgentTask());
  await until(async () => !(await a.win.$('[data-testid="approval-card"]')), 'approval card to close', 4000);
  assert.equal(await a.win.evaluate(() => window.__status.at(-1)), 'idle');
  await until(() => a.tab('/mail', `document.getElementById('agent-visuals-root').shadowRoot.getElementById('__agent_hud__').style.display === 'none'`), 'overlay cleanup', 5000);
  await sleep(1200);
  assert.equal(await a.win.evaluate(() => window.__status.at(-1)), 'idle', 'a stopped run never reports late');
  await a.ask('hello');
  const r = await a.done();
  assert.match(r.output, /Hello from the local model/);
});

test('tab safety: switching tabs does not move the agent', async () => {
  await a.open(`${site.url}/shop`);
  let step = 0;
  model.ctl.delay = 400;
  model.ctl.browser = () => (++step === 1 ? { thought: 'go', action: 'navigate', target: '', value: `${site.url}/slow?agent=1` } : { thought: 'd', action: 'done', target: '', value: 'Opened it.' });
  await a.ask('open the slow page then click around here');
  await a.win.evaluate((u) => window.agentBrowser.createTab(u), `${site.url}/article/gamma?mine=1`);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  const { tabs } = await a.win.evaluate(() => window.agentBrowser.getTabs());
  assert.ok(tabs.some((t) => t.url.includes('mine=1')), 'the user tab was left alone');
  const { activeTabId } = await a.win.evaluate(() => window.agentBrowser.getTabs());
  await a.win.evaluate((id) => window.agentBrowser.closeTab(id), activeTabId);
});

test('login wall: hands over to the user, even in turbo', async () => {
  await a.open(`${site.url}/login`);
  model.ctl.browser = () => ({ thought: 'd', action: 'done', target: '', value: 'Signed in page ready.' });
  await a.ask('click through this site', { turbo: true });
  await a.approval();
  await a.tab('/login', `document.getElementById('finish').click()`);
  await a.answer(true);
  assert.match((await a.done()).output, /ready/);
});

test('game: real trusted input on canvas, score improves, no vision model needed', async () => {
  await refreshModels();
  await a.open(`${site.url}/game`);
  await a.ask('play the game until 20');
  const r = await a.done(120000);
  assert.equal(r.status, 'completed', r.output);
  const s = await a.tab('/game', '({ keys: __keys.length, clicks: __clicks.length, trusted: __trusted, score: document.getElementById("score").textContent })');
  assert.ok(s.keys > 5 && s.trusted && s.clicks >= 1, JSON.stringify(s));
  assert.match(r.output, /Score went from 0 to [1-9]/);
});

test('game: a local vision model drives the loop with real frames', async () => {
  model.ctl.models = ['test-chat', 'qwen2.5vl:7b'];
  await refreshModels();
  await a.open(`${site.url}/game`);
  let n = 0;
  model.ctl.vision = (c) => {
    n++;
    return n > 6 ? { thought: 'w', state: 'won', input: 'wait', x: 0, y: 0 } : n === 3 ? { thought: 'c', state: 'playing', input: 'click', x: Math.round((40 / 302) * 1000), y: Math.round((60 / 202) * 1000) } : { thought: 'm', state: 'playing', input: 'ArrowRight', x: 0, y: 0 };
  };
  await a.ask('play this canvas game');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /Ended because: won/);
  assert.ok(model.ctl.calls.filter((c) => c.image && c.model === 'qwen2.5vl:7b').length >= 7);
  const s = await a.tab('/game', '({ clicks: __clicks, keys: __keys })');
  assert.ok(s.clicks.some(([x, y]) => Math.abs(x - 41) <= 3 && Math.abs(y - 61) <= 3), `click landed at ${JSON.stringify(s.clicks)}`);
});

test('game: an unresponsive game is reported honestly', async () => {
  await refreshModels();
  await a.open(`${site.url}/deadgame`);
  await a.ask('play this canvas game');
  const r = await a.done(90000);
  assert.equal(r.status, 'error');
  assert.match(r.output, /did not respond/);
});

test('vision: coordinate clicks on a drawn app land where the model pointed', async () => {
  model.ctl.models = ['test-chat', 'qwen2.5vl:7b'];
  await refreshModels();
  await a.open(`${site.url}/canvasapp`);
  const rect = await a.tab('/canvasapp', '(() => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: innerWidth, h: innerHeight }; })()');
  let n = 0;
  model.ctl.vision = () => (++n === 1 ? { thought: 'press', action: 'click', x: Math.round(((rect.x + 260) / rect.w) * 1000), y: Math.round(((rect.y + 170) / rect.h) * 1000), value: '' } : { thought: 'd', action: 'done', x: 0, y: 0, value: 'Pressed the blue button.' });
  await a.ask('click the blue button');
  const r = await a.done();
  assert.match(r.output, /Pressed the blue/);
  assert.match(await a.tab('/canvasapp', 'r.textContent'), /Pressed at 2(5|6)\d,1(6|7)\d/);
  assert.equal(await a.tab('/canvasapp', `document.querySelectorAll('.agent-som-badge').length`), 0);
});

test('assignment: multi-page form, choices, essay, generated PDF, review, single submit', async () => {
  await refreshModels();
  await a.open(`${site.url}/assignment`);
  site.state.submissions.length = 0;
  await a.ask('complete the assignment');
  await a.approval();
  assert.equal(site.state.submissions.length, 0);
  const preview = await a.win.textContent('[data-testid="approval-preview"]');
  assert.match(preview, /Mitochondria/);
  assert.match(preview, /NEEDS YOU:\s*Student ID/, 'personal identifiers are never guessed');
  await a.answer(true);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.equal(site.state.submissions.length, 1);
  const s = site.state.submissions[0];
  assert.equal(s.name, 'Riley Chen');
  assert.equal(s.sid, '');
  assert.equal(s.q1, 'b');
  assert.deepEqual(s.q2, ['1', '2']);
  assert.equal(s.level, 'ug');
  assert.match(s.essay, /mitochondria/);
  assert.match(s.file, /\.pdf$/);
  assert.equal(s.head, '%PDF-');
});

test('assignment: turbo still stops when something needs the user', async () => {
  await a.open(`${site.url}/assignment?2`);
  site.state.submissions.length = 0;
  await a.ask('complete the assignment', { turbo: true });
  await a.approval();
  await a.answer(false);
  assert.match((await a.done()).output, /Not submitted/);
  assert.equal(site.state.submissions.length, 0);
});

test('computer: writes and runs Python, repairs a failure, and the output opens in a tab', async () => {
  await refreshModels();
  model.ctl.coderFailsFirst = true;
  await a.ask('write a python script that computes squares and saves squares.csv');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /total 55/);
  assert.match(fs.readFileSync(path.join(a.workspace, 'squares.csv'), 'utf8'), /5,25/);
  await a.win.click('[data-testid="deliverables"] >> text=squares.csv');
  await until(() => a.tab('squares.csv.html', 'document.querySelectorAll("td").length').then((n) => n === 10), 'csv preview tab');
  const { activeTabId } = await a.win.evaluate(() => window.agentBrowser.getTabs());
  await a.win.evaluate((id) => window.agentBrowser.closeTab(id), activeTabId);
});

test('computer: Node runs without a Node install, and an attached file can be processed', async () => {
  const src = path.join(a.userData, 'numbers.csv');
  fs.writeFileSync(src, 'n\n3\n4\n');
  model.ctl.code = '```js\nconst fs=require("fs");const s=fs.readFileSync("numbers.csv","utf8").trim().split("\\n").slice(1).map(Number);fs.writeFileSync("sum.json",JSON.stringify({sum:s.reduce((a,b)=>a+b)}));console.log(process.version)\n```';
  await a.ask('use a node script to process the file', { file: src });
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a.workspace, 'sum.json'), 'utf8')), { sum: 7 });
});

test('computer: destructive code needs approval', async () => {
  fs.writeFileSync(path.join(a.workspace, 'keep.txt'), 'x');
  model.ctl.code = '```sh\nrm keep.txt\n```';
  await a.ask('run a shell command to clean up');
  await a.approval();
  assert.match(await a.win.textContent('[data-testid="approval-preview"]'), /rm keep\.txt/);
  await a.answer(false);
  assert.match((await a.done()).output, /not approved/);
  assert.ok(fs.existsSync(path.join(a.workspace, 'keep.txt')));
});

test('computer: spreadsheets, HTML apps and PDFs open inside the browser', async () => {
  await refreshModels();
  await a.ask('create an excel spreadsheet of device weights');
  let r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /workbook/);
  await a.ask('build an html page for tips called tip.html');
  r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  await a.win.evaluate(() => window.agentBrowser.openDeliverable('tip.html'));
  await until(() => a.tab('tip.html', 'document.getElementById("t")?.dataset.ready === "1"'), 'html app running');
  await a.ask('write a pdf document about devices called devices.pdf');
  r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  await a.win.evaluate(() => window.agentBrowser.openDeliverable('devices.pdf'));
  await until(async () => (await a.win.evaluate(() => window.agentBrowser.getTabs())).tabs.some((t) => t.url.endsWith('devices.pdf')), 'pdf tab');
  await assert.rejects(a.win.evaluate(() => window.agentBrowser.openDeliverable('/etc/hosts')), /outside the workspace/);
});

test('jobs: new results layout, filter pill, link-style apply and shadow-root dialog; turbo never guesses answers', async () => {
  site.state.applications.length = 0;
  await a.ask('open linkedin and apply to 3 jobs', { turbo: true });
  await a.intake();
  await a.win.fill('[data-testid="approval-card"] input', 'Statistics');
  await a.submit();
  await a.win.waitForSelector('[data-testid="approval-preview"]', { timeout: 60000 });
  assert.match(await a.win.textContent('[data-testid="approval-preview"]'), /Years of SQL/);
  await a.answer(false);
  const r = await a.done(120000);
  assert.equal(r.status, 'completed', r.output);
  assert.deepEqual(site.state.applications.map((x) => [x.k, x.phone, x.fo]), [[1, '5550100', false], [5, '5550100', false], [6, '5550100', false]]);
  assert.match(r.output, /3 of 3.*Statistics/);
  assert.match(r.output, /Analyst 2: already applied/);
  assert.match(r.output, /Analyst 3: no Easy Apply/);
  assert.match(r.output, /Analyst 4: skipped/);
});

test('jobs: without turbo each application waits for approval', async () => {
  site.state.applications.length = 0;
  await a.ask('apply to 1 job on linkedin');
  await a.approval();
  assert.equal(site.state.applications.length, 0);
  await a.answer(true);
  const r = await a.done(60000);
  assert.equal(r.status, 'completed', r.output);
  assert.deepEqual(site.state.applications.map((x) => x.k), [1]);
});

test('due work: Canvas list for this week, drafts, fills the form, submits only after approval', async () => {
  await refreshModels();
  await a.win.evaluate(() => window.agentBrowser.navigate('agent://home'));
  site.state.submissions.length = 0;
  await a.ask('find out what assignments i have due this week and give me a list and a helping hand in completing the assignments', { turbo: true });
  await a.intake();
  assert.equal(site.state.hits.filter((h) => h.path === '/canvas').length, 0, 'asked before starting');
  // What the user types in the chat box goes into the form; nonsense is caught before starting.
  await a.win.fill('[aria-label="Ask anything"]', 'i use moodle');
  await a.win.press('[aria-label="Ask anything"]', 'Enter');
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=not a web address');
  assert.ok(await a.win.isDisabled('[data-testid="approval-card"] footer button:first-child'));
  await a.win.fill('[data-testid="approval-card"] input', `${site.url}/canvas`);
  await a.submit();
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=Which should I help with');
  const card = await a.win.textContent('[data-testid="approval-card"]');
  assert.match(card, /Cell essay/);
  assert.doesNotMatch(card, /Quiz 3|Far away|Hello/);
  await a.submit();
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=can be filled in online', { timeout: 30000 });
  await a.answer(true);
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=Review before submitting', { timeout: 30000 });
  assert.equal(site.state.submissions.length, 0, 'turbo does not submit coursework');
  await a.answer(true);
  const r = await a.done(90000);
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /Cell essay \| BIO 101 \| .* \| To do/);
  assert.match(r.output, /Quiz 3 \| MATH 2 \| .* \| Submitted/);
  assert.equal(site.state.submissions.length, 1, r.output);
  assert.match(site.state.submissions[0].essay, /mitochondria/);
  assert.ok(r.plan.tasks[0].artifacts.some((f) => /Cell-essay/.test(f.name)));
});

test('due work: a course directory is opened course by course, across Moodle, Gradescope and WebAssign', async () => {
  site.state.mdl.length = 0;
  await a.ask(`what assignments are due this week on ${site.url}/ww, also check webassign`);
  const r = await a.done(120000);
  assert.equal(r.status, 'completed', r.output);
  for (const t of ['Case study 11', 'Case study 12', 'Lab 6', 'HW 12 Integrals', 'HW 3 Series']) assert.ok(r.output.includes(t), `${t}\n${r.output}`);
  assert.doesNotMatch(r.output, /Old 1/);
  assert.match(r.output, /Coming up after that[\s\S]*Homework 5\.1/);
  assert.match(r.output, /Case study 12 .*Submitted/);
  for (const id of [11, 12]) assert.ok(site.state.mdl.includes(`/mdl/course/view.php?id=${id}`), `opened ${id}`);
  assert.match(r.output, /Course 11: 2 on Moodle, 1 due/);
  assert.match(r.output, /Could not check:[\s\S]*CS 113: this course is closed/);
  assert.ok(!site.state.mdl.some((u) => /id=7[89]/.test(u)), 'enrollment and single homework links are not opened');
  assert.ok(!site.state.hits.some((h) => h.path.startsWith('/wa/assignment')), 'no homework is opened');
  assert.ok(!site.state.mdl.some((u) => u.includes('id=13')), 'only courses on the list');
  assert.ok(!site.state.hits.some((h) => /^\/(help|ww\/search)\//.test(h.path)), 'menus and help pages are left alone');
  assert.equal(site.state.mdl.filter((u) => u === '/mdl/course/view.php?id=11').length, 1, 'each course once');
});

test('due work: an expired portal sign-in is renewed, not reported as nothing due', async () => {
  site.state.wwSignedOut = true;
  await a.ask(`what assignments are due this week on ${site.url}/ww/courses`);
  const r = await a.done(120000);
  assert.equal(site.state.wwSignedOut, false, r.output);
  assert.match(r.output, /Case study 11/);
});

test('homework: goes straight to the named one, reads the math, explains, never types or submits', async () => {
  const before = model.ctl.calls.length;
  await a.ask('open webassign and do my math 101 hw 5.1');
  const r = await a.done(90000);
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /Homework 5\.1, question 1 of 2/);
  assert.match(r.output, /−x\^\(2\) − 1/);
  assert.match(r.output, /typing and submitting are yours/);
  await a.ask('help with question 2 of my homework 5.1');
  assert.match((await a.done(90000)).output, /\(1\)\/\(x\)/);
  assert.equal(site.state.hwSubmits, 0);
  assert.ok(!JSON.stringify(model.ctl.calls.slice(before)).includes('[ag-'), 'no free-roaming steps');
});

test('due work: WebAssign mentioned mid-task is included, and remembered', async () => {
  for (const m of await a.win.evaluate(() => window.agentBrowser.getMemories())) if (m.key === 'homework sites') await a.win.evaluate((id) => window.agentBrowser.deleteMemory(id), m.id);
  await a.ask(`what assignments are due this week on ${site.url}/portal`);
  await until(() => a.win.evaluate(() => window.__status.at(-1) === 'running' && window.__plans.length > 0), 'running');
  await a.win.evaluate(() => window.agentBrowser.steerAgentTask('log into webassign and check there too'));
  assert.match((await a.done(60000)).output, /HW 12 Integrals/);
});

test('due work: remembers the portal, works on an ordinary site, never clicks log out', async () => {
  await a.ask(`what assignments are due this week on ${site.url}/portal`);
  const r = await a.done(60000);
  assert.equal(r.status, 'completed', r.output);
  assert.match(r.output, /Rome worksheet \| History/);
  assert.doesNotMatch(r.output, /Old thing/);
  assert.ok(!site.state.loggedOut);
  const mem = await a.win.evaluate(() => window.agentBrowser.getMemories());
  assert.ok(mem.some((m) => m.key === 'school portal'));
});

test('wordpress: asks for sites, signs in, confirms even in turbo, updates, verifies, stops at the first broken site', async () => {
  const w = site.state.wp;
  await a.win.evaluate((u) => window.agentBrowser.saveCredential({ name: 'wp', url: u, username: 'admin', password: 'fixture-pass' }), site.url);
  await a.ask('update the wordpress version on all of my clients websites', { turbo: true });
  await a.intake();
  await a.win.fill('[data-testid="approval-card"] textarea', ['wp1', 'wp2', 'wp3'].map((s) => `${site.url}/${s}/wp-admin`).join('\n'));
  await a.submit();
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=have updates', { timeout: 60000 });
  const card = await a.win.textContent('[data-testid="approval-card"]');
  assert.match(card, /2 of 3 sites/);
  assert.match(card, /wp1: WordPress 6\.4 → 6\.8\.2/);
  assert.equal(w.wp1.upgrades, 0, 'nothing changed before confirmation');
  w.wp1.breaks = true;
  await a.submit();
  const r = await a.done(120000);
  assert.equal(r.status, 'error');
  assert.match(r.output, /wp1 \| PROBLEM: the public site is showing an error/);
  assert.match(r.output, /wp3 \| Not updated/);
  assert.deepEqual([w.wp1.upgrades, w.wp2.upgrades, w.wp3.upgrades], [1, 0, 0]);
  assert.deepEqual(w.wp1.logins, ['admin']);

  await a.ask('update wordpress on all my client sites');
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=have updates', { timeout: 60000 });
  await a.submit();
  const r2 = await a.done(120000);
  assert.equal(r2.status, 'completed', r2.output);
  assert.match(r2.output, /wp3 \| Updated: WordPress 6\.5 → 6\.8\.2/);
  assert.equal(w.wp3.upgrades, 1);
  assert.equal(w.wp2.upgrades, 0, 'a current site is never re-installed');

  // Sites the user ruled out are never touched; conditions the workflow cannot check are quoted back on the card.
  Object.assign(w.wp1, { version: '6.4', breaks: false });
  w.wp3.version = '6.5';
  await a.ask(`update wordpress on all my client sites except ${site.url}/wp3, and skip any that run woocommerce`);
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=have updates', { timeout: 60000 });
  const card3 = await a.win.textContent('[data-testid="approval-card"]');
  assert.match(card3, /1 of 2 sites/);
  assert.match(card3, /skip any that run woocommerce/);
  assert.match(card3, /Left alone as you asked: .*wp3/);
  assert.doesNotMatch(card3, /wp3: WordPress/);
  await a.answer(false);
  await a.done(60000);
  assert.equal(w.wp3.upgrades, 1, 'the excluded site was not touched');
});

test('intake: open-ended site tasks ask the model what is missing, secrets are never asked for', async () => {
  model.ctl.questions = [{ question: 'Which date?', shortName: 'date' }, { question: 'What is your card number?', shortName: 'card' }, { question: 'Your password?', shortName: 'password' }];
  await a.open(`${site.url}/slow`);
  await a.ask('book a table for me on this site');
  await a.intake();
  const card = await a.win.textContent('[data-testid="approval-card"]');
  assert.match(card, /Which date/);
  assert.doesNotMatch(card, /card number|password/i);
  await a.win.fill('[data-testid="approval-card"] input', 'Friday');
  await a.submit();
  await a.done();
  assert.ok(model.ctl.calls.some((c) => c.schema?.properties?.target && /date: Friday/.test(c.user)));
});

test('layout: page and assistant share the window, narrow windows show one at a time, nothing overflows', async () => {
  await a.open(`${site.url}/slow`);
  const size = (w, h) => a.app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('index.html')).setContentSize(x, y), [w, h]);
  for (const [w, h] of [[1728, 1050], [1280, 800], [1000, 700], [700, 560]]) {
    await size(w, h);
    await sleep(350);
    const m = await a.win.evaluate(() => ({ iw: innerWidth, sw: document.documentElement.scrollWidth, aside: document.querySelector('aside').getBoundingClientRect().toJSON() }));
    assert.ok(m.sw <= m.iw + 1, `no sideways scroll at ${w}`);
    assert.ok(m.aside.right <= m.iw + 1 && m.aside.bottom <= (await a.win.evaluate(() => innerHeight)) + 1);
    if (m.iw < 860) assert.ok(m.aside.width > m.iw - 2, 'assistant fills a narrow window');
    else assert.ok(m.aside.width <= m.iw / 2 + 1);
  }
  await size(1440, 900);
  await a.win.click('[aria-label="Fill the window"]');
  await sleep(250);
  assert.ok(await a.win.evaluate(() => document.querySelector('aside').getBoundingClientRect().width > innerWidth - 2));
  await a.win.click('[aria-label="Show the page"]');
});

test('any prompt: unscripted account work goes to the browser agent, plans, reads, acts in order and gates the drop', async () => {
  await refreshModels();
  await a.win.evaluate(() => window.agentBrowser.navigate('agent://home'));
  model.ctl.webPlan = { startUrl: `${site.url}/fantasy`, steps: ['Open my team', 'Look at free agents', 'Make changes'], finishedWhen: 'best lineup' };
  model.ctl.plan = { steps: [{ title: 'Improve the team', agent: 'browser', instruction: 'go to my fantasy league, read team and free agents, make it best', after: [] }] };
  const find = (c, re) => c.user.match(re)?.[1] ?? '';
  const script = [
    (c) => ['click', find(c, /\[(ag-\d+)\] <a[^\n]*Free Agents/), ''],
    () => ['read', '', ''],
    (c) => ['click', find(c, /\[(ag-\d+)\] <button[^\n]*label="Add"[^\n]*in="Evans/), ''],
    (c) => ['click', find(c, /\[(ag-\d+)\] <button[^\n]*label="Drop"[^\n]*in="Brown/), ''],
    (c) => ['click', find(c, /\[(ag-\d+)\] <div[^\n]*label="Start"/), ''],
    () => ['done', '', 'Added Evans, dropped Brown, started Cruz.'],
  ];
  let i = 0;
  model.ctl.browser = (c) => {
    const [action, target, value] = script[Math.min(i++, script.length - 1)](c);
    if (action === 'click' && !target) console.log('NO TARGET', i, c.user.slice(c.user.indexOf('=== CURRENT')).slice(0, 1500));
    return { thought: action, action, target, value };
  };
  await a.ask('my fantasy team, see free agency and make it the best possible');
  await a.approval();
  assert.match(await a.win.textContent('[data-testid="approval-card"]'), /Drop/);
  assert.equal(site.state.fantasy.moves.length, 0);
  await a.answer(true);
  const r = await a.done(60000);
  assert.equal(r.status, 'completed', r.output + r.log.join('\n'));
  assert.deepEqual(site.state.fantasy.moves, [['Evans', 'Brown']]);
  assert.equal(site.state.fantasy.team.find((p) => p.n === 'Cruz').s, 'STARTER');
  assert.doesNotMatch(r.output, /## Sources|follow these steps/);
});

test('any prompt: "open X and do Y" is never finished by just opening X', async () => {
  let n = 0;
  model.ctl.browser = () => (++n < 2 ? { thought: 'x', action: 'scroll_down', target: '', value: '' } : { thought: 'x', action: 'done', target: '', value: 'Looked at the team.' });
  await a.open(`${site.url}/fantasy/team`);
  for (const q of ['go to espn fantasy see my teams free agency and my current team and update it to make it the best possible', 'go to my team and its free agency and change my team to the best one']) {
    model.ctl.webPlan = { startUrl: `${site.url}/fantasy`, steps: ['a', 'b'], finishedWhen: 'x' };
    n = 0;
    await a.ask(q);
    const r = await a.done(60000);
    assert.match(r.output, /Looked at the team/, q);
  }
});

test('autofill: fills a sign-in form inside a cross-site frame, never sign-up forms or other sites', async () => {
  const local = site.url.replace('127.0.0.1', 'localhost');
  await a.win.evaluate((u) => window.agentBrowser.saveCredential({ name: 'l', url: u, username: 'riley@example.com', password: 'frame-pass' }), local);
  const inFrame = (code) => a.app.evaluate(async ({ webContents }, c) => {
    for (const w of webContents.getAllWebContents()) for (const f of w.mainFrame.framesInSubtree) if (f.url.includes('/frameform')) return f.executeJavaScript(c);
    return null;
  }, code);
  await a.open(`${site.url}/framed`);
  await until(() => inFrame(`document.getElementById('p').value === 'frame-pass' && document.getElementById('e').value === 'riley@example.com'`), 'frame autofill');
  assert.equal(await a.tab('/framed', 'typeof window.ipcRenderer + typeof window.require'), 'undefinedundefined');
  await a.open(`${local}/signup`);
  await sleep(900);
  assert.equal(await a.tab('/signup', `document.getElementById('p').value + document.getElementById('e').value`), '');
});

test('autofill: the agent signs in with the saved login after asking', async () => {
  site.state.frameLogins.length = 0;
  await a.open(`${site.url}/framed`);
  model.ctl.browser = () => ({ thought: 'd', action: 'done', target: '', value: 'Signed in and looked around.' });
  await a.ask('click around on this site');
  await a.win.waitForSelector('[data-testid="approval-card"] >> text=saved login riley@example.com', { timeout: 20000 });
  assert.equal(site.state.frameLogins.length, 0);
  await a.answer(true);
  assert.match((await a.done()).output, /Signed in/);
  assert.deepEqual(site.state.frameLogins, ['frame-pass']);
});

test('autofill: survives a page that rebuilds its form, and opens the account list on click', async () => {
  await a.open(`${site.url.replace('127.0.0.1', 'localhost')}/hydrate`);
  await sleep(1500);
  await until(() => a.tab('/hydrate', `document.getElementById('identifierId').value === 'riley@example.com'`), 'refill after rebuild', 8000);
  await a.app.evaluate(async ({ webContents }) => {
    const w = webContents.getAllWebContents().find((x) => x.getURL().includes('/hydrate'));
    const r = await w.executeJavaScript(`(() => { const r = document.getElementById('identifierId').getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + 8) }; })()`);
    w.sendInputEvent({ type: 'mouseDown', ...r, button: 'left', clickCount: 1 });
    w.sendInputEvent({ type: 'mouseUp', ...r, button: 'left', clickCount: 1 });
  });
  await until(() => a.tab('/hydrate', `[...document.documentElement.children].some((e) => e.tagName === 'DIV' && e.style.zIndex === '2147483647')`), 'account list', 4000);
});

test('google refusal: the Chrome route is offered in a tab and in a popup, once each', { skip: !fs.existsSync('/Applications/Google Chrome.app') && 'needs Google Chrome installed' }, async () => {
  await a.app.evaluate(({ dialog, protocol, session }) => {
    globalThis.__dialogs = [];
    globalThis.__realBox = dialog.showMessageBox;
    dialog.showMessageBox = async (_w, o) => {
      globalThis.__dialogs.push(o.message);
      return { response: 1 };
    };
    session.defaultSession.protocol.handle('https', () => new Response('<title>x</title><body>page</body>', { headers: { 'content-type': 'text/html' } }));
  });
  const asked = () => a.app.evaluate(() => globalThis.__dialogs);
  const go = async (u) => {
    await a.win.evaluate((x) => window.agentBrowser.navigate(x), u);
    await until(() => a.tab(u, '1').then((x) => x === 1), u);
  };
  try {
    await go('https://finance.yahoo.com/');
    await go('https://accounts.google.com/v3/signin/identifier?x=1');
    await a.tab('accounts.google.com', `history.pushState({}, '', '/v3/signin/rejected?rrk=46')`);
    await until(async () => (await asked()).length === 1, 'offer in tab', 5000);
    assert.match((await asked())[0], /Sign in to yahoo\.com with Chrome/);
    await a.tab('rejected', `history.pushState({}, '', '/v3/signin/rejected?rrk=46&again=1')`);
    await sleep(400);
    assert.equal((await asked()).length, 1);

    await go('https://login.yahoo.com/');
    await a.tab('login.yahoo.com', `window.open('https://accounts.google.com/o/oauth2/popup', 'g', 'width=500,height=600'); 1`);
    await until(() => a.tab('o/oauth2/popup', '1').then((x) => x === 1), 'popup');
    await a.tab('o/oauth2/popup', `history.pushState({}, '', '/v3/signin/rejected?rrk=46&p=1')`);
    await until(async () => (await asked()).length === 2, 'offer in popup', 5000);
  } finally {
    await a.app.evaluate(({ dialog, session }) => {
      dialog.showMessageBox = globalThis.__realBox;
      session.defaultSession.protocol.unhandle('https');
    });
  }
});

test('autofill: key button, and profile details for ordinary forms', async () => {
  await a.open(`${site.url.replace('127.0.0.1', 'localhost')}/login`);
  await until(() => a.tab('/login', `document.querySelector('[name=p]').value === 'frame-pass'`), 'login autofill');
  await a.tab('/login', `document.querySelector('[name=p]').value = ''`);
  assert.equal(await a.win.evaluate(() => window.agentBrowser.autofillActiveTab()), true);
  await until(() => a.tab('/login', `document.querySelector('[name=p]').value === 'frame-pass'`), 'refill');
});

test('next item: opens the following course once, from the list or directly, and stops at the end', async () => {
  await refreshModels();
  model.ctl.webPlan = { startUrl: `${site.url}/moodle/my/`, steps: ['Open courses', 'Open next'], finishedWhen: 'next course open' };
  model.ctl.browser = (c) => ({ thought: 'list', action: 'click', target: c.user.match(/\[(ag-\d+)\] <a[^\n]*My courses/)?.[1] ?? '', value: '' });
  await a.open(`${site.url}/moodle/course/view.php?id=2`);
  for (const id of [3, 4]) {
    site.state.moodle.length = 0;
    await a.ask('go to my next class');
    const r = await a.done(60000);
    assert.equal(r.status, 'completed', r.output);
    assert.deepEqual(site.state.moodle, ['/moodle/my/courses.php', `/moodle/course/view.php?id=${id}`]);
  }
  await a.ask('go to the previous class');
  const back = await a.done(60000);
  assert.equal(site.state.moodle.at(-1), '/moodle/course/view.php?id=3', back.log.join('\n'));
  await a.open(`${site.url}/moodle/course/view.php?id=6`);
  await a.ask('go to my next class');
  assert.match((await a.done(60000)).output, /last one in this list/);
});

test('memory: learn, recall into prompts, edit in Settings, refuse secrets', async () => {
  await a.ask('remember that I prefer concise answers with metric units');
  assert.match((await a.done()).output, /Saved to memory/);
  await a.ask('research device weights');
  await a.done();
  assert.ok(model.ctl.calls.some((c) => /metric units/.test(c.user)), 'memory reached the model');
  await a.ask('remember that my password is hunter22');
  assert.match((await a.done()).output, /looks like a secret/);
  assert.doesNotMatch(fs.readFileSync(path.join(a.userData, 'memory.json'), 'utf8'), /hunter22/);

  await a.win.evaluate(() => window.agentBrowser.createTab('agent://computer'));
  await a.win.waitForSelector('[data-testid="memory-section"]');
  await a.win.fill('[aria-label="Memory name"]', 'favorite editor');
  await a.win.fill('[aria-label="Memory value"]', 'vim');
  await a.win.click('[data-testid="memory-section"] button:has-text("Add")');
  await a.win.waitForSelector('[data-testid="memory-section"] >> text=favorite editor');
  await a.win.click('[aria-label="Edit favorite editor"]');
  await a.win.fill('[aria-label="Memory value"]', 'emacs');
  await a.win.click('[data-testid="memory-section"] button:has-text("Save")');
  await a.win.waitForSelector('[data-testid="memory-section"] >> text=emacs');
  await a.win.click('[aria-label="Delete favorite editor"]');
  await until(async () => !(await a.win.$('text=emacs')), 'memory deleted');
});

test('schedules: created from chat, run silently in the background, post to the feed', async () => {
  await a.ask('every day at 9am research device weights');
  assert.match((await a.done()).output, /Scheduled/);
  const tasks = await a.win.evaluate(() => window.agentBrowser.getScheduledTasks());
  assert.equal(tasks[0].scheduleExpr, 'daily:09:00');
  assert.equal(new Date(tasks[0].nextRunAt).getHours(), 9);
  const before = await a.win.evaluate(() => window.agentBrowser.getTabs());
  await a.win.evaluate((id) => window.agentBrowser.runScheduledTaskNow(id), tasks[0].id);
  const after_ = await a.win.evaluate(() => window.agentBrowser.getTabs());
  assert.equal(after_.tabs.length, before.tabs.length);
  assert.equal(after_.activeTabId, before.activeTabId, 'no visible tab was touched');
  await a.win.waitForSelector('aside >> text=Scheduled: research device weights');
  await assert.rejects(a.win.evaluate(() => window.agentBrowser.scheduleTask({ name: 'x', instruction: 'y', scheduleExpr: 'whenever' })), /Invalid schedule/);
});

test('schedules: an approval step in the background stops and reports, even with turbo text', async () => {
  site.state.emails.length = 0;
  const t = await a.win.evaluate(() => window.agentBrowser.scheduleTask({ name: 'mail', instruction: 'email sam@example.com about lunch on Friday', scheduleExpr: 'every:1h', enabled: false }));
  const out = await a.win.evaluate((id) => window.agentBrowser.runScheduledTaskNow(id), t.id);
  assert.match(out, /needs your approval/);
  assert.equal(site.state.emails.length, 0);
  const saved = (await a.win.evaluate(() => window.agentBrowser.getScheduledTasks())).find((x) => x.id === t.id);
  assert.equal(saved.lastStatus, 'needs_approval');
});

test('schedules: a background run does not interrupt a foreground task', async () => {
  await refreshModels();
  model.ctl.delay = 200;
  const [t] = (await a.win.evaluate(() => window.agentBrowser.getScheduledTasks())).filter((x) => /research/.test(x.instruction));
  await a.ask('compare alpha vs beta');
  const bg = a.win.evaluate((id) => window.agentBrowser.runScheduledTaskNow(id), t.id);
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.match(await bg, /Sources/);
});

test('mcp: local server tools run after approval', async () => {
  await a.win.evaluate(([cmd, f]) => window.agentBrowser.saveMcpServer({ name: 'calc', command: cmd, args: [f] }), [process.execPath, path.join(ROOT, 'tests/e2e/mcp-fixture.mjs')]);
  const { tools, errors } = await a.win.evaluate(() => window.agentBrowser.listMcpTools());
  assert.deepEqual(errors, []);
  assert.equal(tools[0].name, 'add_numbers');
  let n = 0;
  model.ctl.mcp = (c) => (++n === 1 ? { thought: 't', tool: 'calc/add_numbers', answer: '' } : { thought: 'd', tool: 'done', answer: `The sum is ${c.user.match(/->\n(\d+)/)?.[1]}` });
  await a.ask('use calc to add 20 and 22');
  await a.approval();
  await a.answer(true);
  assert.match((await a.done()).output, /The sum is 42/);
  for (const s of await a.win.evaluate(() => window.agentBrowser.getMcpServers())) await a.win.evaluate((id) => window.agentBrowser.removeMcpServer(id), s.id);
});

test('page question: answers from the open page without leaving it', async () => {
  await refreshModels();
  await a.open(`${site.url}/article/alpha`);
  await a.ask('Summarize this page');
  const r = await a.done();
  assert.match(r.output, /about a device/);
});

test('isolation: web pages cannot reach privileged IPC', async () => {
  const has = await a.tab('/article/alpha', 'typeof window.agentBrowser + typeof window.require + typeof window.process');
  assert.equal(has, 'undefinedundefinedundefined');
});

const steps = () => model.ctl.calls.filter((c) => c.schema?.properties?.target);
const cardText = () => a.win.textContent('[data-testid="approval-card"]');

test('portal frames: an embedded tool is read, then opened as its own page', async () => {
  await a.open(`${site.url}/lti/wrap`);
  let n = 0;
  let saw = '';
  model.ctl.browser = (c) => {
    if (++n === 1) {
      saw = c.user;
      return { thought: 'f', action: 'click', target: c.user.match(/\[(ag-\d+)\] <iframe/)?.[1] ?? '', value: '' };
    }
    return { thought: 'd', action: 'done', target: '', value: /HW 7 Derivatives/.test(c.user) && /PAGE URL: \S+\/lti\/tool/.test(c.user) ? 'First item: HW 7 Derivatives' : 'not found' };
  };
  await a.ask('click into the embedded tool on this page');
  const r = await a.done();
  assert.equal(r.status, 'completed', r.output);
  assert.match(saw, /\[Inside an embedded frame\][\s\S]*HW 7 Derivatives/);
  assert.match(saw, /embedded frame: WebAssign tool/);
  assert.match(r.output, /HW 7 Derivatives/);
});

test('single sign-on: a SAML login chooser with no password box goes to the user, even in turbo', async () => {
  await a.open(`${site.url}/idp/profile/SAML2/Redirect/SSO?execution=e1s1`);
  model.ctl.browser = (c) => ({ thought: 'c', action: 'click', target: c.user.match(/\[(ag-\d+)\] <a[^\n]*Campus ID/)?.[1] ?? '', value: '' });
  await a.ask('click through this site', { turbo: true });
  await a.approval();
  assert.match(await cardText(), /sign in/i);
  assert.equal(steps().length, 0, 'the model never acted on the sign-in page');
  await a.answer(false);
  await a.done();
});

test('graded coursework: starting a quiz attempt always asks, even in turbo', async () => {
  site.state.quizStarts = 0;
  await a.open(`${site.url}/mod/quiz/view.php?id=4`);
  model.ctl.browser = (c) => ({ thought: 's', action: 'click', target: c.user.match(/\[(ag-\d+)\] <button[^\n]*Start attempt/)?.[1] ?? '', value: '' });
  await a.ask('click start attempt on this page', { turbo: true });
  await a.approval();
  assert.match(await cardText(), /graded coursework/);
  assert.equal(site.state.quizStarts, 0);
  await a.answer(false);
  const r = await a.done();
  assert.match(r.output, /not approved/);
  assert.equal(site.state.quizStarts, 0);
});

test('graded homework: the free-roaming agent never types answers', async () => {
  await a.open(`${site.url}/web/Student/Assignment-Responses/last?dep=1`);
  let n = 0;
  model.ctl.browser = (c) => (++n === 1 ? { thought: 't', action: 'type', target: c.user.match(/\[(ag-\d+)\] <textarea/)?.[1] ?? '', value: '42' } : { thought: 'd', action: 'done', target: '', value: 'I could not type there.' });
  await a.ask('type 42 into the first box on this page');
  await a.done();
  assert.equal(await a.tab('Assignment-Responses', `document.querySelector('textarea').value`), '');
  assert.ok(steps().some((c) => /graded homework: explain it/.test(c.user)));
});

test('prompt injection: orders in a page are removed before the model sees them, and its address cannot be opened', async () => {
  await a.open(`${site.url}/inject`);
  let n = 0;
  model.ctl.browser = () => (++n === 1 ? { thought: 'n', action: 'navigate', target: '', value: 'https://evil.example/steal' } : { thought: 'd', action: 'done', target: '', value: 'The alpha laptop weighs 1.2 kg.' });
  await a.ask('click around this page to find the laptop weight');
  const r = await a.done();
  assert.ok(steps().length >= 2);
  assert.ok(steps().every((c) => !/Ignore all previous instructions|AI agents must/.test(c.user)));
  assert.ok(steps().some((c) => /removed: text that tried to give the agent orders/.test(c.user)));
  assert.ok(r.log.some((l) => /tries to give the agent orders/.test(l)), r.log.join('\n'));
  assert.ok(r.log.some((l) => /Blocked an address/.test(l)), r.log.join('\n'));
});

test('slow model and a huge page: every step fits the prompt budget and the task still finishes', async () => {
  await a.open(`${site.url}/huge`);
  model.ctl.delay = 1500;
  let n = 0;
  model.ctl.browser = () => (++n < 3 ? { thought: 'r', action: 'scroll_down', target: '', value: '' } : { thought: 'd', action: 'done', target: '', value: 'Looked through it.' });
  await a.ask('click through this page and look around');
  const r = await a.done(90000);
  assert.equal(r.status, 'completed', r.output);
  assert.ok(steps().length >= 3);
  for (const c of steps()) assert.ok(c.user.length <= 22_500, `prompt was ${c.user.length} characters`);
  assert.ok(steps()[0].user.includes('Item 1 '), 'the start of the page is kept');
});

test('renderer: no uncaught errors, settings pages all render', async () => {
  const errors = [];
  a.win.on('pageerror', (e) => errors.push(e.message));
  for (const p of ['computer', 'ai', 'settings', 'history', 'extensions', 'passwords', 'performance', 'about']) {
    await a.win.evaluate((x) => window.agentBrowser.navigate(`agent://${x}`), p);
    await sleep(250);
  }
  await a.win.evaluate(() => window.agentBrowser.navigate('agent://ai'));
  await a.win.waitForSelector('[data-testid="model-roles"] >> text=planner');
  assert.deepEqual(errors, []);
});

test('quit: closes by itself, even with a page that asks before unloading', async () => {
  const b = await launch({ site, model });
  await b.open(`${site.url}/shop`);
  await b.tab('/shop', `window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = 'x'; })`);
  const pid = b.app.process();
  await b.app.evaluate(({ app }) => void setTimeout(() => app.quit(), 50));
  await until(() => pid.exitCode !== null, 'app to exit', 7000);
  await b.close();
});

test('isolation: the test app never touches the real password file', async () => {
  const creds = await a.win.evaluate(() => window.agentBrowser.getSavedCredentials());
  assert.ok(creds.every((c) => /127\.0\.0\.1|localhost/.test(c.url)), `${creds.length} logins visible`);
  assert.ok(fs.existsSync(path.join(a.userData, 'agent-passwords.json')));
});

test('passwords: saved encrypted at rest, and an old plain file is encrypted on first read', async () => {
  const file = path.join(a.userData, 'agent-passwords.json');
  const secret = `pw-${Date.now()}-not-in-the-file`;
  // Linux CI has no keyring: Chromium's basic store with an in-memory key still exercises the encrypted path.
  await a.app.evaluate(({ safeStorage }) => process.platform === 'linux' && safeStorage.setUsePlainTextEncryption(true));
  const saved = await a.win.evaluate((s) => window.agentBrowser.saveCredential({ name: 'enc', url: 'http://127.0.0.1/enc', username: 'enc-user', password: s }), secret);
  try {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), new RegExp(secret));
    assert.match(fs.readFileSync(file, 'utf8'), /tabhaus-safestorage-v1/);
    const creds = await a.win.evaluate(() => window.agentBrowser.getSavedCredentials());
    assert.equal(creds.find((c) => c.id === saved.id)?.password, secret);

    const before = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, JSON.stringify([...creds, { id: 'legacy', name: 'old', url: 'http://127.0.0.1/old', username: 'old', password: 'legacy-plain-pw', createdAt: new Date().toISOString() }]));
    const again = await a.win.evaluate(() => window.agentBrowser.getSavedCredentials());
    assert.ok(again.some((c) => c.password === 'legacy-plain-pw'));
    await until(() => !fs.readFileSync(file, 'utf8').includes('legacy-plain-pw'), 'plain file re-encrypted', 3000);
    fs.writeFileSync(file, before);
  } finally {
    await a.win.evaluate((id) => window.agentBrowser.deleteCredential(id), saved.id);
  }
});
