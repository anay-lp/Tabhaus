"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.mcpManager = exports.McpManager = void 0;
exports.launchCommand = launchCommand;
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const env_1 = require("./env");
const jsonStore_1 = require("./jsonStore");
/** A small environment for MCP servers: enough to find their tools, without the rest of this app's variables. */
function mcpEnv() {
    if (process.platform === 'win32') {
        const keep = ['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'ComSpec', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH'];
        return Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
    }
    return {
        PATH: ['/opt/homebrew/bin', '/usr/local/bin', process.env.PATH || '/usr/bin:/bin'].join(node_path_1.default.delimiter),
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
    };
}
/** npx and most MCP launchers are .cmd files on Windows, which only start through cmd.exe. */
function launchCommand(command, args, platform = process.platform) {
    if (platform !== 'win32' || /\.exe$/i.test(command))
        return [command, args, false];
    const quote = (a) => (a === '' || /[\s"&|<>^()%!]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);
    return ['cmd.exe', ['/d', '/s', '/c', `"${[command, ...args].map(quote).join(' ')}"`], true];
}
/** One stdio MCP server connection: newline-delimited JSON-RPC 2.0. */
class McpConnection {
    child;
    nextId = 1;
    pending = new Map();
    buffer = '';
    ready;
    closed = false;
    constructor(config) {
        const [cmd, argv, verbatim] = launchCommand(config.command, config.args);
        this.child = (0, node_child_process_1.spawn)(cmd, argv, {
            stdio: ['pipe', 'pipe', 'pipe'],
            env: mcpEnv(),
            windowsVerbatimArguments: verbatim,
            windowsHide: true,
        });
        this.child.stdout.setEncoding('utf-8');
        this.child.stdout.on('data', (chunk) => this.onData(chunk));
        this.child.stderr.resume();
        this.child.stdin.on('error', () => { });
        const fail = (err) => {
            this.closed = true;
            for (const p of this.pending.values())
                p.reject(err);
            this.pending.clear();
        };
        this.child.on('error', fail);
        this.child.on('exit', () => fail(new Error(`MCP server "${config.name}" exited.`)));
        this.ready = this.request('initialize', {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'agent-browser', version: '1.0.0' },
        }).then(() => this.send({ jsonrpc: '2.0', method: 'notifications/initialized' }));
        this.ready.catch(() => { });
    }
    send(msg) {
        if (!this.closed)
            this.child.stdin.write(`${JSON.stringify(msg)}\n`);
    }
    onData(chunk) {
        this.buffer += chunk;
        let nl;
        while ((nl = this.buffer.indexOf('\n')) >= 0) {
            const line = this.buffer.slice(0, nl).trim();
            this.buffer = this.buffer.slice(nl + 1);
            if (!line)
                continue;
            let msg;
            try {
                msg = JSON.parse(line);
            }
            catch {
                continue;
            }
            if (msg.method && msg.id !== undefined) {
                this.send(msg.method === 'ping'
                    ? { jsonrpc: '2.0', id: msg.id, result: {} }
                    : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Not supported' } });
                continue;
            }
            const p = this.pending.get(msg.id);
            if (!p)
                continue;
            this.pending.delete(msg.id);
            if (msg.error)
                p.reject(new Error(msg.error.message || 'MCP error'));
            else
                p.resolve(msg.result);
        }
    }
    request(method, params, timeoutMs = 20_000, signal) {
        if (this.closed)
            return Promise.reject(new Error('MCP server is not running.'));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                this.pending.delete(id);
            };
            const onAbort = () => {
                cleanup();
                reject(new Error('Aborted'));
            };
            const timer = setTimeout(() => {
                cleanup();
                reject(new Error(`MCP ${method} timed out.`));
            }, timeoutMs);
            signal?.addEventListener('abort', onAbort, { once: true });
            this.pending.set(id, {
                resolve: (v) => {
                    cleanup();
                    resolve(v);
                },
                reject: (e) => {
                    cleanup();
                    reject(e);
                },
            });
            this.send({ jsonrpc: '2.0', id, method, params });
        });
    }
    whenReady() {
        return this.ready;
    }
    close() {
        this.child.kill();
    }
}
class McpManager {
    store;
    connections = new Map();
    constructor(customPath) {
        this.store = new jsonStore_1.JsonStore(() => customPath || node_path_1.default.join((0, env_1.userDataDir)(), 'mcp-servers.json'), () => [], Array.isArray);
    }
    async getServers() {
        return (await this.store.load()).map((s) => ({ ...s }));
    }
    async saveServer(input) {
        const name = String(input.name ?? '').trim();
        const command = String(input.command ?? '').trim();
        if (!name || !command)
            throw new Error('An MCP server needs a name and a command.');
        const list = await this.store.load();
        const existing = list.find((s) => s.id === input.id);
        const fields = { name, command, args: (input.args ?? []).map(String), enabled: input.enabled ?? true };
        if (existing) {
            this.disconnect(existing.id);
            Object.assign(existing, fields);
        }
        else {
            list.push({ id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...fields });
        }
        await this.store.save();
        return this.getServers();
    }
    async removeServer(id) {
        this.disconnect(id);
        await this.store.replace((await this.store.load()).filter((s) => s.id !== id));
        return this.getServers();
    }
    disconnect(id) {
        this.connections.get(id)?.close();
        this.connections.delete(id);
    }
    async connect(server) {
        let conn = this.connections.get(server.id);
        if (!conn || conn.closed) {
            conn = new McpConnection(server);
            this.connections.set(server.id, conn);
        }
        await conn.whenReady();
        return conn;
    }
    async listTools() {
        const tools = [];
        const errors = [];
        await Promise.all((await this.store.load())
            .filter((s) => s.enabled)
            .map(async (s) => {
            try {
                const res = await (await this.connect(s)).request('tools/list', {});
                for (const t of res?.tools ?? []) {
                    tools.push({
                        server: s.name,
                        name: String(t.name),
                        description: String(t.description ?? ''),
                        inputSchema: t.inputSchema ?? { type: 'object' },
                    });
                }
            }
            catch (err) {
                this.disconnect(s.id);
                errors.push(`${s.name}: ${err instanceof Error ? err.message : String(err)}`);
            }
        }));
        return { tools, errors };
    }
    async callTool(serverName, tool, args, signal) {
        const server = (await this.store.load()).find((s) => s.name === serverName && s.enabled);
        if (!server)
            throw new Error(`MCP server "${serverName}" is not configured.`);
        const res = await (await this.connect(server)).request('tools/call', { name: tool, arguments: args ?? {} }, 120_000, signal);
        const text = (res?.content ?? [])
            .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`))
            .join('\n');
        if (res?.isError)
            throw new Error(text || 'The tool reported an error.');
        return text;
    }
    dispose() {
        for (const id of [...this.connections.keys()])
            this.disconnect(id);
    }
}
exports.McpManager = McpManager;
exports.mcpManager = new McpManager();
