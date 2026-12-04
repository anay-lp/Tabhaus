import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { app } from 'electron';
import { JsonStore } from './jsonStore';
import { escapeHtml, htmlPage, markdownToHtml, markdownToPdf, parseCsv, rowsToXlsx, tableHtml, toCsv, type Cell } from './documents';

export interface ExecutionResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut?: boolean;
  aborted?: boolean;
  /** True when the OS sandbox (macOS seatbelt, or bubblewrap on Linux) enforced the boundary. */
  sandboxed: boolean;
}

export interface DeliverableItem {
  id: string;
  name: string;
  type: 'document' | 'pdf' | 'code' | 'data' | 'html' | 'image';
  filePath: string;
  fileUrl: string;
  sizeBytes: number;
  createdAt: number;
  description?: string;
}

export interface RunOptions {
  timeoutMs?: number;
  onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void;
  signal?: AbortSignal;
  /** Off by default: sandboxed code cannot reach the network. */
  allowNetwork?: boolean;
}

const MAX_OUTPUT = 400_000;
const SEATBELT = '/usr/bin/sandbox-exec';

/** Shown when this OS has no sandbox Tabhaus can use. Agent-written code is not run unsandboxed. */
export const NO_SANDBOX_MESSAGE =
  process.platform === 'win32'
    ? 'Running scripts is turned off on Windows for now: Tabhaus has no sandbox there yet, and scripts would be able to read all your files.'
    : 'Running scripts is turned off because no sandbox is available. Install bubblewrap (for example "sudo apt install bubblewrap"), then restart Tabhaus.';

type Boundary = 'seatbelt' | 'bwrap' | null;
let boundaryProbe: Promise<Boundary> | null = null;

