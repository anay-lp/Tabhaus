// Smoke test for an installed copy of Tabhaus (run in CI after installing the .exe, .dmg, .deb or .tar.gz).
// Usage: node scripts/smoke-installed.mjs <path to the installed launcher> [label]
// Checks: it starts as a background service, the setup page opens and finds a model dropped in the models
// folder, the extension folder is ready, the browser connector is registered and reaches the running
// service ("Connected"), a second start does not start a second copy, and the connector starts the service
// by itself when it is not running (what happens when someone opens the side panel).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const exe = process.argv[2];
const label = process.argv[3] || path.basename(exe);
const HOST = 'com.agentbrowser.host';
const home = os.homedir();
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const userData = win
  ? path.join(process.env.APPDATA, 'agent-browser')
  : mac
    ? path.join(home, 'Library', 'Application Support', 'agent-browser')
    : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'agent-browser');
const chromeData = win
  ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data')
  : mac
    ? path.join(home, 'Library', 'Application Support', 'Google', 'Chrome')
    : path.join(home, '.config', 'google-chrome');
// Where the installed app's own files are, next to its launcher.
const real = fs.existsSync(exe) ? fs.realpathSync(exe) : exe;
const appDir = mac ? path.resolve(path.dirname(real), '../Resources/app') : path.join(path.dirname(real), 'app');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(500);
  }
  return null;
}

/** Asks a running service something over its local socket; resolves to its answer, or null when none runs. */
function control(command) {
  const { bridgeAddress } = require(path.join(appDir, 'dist-service', 'platform.js'));
  return new Promise((resolve) => {
    const s = net.connect(bridgeAddress(userData));
    let text = '';
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setEncoding('utf8');
    s.once('connect', () => s.write(`${JSON.stringify({ control: command })}\n`));
    s.on('data', (d) => {
      text += d;
      if (text.includes('\n')) done(JSON.parse(text.split('\n')[0]));
    });
    s.once('error', () => done(null));
    setTimeout(() => done(null), 5000);
  });
}

/** Sends the extension's first message through the connector and returns the service's first reply, or null. */
function hello(launch, ms) {
  const launcher = path.join(userData, 'native-host', win ? 'host.cmd' : 'host.sh');
  if (!fs.existsSync(launcher)) return Promise.resolve(null);
  const p = win ? spawn('cmd.exe', ['/d', '/c', launcher], { stdio: ['pipe', 'pipe', 'inherit'] }) : spawn(launcher, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const body = Buffer.from(JSON.stringify({ event: 'hello', launch }));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  p.stdin.write(Buffer.concat([head, body]));
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      p.kill();
      resolve(null);
    }, ms);
    p.stdout.once('data', (d) => {
      clearTimeout(t);
      resolve({ reply: d.subarray(4).toString(), proc: p });
    });
    p.on('error', () => resolve(null));
  });
}

