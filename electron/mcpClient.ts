import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { app } from 'electron';
import { JsonStore } from './jsonStore';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
}

export interface McpTool {
  server: string;
  name: string;
  description: string;
  inputSchema: Record<string, any>;
}

/** A small environment for MCP servers: enough to find their tools, without the rest of this app's variables. */
function mcpEnv(): NodeJS.ProcessEnv {
  if (process.platform === 'win32') {
    const keep = ['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'ComSpec', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH'];
    return Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  }
  return {
    PATH: ['/opt/homebrew/bin', '/usr/local/bin', process.env.PATH || '/usr/bin:/bin'].join(path.delimiter),
    HOME: process.env.HOME,
    LANG: 'en_US.UTF-8',
  };
}

/** npx and most MCP launchers are .cmd files on Windows, which only start through cmd.exe. */
export function launchCommand(command: string, args: string[], platform = process.platform): [string, string[], boolean] {
  if (platform !== 'win32' || /\.exe$/i.test(command)) return [command, args, false];
  const quote = (a: string) => (a === '' || /[\s"&|<>^()%!]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);
  return ['cmd.exe', ['/d', '/s', '/c', `"${[command, ...args].map(quote).join(' ')}"`], true];
}

/** One stdio MCP server connection: newline-delimited JSON-RPC 2.0. */
class McpConnection {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private buffer = '';
  private ready: Promise<void>;
  public closed = false;

  constructor(config: McpServerConfig) {
    const [cmd, argv, verbatim] = launchCommand(config.command, config.args);
    this.child = spawn(cmd, argv, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: mcpEnv(),
      windowsVerbatimArguments: verbatim,
      windowsHide: true,
    });
    this.child.stdout.setEncoding('utf-8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    this.child.stderr.resume();
    this.child.stdin.on('error', () => {});
    const fail = (err: Error) => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
    this.child.on('error', fail);
    this.child.on('exit', () => fail(new Error(`MCP server "${config.name}" exited.`)));
    this.ready = this.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'agent-browser', version: '1.0.0' },
    }).then(() => this.send({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    this.ready.catch(() => {});
  }

  private send(msg: unknown): void {
    if (!this.closed) this.child.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.method && msg.id !== undefined) {
        this.send(
          msg.method === 'ping'
            ? { jsonrpc: '2.0', id: msg.id, result: {} }
            : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Not supported' } }
        );
        continue;
      }
      const p = this.pending.get(msg.id);
      if (!p) continue;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
      else p.resolve(msg.result);
    }
  }

  public request(method: string, params: unknown, timeoutMs = 20_000, signal?: AbortSignal): Promise<any> {
    if (this.closed) return Promise.reject(new Error('MCP server is not running.'));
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

  public whenReady(): Promise<void> {
    return this.ready;
  }

  public close(): void {
    this.child.kill();
  }
}

export class McpManager {
  private store: JsonStore<McpServerConfig[]>;
  private connections = new Map<string, McpConnection>();

  constructor(customPath?: string) {
    this.store = new JsonStore<McpServerConfig[]>(
      () => customPath || path.join(app.getPath('userData'), 'mcp-servers.json'),
      () => [],
      Array.isArray
    );
  }

  public async getServers(): Promise<McpServerConfig[]> {
    return (await this.store.load()).map((s) => ({ ...s }));
  }

  public async saveServer(input: Partial<McpServerConfig>): Promise<McpServerConfig[]> {
    const name = String(input.name ?? '').trim();
    const command = String(input.command ?? '').trim();
    if (!name || !command) throw new Error('An MCP server needs a name and a command.');
    const list = await this.store.load();
    const existing = list.find((s) => s.id === input.id);
    const fields = { name, command, args: (input.args ?? []).map(String), enabled: input.enabled ?? true };
    if (existing) {
      this.disconnect(existing.id);
      Object.assign(existing, fields);
    } else {
      list.push({ id: `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...fields });
    }
    await this.store.save();
    return this.getServers();
  }

  public async removeServer(id: string): Promise<McpServerConfig[]> {
    this.disconnect(id);
    await this.store.replace((await this.store.load()).filter((s) => s.id !== id));
    return this.getServers();
  }

  private disconnect(id: string): void {
    this.connections.get(id)?.close();
    this.connections.delete(id);
  }

  private async connect(server: McpServerConfig): Promise<McpConnection> {
    let conn = this.connections.get(server.id);
    if (!conn || conn.closed) {
      conn = new McpConnection(server);
      this.connections.set(server.id, conn);
    }
    await conn.whenReady();
    return conn;
  }

  public async listTools(): Promise<{ tools: McpTool[]; errors: string[] }> {
    const tools: McpTool[] = [];
    const errors: string[] = [];
    await Promise.all(
      (await this.store.load())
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
          } catch (err) {
            this.disconnect(s.id);
            errors.push(`${s.name}: ${err instanceof Error ? err.message : String(err)}`);
          }
        })
    );
    return { tools, errors };
  }

  public async callTool(serverName: string, tool: string, args: unknown, signal?: AbortSignal): Promise<string> {
    const server = (await this.store.load()).find((s) => s.name === serverName && s.enabled);
    if (!server) throw new Error(`MCP server "${serverName}" is not configured.`);
    const res = await (await this.connect(server)).request('tools/call', { name: tool, arguments: args ?? {} }, 120_000, signal);
    const text = (res?.content ?? [])
      .map((c: any) => (c.type === 'text' ? c.text : `[${c.type}]`))
      .join('\n');
    if (res?.isError) throw new Error(text || 'The tool reported an error.');
    return text;
  }

  public dispose(): void {
    for (const id of [...this.connections.keys()]) this.disconnect(id);
  }
}

export const mcpManager = new McpManager();