/** Which OS sandbox works here. Linux needs bwrap and user namespaces, so it is tried once, not assumed. */
function osBoundary(): Promise<Boundary> {
  boundaryProbe ??= (async (): Promise<Boundary> => {
    if (process.platform === 'darwin') return fsSync.existsSync(SEATBELT) ? 'seatbelt' : null;
    if (process.platform !== 'linux') return null;
    const bwrap = ['/usr/bin/bwrap', '/usr/local/bin/bwrap'].find((f) => fsSync.existsSync(f));
    if (!bwrap) return null;
    return new Promise<Boundary>((resolve) => {
      const p = spawn(bwrap, ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-all', '--die-with-parent', 'true'], { stdio: 'ignore' });
      p.on('error', () => resolve(null));
      p.on('close', (code) => resolve(code === 0 ? 'bwrap' : null));
    });
  })();
  return boundaryProbe;
}
const BWRAP = () => ['/usr/bin/bwrap', '/usr/local/bin/bwrap'].find((f) => fsSync.existsSync(f))!;

/** Commands that can destroy data, reach outside the machine, or escalate. Always need approval. */
const RISKY: Array<[RegExp, string]> = [
  [/\brm\b|\brmdir\b|\bunlink\b|\bshred\b|\btrash\b/, 'deletes files'],
  [/\bfind\b[^|;&]*-(delete|exec)\b/, 'changes files in bulk'],
  [/\b(sudo|doas|su)\b/, 'asks for administrator rights'],
  [/\b(dd|mkfs|diskutil|fdisk)\b/, 'changes disks'],
  [/\bgit\s+(push|reset|clean|checkout|rebase)\b/, 'rewrites or publishes a repository'],
  [/\b(curl|wget|ssh|scp|sftp|rsync|nc|ncat|telnet|ftp)\b/, 'uses the network'],
  [/\b(pip3?|npm|npx|yarn|pnpm|brew|gem|cargo)\s+(install|i|add|exec|uninstall|remove)\b|\bnpx\b/, 'installs or removes software'],
  [/\b(kill|killall|pkill|launchctl|osascript|open|defaults|crontab|shutdown|reboot)\b/, 'controls other apps or the system'],
  [/\b(chmod|chown)\b/, 'changes permissions'],
  [/\b(eval|base64\s+(-d|-D|--decode))\b|\|\s*(sh|bash|zsh)\b/, 'runs hidden or generated commands'],
  [/\b(shutil\.rmtree|os\.(remove|unlink|rmdir|removedirs)|fs\.(rm|unlink|rmdir)(Sync)?)\s*\(|\.unlink\(\)/, 'deletes files'],
];

export function describeRisk(code: string, language: 'shell' | 'python' | 'node' = 'shell'): string | null {
  if (language === 'shell') {
    for (const [re, why] of RISKY) if (re.test(code)) return why;
    return null;
  }
  if (RISKY[RISKY.length - 1][0].test(code)) return 'deletes files';
  return /\b(subprocess|os\.system|os\.popen|child_process|pty\.spawn|os\.exec\w*)\b/.test(code)
    ? 'runs other programs'
    : null;
}

function fileType(name: string): DeliverableItem['type'] {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (['.py', '.js', '.mjs', '.cjs', '.ts', '.sh'].includes(ext)) return 'code';
  if (['.csv', '.tsv', '.json', '.xlsx'].includes(ext)) return 'data';
  if (['.html', '.htm'].includes(ext)) return 'html';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) return 'image';
  return 'document';
}

function realpathOfExisting(p: string): string {
  let cur = p;
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fsSync.realpathSync(cur), ...tail);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return p;
      tail.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

export class ToolSandbox {
  private root: string | null = null;
  private folders: JsonStore<string[]>;

  constructor(private readonly customWorkspace?: string) {
    this.folders = new JsonStore<string[]>(
      () =>
        customWorkspace
          ? path.join(customWorkspace, '.approved-folders.json')
          : path.join(app.getPath('userData'), 'approved-folders.json'),
      () => [],
      (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')
    );
  }

  public async init(): Promise<void> {
    const dir = this.customWorkspace ?? path.join(app.getPath('userData'), 'workspace');
    await fs.mkdir(path.join(dir, '.tmp'), { recursive: true });
    await fs.mkdir(path.join(dir, '.preview'), { recursive: true });
    this.root = await fs.realpath(dir);
  }

  public getWorkspaceDir(): string {
    if (!this.root) throw new Error('Workspace is not ready yet.');
    return this.root;
  }

  // --- Folder approvals (only ever changed from the trusted Settings UI) -----

  public async getApprovedFolders(): Promise<string[]> {
    return [...(await this.folders.load())];
  }

  public async approveFolder(dir: string): Promise<string[]> {
    const real = await fs.realpath(dir);
    if (!(await fs.stat(real)).isDirectory()) throw new Error('Not a folder.');
    const home = os.homedir();
    if (real === path.parse(real).root || real === home || home.startsWith(real + path.sep)) {
      throw new Error('That folder is too broad. Choose a specific folder.');
    }
    const hidden = path.relative(home, real).split(path.sep)[0];
    if (/^\.|^Library$|^AppData$/i.test(hidden) && real.startsWith(home + path.sep)) {
      throw new Error('System and settings folders cannot be shared with the agent.');
    }
    const list = await this.folders.load();
    if (!list.includes(real)) list.push(real);
    await this.folders.save();
    return [...list];
  }

  public async revokeFolder(dir: string): Promise<string[]> {
    await this.folders.replace((await this.folders.load()).filter((d) => d !== dir));
    return this.getApprovedFolders();
  }

  // --- Paths ------------------------------------------------------------------

  private inside(p: string, dir: string): boolean {
    return p === dir || p.startsWith(dir + path.sep);
  }

  /** Resolves a path and proves it stays in the workspace or an approved folder, symlinks included. */
  public async resolvePath(name: string): Promise<string> {
    await this.ensure();
    if (!name || name.includes('\0')) throw new Error('Invalid file name.');
    const resolved = realpathOfExisting(path.resolve(this.root!, name));
    const allowed = [this.root!, ...(await this.folders.load())];
    if (!allowed.some((d) => this.inside(resolved, d))) {
      throw new Error(`Access denied: "${name}" is outside the workspace and approved folders.`);
    }
    return resolved;
  }

  public async isInWorkspace(name: string): Promise<boolean> {
    return this.inside(await this.resolvePath(name), this.root!);
  }

  private async ensure(): Promise<void> {
    if (!this.root) await this.init();
  }

  // --- Execution --------------------------------------------------------------

  private seatbeltProfile(folders: string[], allowNetwork: boolean): string {
    const q = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;
    const home = os.homedir();
    const writable = [this.root!, ...folders];
    const execDir = path.resolve(path.dirname(process.execPath), '..');
    const toolchains = ['.pyenv', '.nvm', '.volta', '.asdf', '.local/share/mise', 'miniconda3', 'anaconda3', 'Library/Python']
      .map((d) => path.join(home, d))
      .filter((d) => fsSync.existsSync(d));
    const sub = (list: string[]) => list.map((d) => `(subpath ${q(d)})`).join(' ');
    return [
      '(version 1)',
      '(allow default)',
      '(deny file-write*)',
      `(allow file-write* ${sub(writable)} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
      `(deny file-read-data ${sub(['/Users', '/Volumes', '/private/var/folders', '/private/tmp', '/private/var/root'])})`,
      `(allow file-read-data ${sub([...writable, fsSync.realpathSync(execDir), ...toolchains])})`,
      // Path lookups need to stat and list the parents of the working directory.
      `(allow file-read-metadata)`,
      allowNetwork ? '' : '(deny network*)',
      '(deny appleevent-send)',
      '(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript") (literal "/bin/launchctl") (literal "/usr/bin/security") (literal "/usr/bin/sudo"))',
      '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.pasteboard.1") (global-name "com.apple.coreservices.launchservicesd"))',
      '(deny job-creation)',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * The Linux counterpart of the seatbelt profile: the system is read-only, home folders, removable media,
   * temp folders and per-user sockets are replaced by empty read-only folders, only the workspace and approved folders can be written, and the
   * network is cut off unless allowed. --unshare-all also gives the script its own process tree, so
   * killing bwrap ends everything it started.
   */
  public bwrapArgs(folders: string[], allowNetwork: boolean): string[] {
    const home = os.homedir();
    const exists = (d: string) => fsSync.existsSync(d);
    const execDir = fsSync.realpathSync(path.dirname(process.execPath));
    const toolchains = ['.pyenv', '.nvm', '.volta', '.asdf', '.local/share/mise', '.local/bin', '.local/lib', 'miniconda3', 'anaconda3']
      .map((d) => path.join(home, d))
      .filter(exists);
    const hidden = ['/home', '/root', '/media', '/mnt', '/srv', '/run/user', '/tmp', '/var/tmp', home].filter(exists);
    return [
      '--ro-bind', '/', '/',
      '--dev', '/dev',
      '--proc', '/proc',
      ...hidden.flatMap((d) => ['--tmpfs', d]),
      ...[execDir, ...toolchains].flatMap((d) => ['--ro-bind', d, d]),
      ...[this.root!, ...folders].flatMap((d) => ['--bind', d, d]),
      // Hidden folders become empty and read-only, once the mounts inside them are in place.
      ...hidden.flatMap((d) => ['--remount-ro', d]),
      '--unshare-all',
      ...(allowNetwork ? ['--share-net'] : []),
      '--die-with-parent',
      '--new-session',
      '--chdir', this.root!,
      '--',
    ];
  }

  /** False on Windows, and on Linux without a working bubblewrap: agent-written code is then refused. */
  public async scriptsAvailable(): Promise<boolean> {
    return (await osBoundary()) !== null || process.env.TABHAUS_ALLOW_UNSANDBOXED_SCRIPTS === '1';
  }

  private async run(cmd: string, args: string[], extraEnv: NodeJS.ProcessEnv, opts: RunOptions): Promise<ExecutionResult> {
    await this.ensure();
    const root = this.root!;
    const started = Date.now();
    const boundary = await osBoundary();
    const sandboxed = boundary !== null;
    if (!sandboxed && process.env.TABHAUS_ALLOW_UNSANDBOXED_SCRIPTS !== '1') {
      return { success: false, stdout: '', stderr: NO_SANDBOX_MESSAGE, exitCode: null, durationMs: 0, sandboxed: false };
    }
    const env: NodeJS.ProcessEnv = {
      PATH: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
      HOME: root,
      TMPDIR: path.join(root, '.tmp'),
      WORKSPACE: root,
      LANG: 'en_US.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONUNBUFFERED: '1',
      MPLBACKEND: 'Agg',
      ...extraEnv,
    };
    if (process.platform === 'win32') env.PATH = process.env.PATH;

    const folders = await this.folders.load();
    const net = Boolean(opts.allowNetwork);
    const [file, argv] =
      boundary === 'seatbelt'
        ? [SEATBELT, ['-p', this.seatbeltProfile(folders, net), cmd, ...args]]
        : boundary === 'bwrap'
          ? [BWRAP(), [...this.bwrapArgs(folders, net), cmd, ...args]]
          : [cmd, args];

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;
      let aborted = false;
      const child = spawn(file, argv, { cwd: root, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

      const kill = () => {
        try {
          if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch {
          // Already exited
        }
      };
      const onAbort = () => {
        aborted = true;
        kill();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, opts.timeoutMs ?? 60_000);
      const finish = (exitCode: number | null, extra = '') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        const note = timedOut ? `\nStopped: ran longer than ${Math.round((opts.timeoutMs ?? 60_000) / 1000)}s.` : aborted ? '\nStopped by user.' : '';
        resolve({
          success: exitCode === 0 && !timedOut && !aborted,
          stdout: stdout.trim(),
          stderr: (stderr + extra + note).trim(),
          exitCode,
          durationMs: Date.now() - started,
          timedOut,
          aborted,
          sandboxed,
        });
      };
      if (opts.signal?.aborted) onAbort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout.setEncoding('utf-8');
      child.stderr.setEncoding('utf-8');
      child.stdout.on('data', (t: string) => {
        if (stdout.length < MAX_OUTPUT) stdout += t;
        opts.onOutput?.(t, 'stdout');
      });
      child.stderr.on('data', (t: string) => {
        if (stderr.length < MAX_OUTPUT) stderr += t;
        opts.onOutput?.(t, 'stderr');
      });
      child.on('error', (err) => finish(-1, err.message));
      child.on('close', (code) => finish(code));
    });
  }

  public executeShell(command: string, opts: RunOptions = {}): Promise<ExecutionResult> {
    return process.platform === 'win32'
      ? this.run('cmd.exe', ['/c', command], {}, opts)
      : fsSync.existsSync('/bin/zsh')
        ? this.run('/bin/zsh', ['-f', '-c', command], {}, opts)
        : this.run('/bin/sh', ['-c', command], {}, opts);
  }

  private async withScript(
    ext: string,
    code: string,
    fn: (file: string) => Promise<ExecutionResult>
  ): Promise<ExecutionResult> {
    await this.ensure();
    const file = path.join(this.root!, '.tmp', `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    await fs.writeFile(file, code, 'utf-8');
    try {
      return await fn(file);
    } finally {
      await fs.unlink(file).catch(() => {});
    }
  }

  public executePython(code: string, opts: RunOptions = {}): Promise<ExecutionResult> {
    const py = process.platform === 'win32' ? 'python' : '/usr/bin/env';
    const pre = process.platform === 'win32' ? [] : ['python3'];
    return this.withScript('.py', code, (f) => this.run(py, [...pre, f], {}, opts));
  }

  public executeNode(code: string, opts: RunOptions = {}): Promise<ExecutionResult> {
    // Electron doubles as a Node runtime, so no separate Node install is needed.
    const ext = /^\s*(import\s.+from|import\s*['"{]|export\s)/m.test(code) ? '.mjs' : '.cjs';
    return this.withScript(ext, code, (f) => this.run(process.execPath, [f], { ELECTRON_RUN_AS_NODE: '1' }, opts));
  }

  // --- Files ------------------------------------------------------------------

  public async snapshot(): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const f of await this.walk()) out.set(f.filePath, f.createdAt);
    return out;
  }

  /** Files created or changed since a snapshot: the honest list of what a script produced. */
  public async changedSince(before: Map<string, number>): Promise<DeliverableItem[]> {
    return (await this.walk()).filter((f) => before.get(f.filePath) !== f.createdAt);
  }

  private async describe(fullPath: string, description?: string): Promise<DeliverableItem> {
    const stat = await fs.stat(fullPath);
    return {
      id: `file-${fullPath}`,
      name: this.inside(fullPath, this.root!) ? path.relative(this.root!, fullPath) : path.basename(fullPath),
      type: fileType(fullPath),
      filePath: fullPath,
      fileUrl: pathToFileURL(fullPath).href,
      sizeBytes: stat.size,
      createdAt: stat.mtimeMs,
      description,
    };
  }

  private async walk(dir?: string, depth = 0): Promise<DeliverableItem[]> {
    await this.ensure();
    const base = dir ?? this.root!;
    const items: DeliverableItem[] = [];
    for (const entry of await fs.readdir(base, { withFileTypes: true }).catch(() => [])) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === 'Library') continue;
      const full = path.join(base, entry.name);
      if (entry.isDirectory() && depth < 3) items.push(...(await this.walk(full, depth + 1)));
      else if (entry.isFile()) {
        const item = await this.describe(full).catch(() => null);
        if (item) items.push(item);
      }
    }
    return items;
  }

  public async listDeliverables(): Promise<DeliverableItem[]> {
    return (await this.walk()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
  }

  /** Never overwrites silently: "report.md" becomes "report-2.md" when taken. */
  public async uniqueName(filename: string): Promise<string> {
    const clean = filename.replace(/[^\w .()/-]/g, '').replace(/\s+/g, '-').replace(/^[-./]+/, '') || 'file.txt';
    const ext = path.extname(clean);
    const stem = clean.slice(0, clean.length - ext.length).slice(0, 80);
    for (let i = 1; ; i++) {
      const name = i === 1 ? `${stem}${ext}` : `${stem}-${i}${ext}`;
      if (!fsSync.existsSync(await this.resolvePath(name))) return name;
    }
  }

  public async writeFile(filename: string, content: string | Buffer, description?: string): Promise<DeliverableItem> {
    const full = await this.resolvePath(filename);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content);
    return this.describe(full, description);
  }

  public async readFile(filename: string, maxBytes = 2_000_000): Promise<string> {
    const full = await this.resolvePath(filename);
    if ((await fs.stat(full)).size > maxBytes) throw new Error('File is too large to read.');
    return fs.readFile(full, 'utf-8');
  }

  public async deleteFile(filename: string): Promise<boolean> {
    const full = await this.resolvePath(filename);
    if (full === this.root) return false;
    return fs.unlink(full).then(() => true, () => false);
  }

  /** Copies a file the user attached into the workspace so sandboxed code can read it. */
  public async importFile(source: string): Promise<DeliverableItem> {
    const name = await this.uniqueName(path.basename(source));
    const full = await this.resolvePath(name);
    await fs.copyFile(source, full);
    return this.describe(full, 'Attached file');
  }

  public async writeDocument(filename: string, title: string, markdown: string): Promise<DeliverableItem> {
    const ext = path.extname(filename).toLowerCase();
    if (ext === '.pdf') return this.writeFile(filename, await markdownToPdf(title, markdown), title);
    if (ext === '.html' || ext === '.htm') {
      return this.writeFile(filename, htmlPage(title, markdownToHtml(markdown)), title);
    }
    return this.writeFile(filename, markdown, title);
  }

  public async writeTable(filename: string, rows: Cell[][], description?: string): Promise<DeliverableItem> {
    return path.extname(filename).toLowerCase() === '.xlsx'
      ? this.writeFile(filename, rowsToXlsx(rows), description)
      : this.writeFile(filename, toCsv(rows), description);
  }

  /** Returns a URL the browser can show. Formats Chromium would download get an HTML rendering. */
  public async previewUrl(filename: string): Promise<string> {
    const full = await this.resolvePath(filename);
    const ext = path.extname(full).toLowerCase();
    if (['.pdf', '.html', '.htm', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) {
      return pathToFileURL(full).href;
    }
    const title = path.basename(full);
    let body: string;
    if (ext === '.xlsx') {
      body = `<h1>${escapeHtml(title)}</h1><p>Spreadsheet saved at <code>${escapeHtml(full)}</code>. Use “Show in Finder” to open it in a spreadsheet app.</p>`;
    } else {
      const text = await this.readFile(full);
      if (ext === '.md') body = markdownToHtml(text);
      else if (ext === '.csv') body = `<h1>${escapeHtml(title)}</h1>${tableHtml(parseCsv(text).slice(0, 2000))}`;
      else body = `<h1>${escapeHtml(title)}</h1><pre><code>${escapeHtml(text)}</code></pre>`;
    }
    const out = path.join(this.root!, '.preview', `${title.replace(/[^\w.-]/g, '_')}.html`);
    await fs.writeFile(out, htmlPage(title, body), 'utf-8');
    return pathToFileURL(out).href;
  }
}

export const toolSandbox = new ToolSandbox();
