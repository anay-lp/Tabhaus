// Smoke test for an installed copy of the app (run in CI after installing the .exe, .dmg, AppImage or .deb).
// Usage: node scripts/smoke-installed.mjs <path to the installed executable> [label]
// Checks: it launches, the setup window opens, a model dropped in the models folder is found, the browser
// connector is registered, the connector reaches the running app ("Connected"), and the connector can
// start the app by itself when it is not running (what happens when someone opens the side panel).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');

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

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(500);
  }
  return null;
}

/** Sends the extension's first message through the connector and returns the app's first reply, or null. */
function hello(launch, ms) {
  const dir = path.join(userData, 'native-host');
  const launcher = path.join(dir, win ? 'host.cmd' : 'host.sh');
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

console.log(`Smoke test: ${label}\n  executable: ${exe}\n  data folder: ${userData}`);
check('installed executable exists', fs.existsSync(exe), exe);

// A fresh start, a browser to connect, and a model only this test put on the computer.
fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(chromeData, { recursive: true });
const models = path.join(userData, 'models');
fs.mkdirSync(models, { recursive: true });
const fd = fs.openSync(path.join(models, 'Qwen3-8B-Q4_K_M.gguf'), 'w');
fs.ftruncateSync(fd, 60_000_000);
fs.closeSync(fd);

let app;
try {
  app = await _electron.launch({ executablePath: exe, args: [], env: { ...process.env }, timeout: 90_000 });
  check('app launches', true);
} catch (e) {
  check('app launches', false, String(e.message).split('\n').slice(0, 6).join(' | '));
}

if (app) {
  const page = await until(async () => app.windows().find((w) => /setup\.html/.test(w.url())), 30_000);
  check('setup window opens', Boolean(page), page ? await page.title() : 'no setup window');
  if (page) {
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
  check('connector reaches the running app', Boolean(r && /"ready"/.test(r.reply)), r?.reply ?? 'no reply');
  // The setup page polls every 2 seconds, so keep the connector attached while it looks.
  if (page) {
    const connected = await until(async () => /Connected/.test(await page.evaluate(() => document.getElementById('ext-status')?.textContent ?? '')), 10_000);
    check('setup window shows "Connected"', Boolean(connected));
    fs.mkdirSync('smoke-output', { recursive: true });
    await page.screenshot({ path: path.join('smoke-output', `${label}-setup.png`) }).catch(() => {});
  }
  r?.proc.kill();
  await Promise.race([app.close().catch(() => {}), sleep(10_000)]);
  try {
    app.process().kill('SIGKILL');
  } catch {}
  await sleep(3000);

  // Opening the side panel with the app closed: the connector starts it, with no window.
  const started = await hello(true, 90_000);
  check('connector starts the app when it is not running', Boolean(started && /"ready"/.test(started.reply)), started?.reply ?? 'no reply in 90s');
  started?.proc.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed for ${label}`);
process.exit(failed.length ? 1 : 0);
