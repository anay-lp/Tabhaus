// Chrome native messaging (length-prefixed stdio) <-> the app's private socket (one JSON per line).
// When the app is not running and the extension asks for it ({ event: 'hello', launch: true }), it is started here.
const net = require('net');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const SOCKET = process.env.AGENT_BROWSER_SOCKET;
const ROOT = path.resolve(__dirname, '../..');
let sock = null;
let first = null; // resolves with the extension's first message
const firstMessage = new Promise((r) => (first = r));
const pending = [];
let buf = Buffer.alloc(0);

process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const n = buf.readUInt32LE(0);
    const msg = buf.subarray(4, 4 + n).toString();
    buf = buf.subarray(4 + n);
    first(msg);
    if (sock) sock.write(msg + '\n');
    else pending.push(msg);
  }
});

const end = () => process.exit(0);
process.stdin.on('end', end);

function attach(s) {
  sock = s;
  for (const m of pending.splice(0)) s.write(m + '\n');
  let text = '';
  s.setEncoding('utf8');
  s.on('data', (d) => {
    text += d;
    for (let i; (i = text.indexOf('\n')) >= 0; text = text.slice(i + 1)) {
      const body = Buffer.from(text.slice(0, i));
      const head = Buffer.alloc(4);
      head.writeUInt32LE(body.length);
      process.stdout.write(Buffer.concat([head, body]));
    }
  });
  s.on('close', end);
  s.on('error', end);
}

const tryConnect = () =>
  new Promise((resolve) => {
    const s = net.connect(SOCKET);
    s.once('connect', () => resolve(s));
    s.once('error', () => resolve(null));
  });

/**
 * How to start the app: launch.json beside this file (written by the app, for an installed copy or a
 * checkout), else this checkout. Detached so it outlives this connector.
 */
function launchCommand() {
  try {
    const cmd = JSON.parse(fs.readFileSync(path.join(__dirname, 'launch.json'), 'utf8'));
    if (Array.isArray(cmd) && cmd.length && cmd.every((c) => typeof c === 'string') && fs.existsSync(cmd[0])) return cmd;
  } catch {}
  return fs.existsSync(path.join(ROOT, 'dist-electron/main.js')) ? [process.execPath, ROOT, '--headless'] : null;
}

function launch() {
  const cmd = launchCommand();
  if (process.env.AGENT_BROWSER_NO_LAUNCH || !cmd) return false;
  const env = { ...process.env, VITE_DEV_SERVER_URL: 'false' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.AGENT_BROWSER_SOCKET;
  // Headless: the extension needs the agent, not the app's own browser window.
  spawn(cmd[0], cmd.slice(1), { cwd: path.dirname(cmd[0]), env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return true;
}

(async () => {
  const s = await tryConnect();
  if (s) return attach(s);
  // Not running: only start it when the extension asked (a person opened the panel or sent a task), never on a background retry.
  const hello = await Promise.race([firstMessage, new Promise((r) => setTimeout(() => r(null), 3000))]);
  let wants = false;
  try {
    wants = JSON.parse(hello).launch === true;
  } catch {}
  if (!wants || !launch()) return end();
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const s2 = await tryConnect();
    if (s2) return attach(s2);
  }
  end();
})();
