"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.stopSetupServer = stopSetupServer;
exports.setupPageUrl = setupPageUrl;
const node_crypto_1 = __importDefault(require("node:crypto"));
const promises_1 = __importDefault(require("node:fs/promises"));
const node_http_1 = __importDefault(require("node:http"));
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const IDLE_MS = 30 * 60_000;
let server = null;
let address = '';
let token = '';
let idle = null;
function keepAlive() {
    if (idle)
        clearTimeout(idle);
    idle = setTimeout(stopSetupServer, IDLE_MS);
    idle.unref();
}
function stopSetupServer() {
    server?.close();
    server = null;
    address = '';
}
const send = (res, code, type, body) => {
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
async function setupPageUrl(handlers) {
    keepAlive();
    if (server && address)
        return `${address}/?t=${token}`;
    token = node_crypto_1.default.randomBytes(24).toString('hex');
    const s = node_http_1.default.createServer(async (req, res) => {
        // A web page cannot reach this through another name for this computer (DNS rebinding).
        if (req.headers.host !== address.replace('http://', ''))
            return send(res, 421, 'text/plain', 'Wrong host');
        const url = new URL(req.url ?? '/', address);
        keepAlive();
        if (req.method === 'GET' && (url.pathname === '/logo.svg' || url.pathname === '/icon.png')) {
            const file = await promises_1.default.readFile(node_path_1.default.join((0, env_1.appRoot)(), 'assets', url.pathname.slice(1))).catch(() => null);
            return file ? send(res, 200, url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png', file) : send(res, 404, 'text/plain', '');
        }
        if (req.method === 'GET' && url.pathname === '/') {
            if (url.searchParams.get('t') !== token)
                return send(res, 403, 'text/plain', 'Open setup from Tabhaus.');
            return send(res, 200, 'text/html; charset=utf-8', await promises_1.default.readFile(node_path_1.default.join((0, env_1.appRoot)(), 'assets', 'setup.html')));
        }
        const m = /^\/api\/([\w-]+)$/.exec(url.pathname);
        const fn = m && Object.prototype.hasOwnProperty.call(handlers, m[1]) ? handlers[m[1]] : null;
        if (req.method !== 'POST' || !fn)
            return send(res, 404, 'text/plain', '');
        // Same page only: the token is a header, which a form or image on another site cannot set.
        if (req.headers['x-tabhaus-token'] !== token || (req.headers.origin && req.headers.origin !== address))
            return send(res, 403, 'text/plain', '');
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
            body += chunk;
            if (body.length > 64_000)
                return send(res, 413, 'text/plain', '');
        }
        try {
            const args = body ? JSON.parse(body) : [];
            const result = await fn(...(Array.isArray(args) ? args : []));
            send(res, 200, 'application/json', JSON.stringify({ result: result ?? null }));
        }
        catch (err) {
            send(res, 200, 'application/json', JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
    });
    await new Promise((resolve, reject) => {
        s.once('error', reject);
        s.listen(0, '127.0.0.1', () => resolve());
    });
    const port = s.address().port;
    server = s;
    address = `http://127.0.0.1:${port}`;
    return `${address}/?t=${token}`;
}
