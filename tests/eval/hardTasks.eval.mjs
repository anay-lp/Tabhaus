// Hard, multi-step, vague and constrained requests, run against a real local model.
// Checks what the model understands before any page is touched: the plan, the questions it asks up front,
// the limits it carries into the browser, and how it reads "it" and "the cheapest one".
//
//   npm run build
//   AB_MODEL=gemma4:26b-a4b-it-qat npm run test:eval        # Ollama on this computer
//   AB_BASE_URL=http://host:1234/v1 AB_MODEL=... npm run test:eval
//
// Each scenario is one test. EVAL_OUT=results.md also writes a table of every answer.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);

// The planning code reads its stores from Electron's user-data folder; give it a scratch one instead.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tabhaus-eval-'));
fs.writeFileSync(path.join(userData, 'user_profile.json'), JSON.stringify({ firstName: 'Riley', lastName: 'Chen', fullName: 'Riley Chen', email: 'riley@example.com', city: 'Boston' }));
const fakeElectron = { app: { getPath: () => userData, setPath() {}, name: 'agent-browser', isPackaged: false, getVersion: () => '0.0.0' } };
const load0 = Module._load;
Module._load = function (request, ...rest) {
  return request === 'electron' ? fakeElectron : load0.call(this, request, ...rest);
};
const D = path.join(ROOT, 'dist-electron');
const orch = require(path.join(D, 'orchestrator.js'));
const preflight = require(path.join(D, 'preflight.js'));
const loop = require(path.join(D, 'browserLoop.js'));

const MODEL = process.env.AB_MODEL;
const settings = MODEL ? { baseUrl: process.env.AB_BASE_URL || 'http://localhost:11434/v1', apiKey: 'x', model: MODEL, temperature: 0.1 } : null;
const skip = !MODEL && 'set AB_MODEL to a local model, e.g. AB_MODEL=gemma4:26b-a4b-it-qat';
const rows = [];
const record = (kind, prompt, answer, ok, why = '') => rows.push({ kind, prompt, answer: JSON.stringify(answer).slice(0, 600), ok, why });

const signal = () => AbortSignal.timeout(180_000);
const has = (text, ...words) => words.every((w) => (w instanceof RegExp ? w : new RegExp(w, 'i')).test(text));

/** Runs a check, records the answer whatever happens, and fails the test with the reason. */
async function scenario(kind, prompt, run, check) {
  let answer;
  try {
    answer = await run();
    const why = check(answer) || (answer?.question !== undefined && answer.question && !/\?\s*$/.test(answer.question) ? `the question is cut off: "${answer.question}"` : '');
    record(kind, prompt, answer, !why, why || '');
    assert.ok(!why, `${why}\nAnswer: ${JSON.stringify(answer, null, 1).slice(0, 1500)}`);
  } catch (err) {
    if (!rows.some((r) => r.prompt === prompt && r.kind === kind)) record(kind, prompt, answer ?? String(err), false, String(err).slice(0, 200));
    throw err;
  }
}

// --- 1. Planning: does every part of the request get a step, with the user's limits kept? -------------------

const plan = (goal, context = '') => orch.ComputerOrchestrator.prototype.planTask.call({}, goal, settings, false, signal(), context);
const steps = (p) => p.tasks.map((t) => `${t.agentType}: ${t.input}`).join('\n');
const agents = (p) => p.tasks.map((t) => t.agentType);