/** Starts the installed launcher the way a person does (no arguments), with the setup address written to a file. */
function start(urlFile) {
  const env = { ...process.env, TABHAUS_SETUP_URL_FILE: urlFile };
  // Tabhaus.exe is Node.js itself: the Start menu shortcut gives it the service script, and so does this.
  const p = win ? spawn(exe, [path.join(appDir, 'dist-service', 'main.js')], { env, stdio: 'ignore' }) : spawn(exe, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  p.stdout?.on('data', (d) => out.push(String(d)));
  p.stderr?.on('data', (d) => out.push(String(d)));
  return { p, out };
}

console.log(`Smoke test: ${label}\n  launcher: ${exe}\n  app: ${appDir}\n  data folder: ${userData}`);
check('installed launcher exists', fs.existsSync(exe), exe);
check('installed app is complete', fs.existsSync(path.join(appDir, 'dist-service', 'main.js')) && fs.existsSync(path.join(appDir, '.installed')));
check('no Electron in the install', !fs.existsSync(path.join(appDir, 'node_modules', 'electron')));

// A fresh start, a browser to connect, and a model only this test put on the computer.
await control('quit');
fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(chromeData, { recursive: true });
const models = path.join(userData, 'models');
fs.mkdirSync(models, { recursive: true });
const fd = fs.openSync(path.join(models, 'Qwen3-8B-Q4_K_M.gguf'), 'w');
fs.ftruncateSync(fd, 60_000_000);
fs.closeSync(fd);

const urlFile = path.join(os.tmpdir(), `tabhaus-smoke-${process.pid}.txt`);
fs.rmSync(urlFile, { force: true });
const first = start(urlFile);
const up = await until(() => control('ping'), 60_000);
check('service starts', Boolean(up), up ? JSON.stringify(up) : first.out.join('').slice(-1500));
if (!up) {
  // What went wrong: the service's own log, and what the bundled Node.js prints when run in the foreground.
  const log = path.join(userData, 'service.log');
  console.log(`exit code: ${first.p.exitCode}\n--- service.log ---\n${fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(-3000) : '(none)'}`);
  const node = win ? path.join(path.dirname(real), 'node.exe') : mac ? path.resolve(path.dirname(real), '../Resources/node') : path.join(path.dirname(real), 'node');
  try {
    console.log(execFileSync(node, [path.join(appDir, 'dist-service', 'main.js'), '--background'], { encoding: 'utf8', timeout: 8000, stdio: 'pipe' }));
  } catch (e) {
    console.log(`--- foreground run ---\n${e.stdout ?? ''}${e.stderr ?? ''}${e.message}`);
  }
}

const url = await until(() => fs.existsSync(urlFile) && fs.readFileSync(urlFile, 'utf8'), 20_000);
check('setup page is served', Boolean(url), url || 'no address');

let browser, page;
if (url) {
  // AB_BROWSER picks a browser other than Playwright's own Chromium.
  browser = await chromium.launch({ executablePath: process.env.AB_BROWSER || undefined });
  page = await browser.newPage();
  await page.goto(url);
  check('setup page opens', /Tabhaus/.test(await page.title()), await page.title());
  const model = await until(async () => {
    const t = await page.evaluate(() => document.getElementById('model-status')?.textContent ?? '');
    return /Qwen3-8B/.test(t) ? t : null;
  }, 30_000);
  check('finds the model dropped in the models folder', Boolean(model), model ?? '');
  const extDir = await page.evaluate(() => document.getElementById('ext-path')?.textContent ?? '');
  check('extension folder is ready to load', Boolean(extDir) && fs.existsSync(path.join(extDir, 'manifest.json')), extDir);
}

// The browser finds the connector through a file (macOS, Linux) or the registry (Windows).
let registered = false;
if (win) {
  try {
    registered = /REG_SZ/.test(execFileSync('reg', ['query', `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST}`, '/ve'], { encoding: 'utf8' }));
  } catch {}
} else {
  registered = fs.existsSync(path.join(chromeData, 'NativeMessagingHosts', `${HOST}.json`));
}
check('Chrome connector registered', registered);

const r = await hello(false, 20_000);
check('connector reaches the running service', Boolean(r && /"ready"/.test(r.reply)), r?.reply ?? 'no reply');
if (page) {
  // The setup page polls every 2 seconds, so keep the connector attached while it looks.
  const connected = await until(async () => /Connected/.test(await page.evaluate(() => document.getElementById('ext-status')?.textContent ?? '')), 10_000);
  check('setup page shows "Connected"', Boolean(connected));
  fs.mkdirSync('smoke-output', { recursive: true });
  await page.screenshot({ path: path.join('smoke-output', `${label}-setup.png`) }).catch(() => {});
}
r?.proc.kill();

// Opening Tabhaus again while it runs hands over to the running copy instead of starting a second one.
const again = start(path.join(os.tmpdir(), `tabhaus-smoke-${process.pid}-2.txt`));
const exited = await until(() => again.p.exitCode !== null, 20_000);
check('a second start hands over to the running copy', Boolean(exited) && again.p.exitCode === 0 && (await control('ping')) !== null);

await browser?.close();
await control('quit');
const stopped = await until(async () => (await control('ping')) === null, 15_000);
check('quits when asked', Boolean(stopped));
await sleep(1000);

// Opening the side panel with Tabhaus closed: the connector starts it in the background.
const started = await hello(true, 90_000);
check('connector starts the service when it is not running', Boolean(started && /"ready"/.test(started.reply)), started?.reply ?? 'no reply in 90s');
started?.proc.kill();
await control('quit');
fs.rmSync(urlFile, { force: true });

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed for ${label}`);
process.exit(failed.length ? 1 : 0);
