"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.toolSandbox = exports.ToolSandbox = exports.NO_SANDBOX_MESSAGE = void 0;
exports.describeRisk = describeRisk;
const promises_1 = __importDefault(require("node:fs/promises"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const node_url_1 = require("node:url");
const node_child_process_1 = require("node:child_process");
const env_1 = require("./env");
const jsonStore_1 = require("./jsonStore");
const documents_1 = require("./documents");
const MAX_OUTPUT = 400_000;
const SEATBELT = '/usr/bin/sandbox-exec';
/** Shown when this OS has no sandbox Tabhaus can use. Agent-written code is not run unsandboxed. */
exports.NO_SANDBOX_MESSAGE = process.platform === 'win32'
    ? 'Running scripts is turned off on Windows for now: Tabhaus has no sandbox there yet, and scripts would be able to read all your files.'
    : 'Running scripts is turned off because no sandbox is available. Install bubblewrap (for example "sudo apt install bubblewrap"), then restart Tabhaus.';
let boundaryProbe = null;
/** Which OS sandbox works here. Linux needs bwrap and user namespaces, so it is tried once, not assumed. */
function osBoundary() {
    boundaryProbe ??= (async () => {
        if (process.platform === 'darwin')
            return node_fs_1.default.existsSync(SEATBELT) ? 'seatbelt' : null;
        if (process.platform !== 'linux')
            return null;
        const bwrap = ['/usr/bin/bwrap', '/usr/local/bin/bwrap'].find((f) => node_fs_1.default.existsSync(f));
        if (!bwrap)
            return null;
        return new Promise((resolve) => {
            const p = (0, node_child_process_1.spawn)(bwrap, ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-all', '--die-with-parent', 'true'], { stdio: 'ignore' });
            p.on('error', () => resolve(null));
            p.on('close', (code) => resolve(code === 0 ? 'bwrap' : null));
        });
    })();
    return boundaryProbe;
}
const BWRAP = () => ['/usr/bin/bwrap', '/usr/local/bin/bwrap'].find((f) => node_fs_1.default.existsSync(f));
/** Commands that can destroy data, reach outside the machine, or escalate. Always need approval. */
const RISKY = [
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
function describeRisk(code, language = 'shell') {
    if (language === 'shell') {
        for (const [re, why] of RISKY)
            if (re.test(code))
                return why;
        return null;
    }
    if (RISKY[RISKY.length - 1][0].test(code))
        return 'deletes files';
    return /\b(subprocess|os\.system|os\.popen|child_process|pty\.spawn|os\.exec\w*)\b/.test(code)
        ? 'runs other programs'
        : null;
}
function fileType(name) {
    const ext = node_path_1.default.extname(name).toLowerCase();
    if (ext === '.pdf')
        return 'pdf';
    if (['.py', '.js', '.mjs', '.cjs', '.ts', '.sh'].includes(ext))
        return 'code';
    if (['.csv', '.tsv', '.json', '.xlsx'].includes(ext))
        return 'data';
    if (['.html', '.htm'].includes(ext))
        return 'html';
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext))
        return 'image';
    return 'document';
}
function realpathOfExisting(p) {
    let cur = p;
    const tail = [];
    for (;;) {
        try {
            return node_path_1.default.join(node_fs_1.default.realpathSync(cur), ...tail);
        }
        catch {
            const parent = node_path_1.default.dirname(cur);
            if (parent === cur)
                return p;
            tail.unshift(node_path_1.default.basename(cur));
            cur = parent;
        }
    }
}
class ToolSandbox {
    customWorkspace;
    root = null;
    folders;
    constructor(customWorkspace) {
        this.customWorkspace = customWorkspace;
        this.folders = new jsonStore_1.JsonStore(() => customWorkspace
            ? node_path_1.default.join(customWorkspace, '.approved-folders.json')
            : node_path_1.default.join((0, env_1.userDataDir)(), 'approved-folders.json'), () => [], (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'));
    }
    async init() {
        const dir = this.customWorkspace ?? node_path_1.default.join((0, env_1.userDataDir)(), 'workspace');
        await promises_1.default.mkdir(node_path_1.default.join(dir, '.tmp'), { recursive: true });
        await promises_1.default.mkdir(node_path_1.default.join(dir, '.preview'), { recursive: true });
        this.root = await promises_1.default.realpath(dir);
    }
    getWorkspaceDir() {
        if (!this.root)
            throw new Error('Workspace is not ready yet.');
        return this.root;
    }
    // --- Folder approvals (only ever changed from the trusted Settings UI) -----
    async getApprovedFolders() {
        return [...(await this.folders.load())];
    }
    async approveFolder(dir) {
        const real = await promises_1.default.realpath(dir);
        if (!(await promises_1.default.stat(real)).isDirectory())
            throw new Error('Not a folder.');
        const home = node_os_1.default.homedir();
        if (real === node_path_1.default.parse(real).root || real === home || home.startsWith(real + node_path_1.default.sep)) {
            throw new Error('That folder is too broad. Choose a specific folder.');
        }
        const hidden = node_path_1.default.relative(home, real).split(node_path_1.default.sep)[0];
        if (/^\.|^Library$|^AppData$/i.test(hidden) && real.startsWith(home + node_path_1.default.sep)) {
            throw new Error('System and settings folders cannot be shared with the agent.');
        }
        const list = await this.folders.load();
        if (!list.includes(real))
            list.push(real);
        await this.folders.save();
        return [...list];
    }
    async revokeFolder(dir) {
        await this.folders.replace((await this.folders.load()).filter((d) => d !== dir));
        return this.getApprovedFolders();
    }
    // --- Paths ------------------------------------------------------------------
    inside(p, dir) {
        return p === dir || p.startsWith(dir + node_path_1.default.sep);
    }
    /** Resolves a path and proves it stays in the workspace or an approved folder, symlinks included. */
    async resolvePath(name) {
        await this.ensure();
        if (!name || name.includes('\0'))
            throw new Error('Invalid file name.');
        const resolved = realpathOfExisting(node_path_1.default.resolve(this.root, name));
        const allowed = [this.root, ...(await this.folders.load())];
        if (!allowed.some((d) => this.inside(resolved, d))) {
            throw new Error(`Access denied: "${name}" is outside the workspace and approved folders.`);
        }
        return resolved;
    }
    async isInWorkspace(name) {
        return this.inside(await this.resolvePath(name), this.root);
    }
    async ensure() {
        if (!this.root)
            await this.init();
    }
    // --- Execution --------------------------------------------------------------
    seatbeltProfile(folders, allowNetwork) {
        const q = (s) => `"${s.replace(/["\\]/g, '\\$&')}"`;
        const home = node_os_1.default.homedir();
        const writable = [this.root, ...folders];
        const execDir = node_path_1.default.resolve(node_path_1.default.dirname(process.execPath), '..');
        const toolchains = ['.pyenv', '.nvm', '.volta', '.asdf', '.local/share/mise', 'miniconda3', 'anaconda3', 'Library/Python']
            .map((d) => node_path_1.default.join(home, d))
            .filter((d) => node_fs_1.default.existsSync(d));
        const sub = (list) => list.map((d) => `(subpath ${q(d)})`).join(' ');
        return [
            '(version 1)',
            '(allow default)',
            '(deny file-write*)',
            `(allow file-write* ${sub(writable)} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
            `(deny file-read-data ${sub(['/Users', '/Volumes', '/private/var/folders', '/private/tmp', '/private/var/root'])})`,
            `(allow file-read-data ${sub([...writable, node_fs_1.default.realpathSync(execDir), ...toolchains])})`,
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
    bwrapArgs(folders, allowNetwork) {
        const home = node_os_1.default.homedir();
        const exists = (d) => node_fs_1.default.existsSync(d);
        const execDir = node_fs_1.default.realpathSync(node_path_1.default.dirname(process.execPath));
        const toolchains = ['.pyenv', '.nvm', '.volta', '.asdf', '.local/share/mise', '.local/bin', '.local/lib', 'miniconda3', 'anaconda3']
            .map((d) => node_path_1.default.join(home, d))
            .filter(exists);
        const hidden = ['/home', '/root', '/media', '/mnt', '/srv', '/run/user', '/tmp', '/var/tmp', home].filter(exists);
        return [
            '--ro-bind', '/', '/',
            '--dev', '/dev',
            '--proc', '/proc',
            ...hidden.flatMap((d) => ['--tmpfs', d]),
            ...[execDir, ...toolchains].flatMap((d) => ['--ro-bind', d, d]),
            ...[this.root, ...folders].flatMap((d) => ['--bind', d, d]),
            // Hidden folders become empty and read-only, once the mounts inside them are in place.
            ...hidden.flatMap((d) => ['--remount-ro', d]),
            '--unshare-all',
            ...(allowNetwork ? ['--share-net'] : []),
            '--die-with-parent',
            '--new-session',
            '--chdir', this.root,
            '--',
        ];
    }
    /** False on Windows, and on Linux without a working bubblewrap: agent-written code is then refused. */
    async scriptsAvailable() {
        return (await osBoundary()) !== null || process.env.TABHAUS_ALLOW_UNSANDBOXED_SCRIPTS === '1';
    }
    async run(cmd, args, extraEnv, opts) {
        await this.ensure();
        const root = this.root;
        const started = Date.now();
        const boundary = await osBoundary();
        const sandboxed = boundary !== null;
        if (!sandboxed && process.env.TABHAUS_ALLOW_UNSANDBOXED_SCRIPTS !== '1') {
            return { success: false, stdout: '', stderr: exports.NO_SANDBOX_MESSAGE, exitCode: null, durationMs: 0, sandboxed: false };
        }
        const env = {
            PATH: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
            HOME: root,
            TMPDIR: node_path_1.default.join(root, '.tmp'),
            WORKSPACE: root,
            LANG: 'en_US.UTF-8',
            PYTHONDONTWRITEBYTECODE: '1',
            PYTHONUNBUFFERED: '1',
            MPLBACKEND: 'Agg',
            ...extraEnv,
        };
        if (process.platform === 'win32')
            env.PATH = process.env.PATH;
        const folders = await this.folders.load();
        const net = Boolean(opts.allowNetwork);
        const [file, argv] = boundary === 'seatbelt'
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
            const child = (0, node_child_process_1.spawn)(file, argv, { cwd: root, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
            const kill = () => {
                try {
                    if (child.pid && process.platform !== 'win32')
                        process.kill(-child.pid, 'SIGKILL');
                    else
                        child.kill('SIGKILL');
                }
                catch {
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
            const finish = (exitCode, extra = '') => {
                if (settled)
                    return;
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
            if (opts.signal?.aborted)
                onAbort();
            opts.signal?.addEventListener('abort', onAbort, { once: true });
            child.stdout.setEncoding('utf-8');
            child.stderr.setEncoding('utf-8');
            child.stdout.on('data', (t) => {
                if (stdout.length < MAX_OUTPUT)
                    stdout += t;
                opts.onOutput?.(t, 'stdout');
            });
            child.stderr.on('data', (t) => {
                if (stderr.length < MAX_OUTPUT)
                    stderr += t;
                opts.onOutput?.(t, 'stderr');
            });
            child.on('error', (err) => finish(-1, err.message));
            child.on('close', (code) => finish(code));
        });
    }
    executeShell(command, opts = {}) {
        return process.platform === 'win32'
            ? this.run('cmd.exe', ['/c', command], {}, opts)
            : node_fs_1.default.existsSync('/bin/zsh')
                ? this.run('/bin/zsh', ['-f', '-c', command], {}, opts)
                : this.run('/bin/sh', ['-c', command], {}, opts);
    }
    async withScript(ext, code, fn) {
        await this.ensure();
        const file = node_path_1.default.join(this.root, '.tmp', `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
        await promises_1.default.writeFile(file, code, 'utf-8');
        try {
            return await fn(file);
        }
        finally {
            await promises_1.default.unlink(file).catch(() => { });
        }
    }
    executePython(code, opts = {}) {
        const py = process.platform === 'win32' ? 'python' : '/usr/bin/env';
        const pre = process.platform === 'win32' ? [] : ['python3'];
        return this.withScript('.py', code, (f) => this.run(py, [...pre, f], {}, opts));
    }
    executeNode(code, opts = {}) {
        // The Node that runs Tabhaus runs these too, so no separate Node install is needed.
        const ext = /^\s*(import\s.+from|import\s*['"{]|export\s)/m.test(code) ? '.mjs' : '.cjs';
        return this.withScript(ext, code, (f) => this.run(process.execPath, [f], {}, opts));
    }
    // --- Files ------------------------------------------------------------------
    async snapshot() {
        const out = new Map();
        for (const f of await this.walk())
            out.set(f.filePath, f.createdAt);
        return out;
    }
    /** Files created or changed since a snapshot: the honest list of what a script produced. */
    async changedSince(before) {
        return (await this.walk()).filter((f) => before.get(f.filePath) !== f.createdAt);
    }
    async describe(fullPath, description) {
        const stat = await promises_1.default.stat(fullPath);
        return {
            id: `file-${fullPath}`,
            name: this.inside(fullPath, this.root) ? node_path_1.default.relative(this.root, fullPath) : node_path_1.default.basename(fullPath),
            type: fileType(fullPath),
            filePath: fullPath,
            fileUrl: (0, node_url_1.pathToFileURL)(fullPath).href,
            sizeBytes: stat.size,
            createdAt: stat.mtimeMs,
            description,
        };
    }
    async walk(dir, depth = 0) {
        await this.ensure();
        const base = dir ?? this.root;
        const items = [];
        for (const entry of await promises_1.default.readdir(base, { withFileTypes: true }).catch(() => [])) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === 'Library')
                continue;
            const full = node_path_1.default.join(base, entry.name);
            if (entry.isDirectory() && depth < 3)
                items.push(...(await this.walk(full, depth + 1)));
            else if (entry.isFile()) {
                const item = await this.describe(full).catch(() => null);
                if (item)
                    items.push(item);
            }
        }
        return items;
    }
    async listDeliverables() {
        return (await this.walk()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
    }
    /** Never overwrites silently: "report.md" becomes "report-2.md" when taken. */
    async uniqueName(filename) {
        const clean = filename.replace(/[^\w .()/-]/g, '').replace(/\s+/g, '-').replace(/^[-./]+/, '') || 'file.txt';
        const ext = node_path_1.default.extname(clean);
        const stem = clean.slice(0, clean.length - ext.length).slice(0, 80);
        for (let i = 1;; i++) {
            const name = i === 1 ? `${stem}${ext}` : `${stem}-${i}${ext}`;
            if (!node_fs_1.default.existsSync(await this.resolvePath(name)))
                return name;
        }
    }
    async writeFile(filename, content, description) {
        const full = await this.resolvePath(filename);
        await promises_1.default.mkdir(node_path_1.default.dirname(full), { recursive: true });
        await promises_1.default.writeFile(full, content);
        return this.describe(full, description);
    }
    async readFile(filename, maxBytes = 2_000_000) {
        const full = await this.resolvePath(filename);
        if ((await promises_1.default.stat(full)).size > maxBytes)
            throw new Error('File is too large to read.');
        return promises_1.default.readFile(full, 'utf-8');
    }
    async deleteFile(filename) {
        const full = await this.resolvePath(filename);
        if (full === this.root)
            return false;
        return promises_1.default.unlink(full).then(() => true, () => false);
    }
    /** Copies a file the user attached into the workspace so sandboxed code can read it. */
    async importFile(source) {
        const name = await this.uniqueName(node_path_1.default.basename(source));
        const full = await this.resolvePath(name);
        await promises_1.default.copyFile(source, full);
        return this.describe(full, 'Attached file');
    }
    async writeDocument(filename, title, markdown) {
        const ext = node_path_1.default.extname(filename).toLowerCase();
        if (ext === '.pdf')
            return this.writeFile(filename, await (0, documents_1.markdownToPdf)(title, markdown), title);
        if (ext === '.html' || ext === '.htm') {
            return this.writeFile(filename, (0, documents_1.htmlPage)(title, (0, documents_1.markdownToHtml)(markdown)), title);
        }
        return this.writeFile(filename, markdown, title);
    }
    async writeTable(filename, rows, description) {
        return node_path_1.default.extname(filename).toLowerCase() === '.xlsx'
            ? this.writeFile(filename, (0, documents_1.rowsToXlsx)(rows), description)
            : this.writeFile(filename, (0, documents_1.toCsv)(rows), description);
    }
    /** Returns a URL the browser can show. Formats Chromium would download get an HTML rendering. */
    async previewUrl(filename) {
        const full = await this.resolvePath(filename);
        const ext = node_path_1.default.extname(full).toLowerCase();
        if (['.pdf', '.html', '.htm', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) {
            return (0, node_url_1.pathToFileURL)(full).href;
        }
        const title = node_path_1.default.basename(full);
        let body;
        if (ext === '.xlsx') {
            body = `<h1>${(0, documents_1.escapeHtml)(title)}</h1><p>Spreadsheet saved at <code>${(0, documents_1.escapeHtml)(full)}</code>. Use “Show in Finder” to open it in a spreadsheet app.</p>`;
        }
        else {
            const text = await this.readFile(full);
            if (ext === '.md')
                body = (0, documents_1.markdownToHtml)(text);
            else if (ext === '.csv')
                body = `<h1>${(0, documents_1.escapeHtml)(title)}</h1>${(0, documents_1.tableHtml)((0, documents_1.parseCsv)(text).slice(0, 2000))}`;
            else
                body = `<h1>${(0, documents_1.escapeHtml)(title)}</h1><pre><code>${(0, documents_1.escapeHtml)(text)}</code></pre>`;
        }
        const out = node_path_1.default.join(this.root, '.preview', `${title.replace(/[^\w.-]/g, '_')}.html`);
        await promises_1.default.writeFile(out, (0, documents_1.htmlPage)(title, body), 'utf-8');
        return (0, node_url_1.pathToFileURL)(out).href;
    }
}
exports.ToolSandbox = ToolSandbox;
exports.toolSandbox = new ToolSandbox();
