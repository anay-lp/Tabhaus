// Hard, multi-step and vague requests: does the agent understand what is being asked before any model runs?
// The same requests run against a real model in tests/eval/hardTasks.eval.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const D = path.resolve(__dirname, '../../dist-electron');
const load = (m) => require(path.join(D, m));

const orch = load('orchestrator.js');
const engine = load('agentEngine.js');
const preflight = load('preflight.js');
const wp = load('wordpress.js');
const { parseWindow } = load('dueDates.js');

const kinds = (g, file = false) => orch.heuristicPlan(g, file)?.map((d) => d.agentType).join('>') ?? 'planner';

test('hard requests: every part of a multi-step request gets a step', () => {
  const cases = {
    // Research, then a file
    'research the 5 best budget mechanical keyboards under $80 and put them in a spreadsheet with prices and links': 'research>code>verify',
    // Read the open page, then deliver it
    'summarize this page and email it to my team': 'browser>email',
    'translate this page to spanish and save it as a pdf': 'browser>code>verify',
    'create a google doc with notes from this youtube video': 'browser>code>verify',
    // A file made from the user's own account needs that account read first
    'help me study for my bio exam on friday using my canvas notes': 'browser>code>verify',
    // Site work, then a report by email
    'update plugins on acme.com and bobsbakery.com, then email me a summary': 'browser>email',
  };
  for (const [g, want] of Object.entries(cases)) assert.equal(kinds(g), want, g);
});

test('hard requests: comparisons split per item even when the qualities come first', () => {
  assert.deepEqual(orch.comparisonItems('compare the battery life, price and weight of the macbook air m4, dell xps 13 and framework 13'), ['macbook air m4', 'dell xps 13', 'framework 13']);
  assert.deepEqual(orch.comparisonItems('compare prices of iphone 16 and pixel 9'), ['iphone 16', 'pixel 9']);
  assert.deepEqual(orch.comparisonItems('compare ollama, lm studio and llama.cpp for running local models on a mac'), ['ollama', 'lm studio', 'llama.cpp']);
  assert.equal(kinds('compare the battery life, price and weight of the macbook air m4, dell xps 13 and framework 13'), 'research>research>research>write');
});

test('hard requests: school work is recognised however it is asked', () => {
  for (const g of [
    "what's due",
    'what do I have due before friday on canvas and gradescope? start on the easiest one',
    'check my moodle for anything overdue and draft the essay for the one worth the most points',
    'find all my assignments due this week and help me complete them',
    'anything due tomorrow for my classes?',
  ]) {
    assert.ok(preflight.isDueWorkIntent(g), g);
    assert.equal(kinds(g), 'browser', g);
  }
  for (const g of ['what bills are due this week', 'when is my rent due', 'renew my library books before they are due', 'complete the assignment on this page']) assert.ok(!preflight.isDueWorkIntent(g), g);
});

test('hard requests: due windows match the words', () => {
  const fri = new Date(2026, 11, 2, 10); // Wednesday 2 Dec 2026
  const before = parseWindow('what do I have due before friday', fri);
  assert.equal(before.label, 'before Friday');
  assert.equal(before.to.getDate(), 3); // through Thursday
  const by = parseWindow('anything due by friday?', fri);
  assert.equal(by.to.getDate(), 4);
  const late = parseWindow('anything overdue on moodle', fri);
  assert.ok(late.from < fri && late.to <= fri);
  const weekend = parseWindow('what is due this weekend', fri);
  assert.equal(weekend.from.getDate(), 5);
  assert.equal(weekend.to.getDate(), 6);
  assert.equal(parseWindow('due this week', fri).label, 'this week');
});

test('hard requests: reading the inbox is not writing an email', () => {
  for (const g of [
    'i need to get my taxes stuff together, find all the 1099s in my email',
    'read my last 5 emails and reply to the ones that need a reply',
    'check my gmail for anything from my landlord',
    'go through my inbox and unsubscribe from newsletters',
  ]) assert.ok(!engine.isEmailWorkflowIntent(g), g);
  for (const g of [
    'email sam@example.com asking to move our meeting',
    'send an email to my professor asking for an extension',
    'email my team the summary',
    'summarize this page and email it to my team',
    'write a thank-you email to the hiring manager',
    'check the forecast and send it to ana@example.com',
  ]) assert.ok(engine.isEmailWorkflowIntent(g), g);
  assert.notEqual(kinds('i need to get my taxes stuff together, find all the 1099s in my email'), 'email');
});

test('hard requests: vague references are resolved or asked about, never guessed', () => {
  for (const g of ['make it better', 'buy the cheapest one', 'do the thing we talked about yesterday', 'fix the formatting', 'the second one', 'make it shorter', 'do it again', 'redo it but in spanish']) assert.ok(orch.needsContext(g), g);
  for (const g of ['book a table for 4 at 7pm at nopa', 'fix the bug in my python script', 'summarize this page', 'make a spreadsheet of my expenses', 'post this on twitter']) assert.ok(!orch.needsContext(g), g);
  assert.match(orch.clarifyingQuestion('buy the cheapest one'), /which item/);
  assert.match(orch.clarifyingQuestion('do the thing we talked about yesterday'), /what that task was/);
});

test('hard requests: with no chat and no page, a vague request is asked about without calling a model', async () => {
  const r = await orch.resolveReference('make it better', [], { baseUrl: 'http://127.0.0.1:1/v1', apiKey: '', model: 'none' }, undefined);
  assert.equal(r.goal, '');
  assert.match(r.question, /not sure what/);
  // With a page open, "this" and "the cheapest one" mean what is on the page.
  const onPage = await orch.resolveReference('buy the cheapest one', [], { baseUrl: 'http://127.0.0.1:1/v1', apiKey: '', model: 'none' }, 'https://shop.example.com/');
  assert.equal(onPage.goal, 'buy the cheapest one');
});

test('hard requests: WordPress sites named without https, exclusions and conditions', () => {
  assert.deepEqual(wp.sitesInPrompt('update plugins on acme.com and bobsbakery.com, then email me a summary'), { named: ['https://acme.com', 'https://bobsbakery.com'], excluded: [] });
  assert.deepEqual(wp.sitesInPrompt('update wordpress on all my client sites except acme.com and bob.co'), { named: [], excluded: ['https://acme.com', 'https://bob.co'] });
  assert.deepEqual(wp.sitesInPrompt('update wordpress on shop.example.com but not blog.example.com'), { named: ['https://shop.example.com'], excluded: ['https://blog.example.com'] });
  assert.deepEqual(wp.sitesInPrompt('update my wordpress sites, see wordpress.org for the release notes'), { named: [], excluded: [] });
  assert.deepEqual(wp.conditionsInPrompt('update wordpress on all my client sites but skip any that have woocommerce until I check backups'), ['skip any that have woocommerce until I check backups']);
  assert.deepEqual(wp.conditionsInPrompt('update wordpress on all my sites'), []);
  assert.ok(preflight.isWordPressIntent('update plugins on acme.com and bobsbakery.com'));
  assert.ok(!preflight.isWordPressIntent('update my resume'));
});

test('hard requests: the planner prompt carries the rules that small models miss', () => {
  for (const rule of [/word for word/, /"find" or "tell me" means report/, /inbox.*never email/i, /add a code step/, /do not drop the last part/]) assert.match(orch.PLANNER_PROMPT, rule);
  const b = load('browserLoop.js');
  for (const rule of [/limits:/, /not when anything is bought, booked or sent/, /most likely reading/]) assert.match(b.PLAN_PROMPT, rule);
});