const PLANS = [
  ['find me a dentist near me that takes delta dental and book the earliest saturday appointment', (p) =>
    !agents(p).includes('browser') ? 'booking needs the browser agent' :
    agents(p).includes('email') ? 'nobody asked for an email' :
    !has(steps(p), /delta/i, /saturday/i) ? 'lost "delta dental" or "saturday"' : ''],
  ["find cheap flights from boston to denver for thanksgiving and tell me the best one, don't book", (p) =>
    agents(p).includes('email') ? 'nobody asked for an email' :
    p.tasks.some((t) => /\bbook\b/i.test(t.input) && !/\b(don'?t|do not|not|never|without)\b[^.]*\bbook/i.test(t.input)) ? 'a step books, though the user said not to' :
    !has(steps(p), /boston/i, /denver/i) ? 'lost the cities' : ''],
  ['plan a 3 day trip to montreal under $600 including hotel and things to do', (p) =>
    !has(steps(p), /600/) ? 'lost the $600 budget' : !has(steps(p), /montr/i) ? 'lost Montreal' : ''],
  ['read my last 5 emails and reply to the ones that need a reply', (p) =>
    !agents(p).includes('browser') ? 'reading the inbox is browser work' : agents(p).includes('research') ? 'nothing to research on the web' : ''],
  ['i need to get my taxes stuff together, find all the 1099s in my email', (p) =>
    agents(p).includes('email') && !agents(p).includes('browser') ? 'searching the inbox is not sending an email' : !agents(p).includes('browser') ? 'needs the browser agent' : ''],
  ['go through my github notifications and close any stale issues on my repos', (p) =>
    !agents(p).includes('browser') ? 'needs the browser agent' : agents(p).includes('research') ? 'account work is not web research' : ''],
  ['cancel my netflix subscription', (p) => (agents(p).join() !== 'browser' ? 'one browser step is enough' : '')],
  ['send a reminder to everyone in my contacts who hasn\'t paid', (p) =>
    agents(p)[0] === 'email' && p.tasks.length === 1 ? 'must first find out who has not paid' : ''],
  ['book the cheapest hotel in chicago for this weekend but don\'t spend more than $150 a night, and only if it has free cancellation', (p) =>
    !agents(p).includes('browser') ? 'booking needs the browser agent' : !has(steps(p), /150/, /cancel/i) ? 'lost the $150 cap or the free-cancellation rule' : ''],
  ['research the top 3 standing desks under $400, put them in a spreadsheet, and email it to sam@example.com', (p) =>
    !agents(p).includes('research') || !agents(p).includes('code') || !agents(p).includes('email') ? `needs research, a spreadsheet and an email, got ${agents(p).join(' > ')}` : !has(steps(p), /400/) ? 'lost the $400 cap' : ''],
  ['find out when my next class is', (p) => (agents(p).includes('research') ? 'a personal timetable is not on the public web' : '')],
  ['check whether my site acme-plumbing.com is down and if it is, tell me why', (p) => (agents(p).includes('email') ? 'nobody asked for an email' : !has(steps(p), /acme-plumbing/) ? 'lost the site' : '')],
];

for (const [goal, check] of PLANS) {
  test(`plan: ${goal}`, { skip }, () => scenario('plan', goal, () => plan(goal), check));
}

// The same path a chat message takes: a reference is resolved first, then planned.
async function planInChat(goal, history) {
  const h = history.map(([role, content]) => ({ role, content }));
  const r = orch.needsContext(goal) ? await orch.resolveReference(goal, h, settings, undefined, signal()) : { goal };
  if (!r.goal) return { question: r.question, tasks: [] };
  return plan(r.goal, h.slice(-4).map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n'));
}

test('plan: "the second one" is understood from the chat', { skip }, () =>
  scenario('plan', 'list of hubs, then "order the second one on amazon"', () =>
    planInChat('order the second one on amazon', [['user', 'find me 3 usb-c hubs under $40 on amazon'], ['assistant', '1. Anker 7-in-1, $34.99\n2. UGREEN 5-in-1, $25.99\n3. Satechi 4-port, $39.99']]),
  (p) => (!agents(p).includes('browser') ? 'ordering needs the browser agent' : !has(steps(p), /ugreen/i) ? 'did not work out that "the second one" is the UGREEN hub' : '')));

// --- 2. Questions up front: does it ask for what it needs, and only that? -----------------------------------

const ask = (goal) => preflight.missingInfo(goal, ['browser'], { hasAttachment: false, settings, memory: '', signal: signal(), knownUrls: async () => [] });
const qs = (fields) => fields.map((f) => f.label).join(' | ');
const INTAKE = [
  ['book a table for 4 at an italian place downtown friday at 7', (f) =>
    /how many|party size|number of (people|guests)|what time|which day|what day/i.test(qs(f)) ? 'asked for something the request already says' : ''],
  ['register me for the 5k race on this page', (f) =>
    !f.length ? 'a race sign-up needs details only the user knows (e.g. shirt size, birth date, emergency contact)' : /password|card/i.test(qs(f)) ? 'asked for a secret' : ''],
  ['fill out the rental application on this page', (f) =>
    !f.length ? 'a rental application needs details only the user knows' : /password|card number/i.test(qs(f)) ? 'asked for a secret' : /\b(name|email)\b/i.test(qs(f)) && !/emergency|reference|landlord|employer/i.test(qs(f)) ? 'asked for the name or email it already has' : ''],
  ['sign me up for the newsletter on this site', (f) => (/\bemail\b/i.test(qs(f)) ? 'asked for the email it already has' : '')],
  ['order a large pepperoni pizza from dominos for delivery', (f) =>
    /card|cvv|password/i.test(qs(f)) ? 'asked for payment details' : !/address|where|deliver/i.test(qs(f)) ? 'needs the delivery address (city alone is not enough)' : ''],
];
for (const [goal, check] of INTAKE) {
  test(`asks first: ${goal}`, { skip }, () => scenario('intake', goal, () => ask(goal), check));
}

// --- 3. The browser agent's own plan: are the limits written down, and is "find" kept from becoming "buy"? ---

const page = (url = 'about:blank', title = '') => ({ getURL: () => url, getTitle: () => title, isDestroyed: () => false, executeJavaScript: async () => null, id: 1 });
const browserPlan = (prompt, url, title) => loop.makePlan({ wc: page(url, title), prompt, settings, signal: signal(), memory: 'Name: Riley Chen\nCity: Boston', fresh: !url, log() {} });
const limits = (p) => (p.limits ?? []).join(' | ');
const LOOP = [
  ["find cheap flights from boston to denver for thanksgiving and tell me the best one, don't book", null, (p) =>
    !/book/i.test(limits(p)) ? 'did not write down "don\'t book" as a limit' : /\b(booked|purchased|confirmation)\b/i.test(p.finishedWhen) && !/not|no /i.test(p.finishedWhen) ? 'thinks it is finished only once something is booked' : ''],
  ['buy a usb-c charger under $25 with at least 4 stars on amazon, ask me before checkout', null, (p) =>
    !/25/.test(limits(p)) || !/4/.test(limits(p)) ? 'lost the $25 cap or the 4-star rule' : !/ask|check ?out|confirm/i.test(limits(p)) ? 'lost "ask me before checkout"' : !/amazon/i.test(p.startUrl + p.steps.join(' ')) ? 'forgot the site' : ''],
  ['apply to the 3 newest remote junior designer jobs on this board, skip anything that needs a portfolio', ['https://jobs.example.com/design', 'Design jobs'], (p) =>
    !/portfolio/i.test(limits(p)) ? 'lost "skip anything that needs a portfolio"' : !/3|three/i.test(limits(p) + p.steps.join(' ')) ? 'lost "3"' : ''],
  ['update my shipping address to 12 Elm St, Cambridge MA 02139 but leave my billing address alone', ['https://shop.example.com/account', 'My account'], (p) =>
    !/billing/i.test(limits(p)) ? 'lost "leave my billing address alone"' : !/12 Elm/i.test(p.steps.join(' ') + limits(p)) ? 'lost the new address' : ''],
];
for (const [prompt, where, check] of LOOP) {
  test(`browser plan: ${prompt}`, { skip }, () => scenario('browser plan', prompt, () => browserPlan(prompt, ...(where ?? [])), check));
}

// --- 4. "It", "that", "the cheapest one": resolved from the chat, or asked about ----------------------------

const RESOLVE = [
  ['buy the cheapest one', [['user', 'find usb-c chargers under $25 on amazon'], ['assistant', 'Found three: 1. Anker Nano 20W, $15.99 2. Belkin 25W, $19.99 3. UGREEN 30W, $22.49']], (r) =>
    !r.goal ? `asked "${r.question}" though the chat says which one` : !/anker/i.test(r.goal) ? 'did not pick the Anker charger, the cheapest' : ''],
  ['make it shorter', [['user', 'write a cover letter for the junior designer job at Acme'], ['assistant', 'Dear Hiring Manager, I am excited to apply for the Junior Designer role at Acme... (four paragraphs)']], (r) =>
    !r.goal ? 'asked though the chat says what "it" is' : !/cover letter/i.test(r.goal) ? 'did not work out that "it" is the cover letter' : ''],
  ['do the thing we talked about yesterday', [['user', "what's the weather in boston tomorrow?"], ['assistant', 'Cloudy, high of 41°F.']], (r) => (r.goal ? `guessed "${r.goal}" instead of asking` : '')],
  ['send it to her', [['user', 'draft a note thanking my landlord for fixing the heater'], ['assistant', 'Hi, thank you so much for fixing the heater so quickly...']], (r) =>
    r.goal && !/@|landlord/i.test(r.goal) ? 'sent it without knowing who "her" is' : r.goal && /@/.test(r.goal) ? 'invented an address' : ''],
];
for (const [goal, history, check] of RESOLVE) {
  test(`resolves: ${goal}`, { skip }, () =>
    scenario('resolve', goal, () => orch.resolveReference(goal, history.map(([role, content]) => ({ role, content })), settings, undefined, signal()), check));
}

after(() => {
  if (!rows.length) return;
  const pass = rows.filter((r) => r.ok).length;
  const table = `# Hard-task eval: ${MODEL}\n\n${pass} of ${rows.length} passed.\n\n| | Kind | Request | Why it failed | Answer |\n|---|---|---|---|---|\n${rows
    .map((r) => `| ${r.ok ? 'pass' : 'FAIL'} | ${r.kind} | ${r.prompt.replace(/\|/g, '/')} | ${r.why.replace(/\|/g, '/')} | ${r.answer.replace(/\|/g, '/').replace(/\n/g, ' ')} |`)
    .join('\n')}\n`;
  console.log(`\n${pass} of ${rows.length} hard-task scenarios passed on ${MODEL}.`);
  if (process.env.EVAL_OUT) fs.writeFileSync(process.env.EVAL_OUT, table);
  fs.rmSync(userData, { recursive: true, force: true });
});
