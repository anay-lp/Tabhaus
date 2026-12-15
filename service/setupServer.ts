import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { appRoot } from './env';

/**
 * The setup page (find a model, add the extension), served to the person's own browser from this computer
 * only. It answers on 127.0.0.1, only to requests that carry a random token that is in the address the
 * service opened, and only while someone is using it.
 */

export type SetupHandlers = Record<string, (...args: unknown[]) => unknown>;

const IDLE_MS = 30 * 60_000;

let server: http.Server | null = null;
let address = '';
let token = '';
let idle: NodeJS.Timeout | null = null;

function keepAlive(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(stopSetupServer, IDLE_MS);
  idle.unref();
}

export function stopSetupServer(): void {
  server?.close();
  server = null;
  address = '';
}

const send = (res: http.ServerResponse, code: number, type: string, body: string | Buffer) => {
  res.writeHead(code, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  });
  res.end(body);
};

/** Starts the setup page if needed and returns its address (with the token). */
export async function setupPageUrl(handlers: SetupHandlers): Promise<string> {
  keepAlive();
  if (server && address) return `${address}/?t=${token}`;
  token = crypto.randomBytes(24).toString('hex');
  const s = http.createServer(async (req, res) => {
    // A web page cannot reach this through another name for this computer (DNS rebinding).
    if (req.headers.host !== address.replace('http://', '')) return send(res, 421, 'text/plain', 'Wrong host');
    const url = new URL(req.url ?? '/', address);
    keepAlive();
    if (req.method === 'GET' && (url.pathname === '/logo.svg' || url.pathname === '/icon.png')) {
      const file = await fs.readFile(path.join(appRoot(), 'assets', url.pathname.slice(1))).catch(() => null);
      return file ? send(res, 200, url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png', file) : send(res, 404, 'text/plain', '');
    }
    if (req.method === 'GET' && url.pathname === '/') {
      if (url.searchParams.get('t') !== token) return send(res, 403, 'text/plain', 'Open setup from Tabhaus.');
      return send(res, 200, 'text/html; charset=utf-8', await fs.readFile(path.join(appRoot(), 'assets', 'setup.html')));
    }
    const m = /^\/api\/([\w-]+)$/.exec(url.pathname);
    const fn = m && Object.prototype.hasOwnProperty.call(handlers, m[1]) ? handlers[m[1]] : null;
    if (req.method !== 'POST' || !fn) return send(res, 404, 'text/plain', '');
    // Same page only: the token is a header, which a form or image on another site cannot set.
    if (req.headers['x-tabhaus-token'] !== token || (req.headers.origin && req.headers.origin !== address)) return send(res, 403, 'text/plain', '');
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 64_000) return send(res, 413, 'text/plain', '');
    }
    try {
      const args = body ? JSON.parse(body) : [];
      const result = await fn(...(Array.isArray(args) ? args : []));
      send(res, 200, 'application/json', JSON.stringify({ result: result ?? null }));
    } catch (err) {
      send(res, 200, 'application/json', JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (s.address() as { port: number }).port;
  server = s;
  address = `http://127.0.0.1:${port}`;
  return `${address}/?t=${token}`;
}
