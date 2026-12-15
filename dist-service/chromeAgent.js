"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.EXTENSION_ID = exports.ChromeAgent = exports.usesCurrentPage = void 0;
exports.installHost = installHost;
exports.installedBrowsers = installedBrowsers;
exports.prepareExtensionFolder = prepareExtensionFolder;
exports.hostInstalled = hostInstalled;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const chromeTab_1 = require("./chromeTab");
const desktop_1 = require("./desktop");
const env_1 = require("./env");
const homework_1 = require("./homework");
const orchestrator_1 = require("./orchestrator");
const taskStore_1 = require("./taskStore");
const preflight_1 = require("./preflight");
const toolSandbox_1 = require("./toolSandbox");
const platform_1 = require("./platform");
/** Games need a visible tab; "this page" means the one the user is looking at. */
const usesCurrentPage = (prompt) => /\b(this|current|the open) (page|tab|site|form|article|video|email|thread|post|product|document|quiz|assignment|application|job)\b|\b(on|from|in) here\b|\bthis\s*[.!?]?$|\bplay\b/i.test(prompt);
exports.usesCurrentPage = usesCurrentPage;
/** Runs the same agent on tabs of the user's own Edge or Chrome, controlled from the extension's side panel. */
class ChromeAgent {
    loadSettings;
    logins;
    api;
    bridge = new chromeTab_1.ChromeBridge();
    orchestrator;
    tab = null;
    ownTab;
    /** What a panel needs to pick up where it was after being closed. */
    state = { status: 'idle', logs: [], approval: null };
    /** "Do next" lives here, not in the panel, so closing the panel does not lose it. */
    queue = [];
    constructor(loadSettings, logins, 
    /** Panel calls that are not about the running task (settings, memory, schedules...). */
    api) {
        this.loadSettings = loadSettings;
        this.logins = logins;
        this.api = api;
        const emit = (name) => (payload) => {
            if (name === 'log')
                this.state.logs = [...this.state.logs.slice(-200), payload];
            if (name === 'status')
                this.state.status = payload;
            if (name === 'approval')
                this.state.approval = payload;
            this.bridge.notify('panel', { name, payload });
        };
        this.orchestrator = new orchestrator_1.ComputerOrchestrator(node_path_1.default.join((0, env_1.userDataDir)(), 'playwright-profile-chrome'), {
            onLog: emit('log'),
            onStatus: (s) => {
                emit('status')(s);
                if ((s === 'completed' || s === 'error') && this.queue.length)
                    setTimeout(() => void this.runNext(), 700);
                if (s === 'idle' || s === 'completed' || s === 'error')
                    setTimeout(() => void this.release(), 3500);
            },
            onFrame: () => { },
            onApprovalRequest: emit('approval'),
            onPlanUpdate: emit('plan'),
            onDeliverableCreated: emit('deliverable'),
            getActiveWebContents: () => this.tab?.asWebContents() ?? null,
            knownUrls: async () => (await this.bridge.call('tabs')).map((t) => t.url),
            onOpenUrl: (url) => void this.tab?.loadURL(url).catch(() => { }),
            getImportedCredentials: () => this.logins.credentials().catch(() => []),
        });
        this.bridge.on('rpc', (m) => {
            this.handle(m.method, m.args ?? []).then((result) => this.bridge.notify('reply', { id: m.rpc, result }), (err) => this.bridge.notify('reply', { id: m.rpc, error: err instanceof Error ? err.message : String(err) }));
        });
        // Pressing Cancel on the browser's own "started debugging" bar is a stop button.
        this.bridge.on('detached', (m) => {
            if (m.tabId === this.tab?.tabId && m.reason === 'canceled_by_user')
                this.orchestrator.stop();
        });
        this.bridge.on('gone', () => this.orchestrator.stop());
    }
    /** Starts listening for the extension's connector. Resolves once listening; rejects if the address is taken. */
    listen(onControl) {
        const socket = (0, platform_1.bridgeAddress)((0, env_1.userDataDir)());
        this.bridge.onControl = onControl;
        const server = this.bridge.listen(socket);
        return new Promise((resolve, reject) => {
            server.once('error', reject);
            server.once('listening', () => {
                server.off('error', reject);
                server.on('error', (err) => console.error('[Chrome bridge]', err));
                resolve(() => {
                    server.close();
                    if (!platform_1.isWindows)
                        node_fs_1.default.rmSync(socket, { force: true });
                });
            });
        });
    }
    isConnected() {
        return this.bridge.connected;
    }
    /** Sends an event to every open panel (for example a scheduled task's result). */
    notifyPanels(name, payload) {
        this.bridge.notify('panel', { name, payload });
    }
    /** Shows a desktop notification through the browser, when it is connected. */
    async browserNotification(title, body) {
        if (!this.bridge.connected)
            return false;
        return Boolean(await this.bridge.call('notify', undefined, { title, body }, 5000).catch(() => false));
    }
    /**
     * Runs a scheduled task in a background tab of the user's own browser, with their sign-ins, without
     * touching the task in the panel. The tab closes afterwards. Null when the browser is not connected.
     */
    async runInBackgroundTab(run, startUrl) {
        if (!this.bridge.connected)
            return null;
        const usable = startUrl && /^https?:/.test(startUrl);
        const id = (await this.bridge.call('open', undefined, { url: usable ? startUrl : 'about:blank' }));
        const tab = new chromeTab_1.ChromeTab(this.bridge, id);
        try {
            for (let i = 0; i < 25 && usable; i++) {
                await new Promise((r) => setTimeout(r, 300));
                const t = (await this.bridge.call('tabs')).find((x) => x.id === id);
                if (!t || t.status === 'complete')
                    break;
            }
            await tab.attach();
            return await run(tab);
        }
        finally {
            await tab.detach().catch(() => { });
            await tab.close().catch(() => { });
            tab.dispose();
        }
    }
    emitQueue() {
        this.bridge.notify('panel', { name: 'queue', payload: this.queue.map((q) => q.text) });
    }
    async runNext() {
        if (this.orchestrator.isBusy())
            return;
        const next = this.queue.shift();
        if (!next)
            return;
        this.emitQueue();
        this.bridge.notify('panel', { name: 'run', payload: next.text });
        await this.start(next.text, undefined, next.turbo).catch((err) => console.error('[Chrome agent] queued task', err));
    }
    async release() {
        if (this.orchestrator.isBusy() || !this.tab)
            return;
        const tab = this.tab;
        this.tab = null;
        await tab.detach().catch(() => { });
        tab.dispose();
    }
    async start(prompt, file, turbo, history, resume = false) {
        this.orchestrator.stop();
        this.state.logs = [];
        const old = this.tab;
        const tabs = (await this.bridge.call('tabs'));
        const here = tabs.find((t) => t.active && t.focused) ?? tabs.find((t) => t.active);
        const usable = here && /^https?:|^about:blank$/.test(here.url);
        // Work happens in a background tab of the agent's own, unless the request is about the page in front.
        const inPlace = usable && ((0, exports.usesCurrentPage)(prompt) || ((0, homework_1.onHomeworkPage)(here.url) && (0, homework_1.isHomeworkIntent)(prompt)));
        const mine = !inPlace && tabs.find((t) => t.id === this.ownTab && !t.active);
        const id = inPlace ? here.id : mine ? mine.id : (await this.bridge.call('open', undefined, { url: usable ? here.url : 'about:blank' }));
        if (!inPlace)
            this.ownTab = id;
        if (mine && usable && mine.url !== here.url)
            await this.bridge.call('navigate', id, { url: here.url });
        if (old && old.tabId !== id) {
            await old.detach().catch(() => { });
            old.dispose();
        }
        for (let i = 0; i < 25 && !inPlace && usable; i++) {
            await new Promise((r) => setTimeout(r, 300));
            const t = (await this.bridge.call('tabs')).find((x) => x.id === id);
            if (!t || t.status === 'complete')
                break;
        }
        this.tab = old?.tabId === id ? old : new chromeTab_1.ChromeTab(this.bridge, id);
        await this.tab.attach();
        void this.orchestrator.executeGoal(prompt, usable ? here.url : 'agent://home', await this.loadSettings(), {
            attachedFilePath: file,
            turboMode: turbo === true,
            chatHistory: history,
            resume,
        });
    }
    /** The panel may call exactly these. */
    async handle(method, args) {
        switch (method) {
            case 'startAgentTask':
                if (typeof args[0] !== 'string' || !args[0].trim())
                    return null;
                return this.start(args[0], args[2], args[3], args[4]);
            case 'queueAgentTask':
                if (typeof args[0] !== 'string' || !args[0].trim())
                    return null;
                this.queue.push({ text: args[0].trim().slice(0, 4000), turbo: args[1] === true });
                this.emitQueue();
                if (!this.orchestrator.isBusy())
                    void this.runNext();
                return this.queue.length;
            case 'unqueueAgentTask':
                if (typeof args[0] === 'number')
                    this.queue.splice(args[0], 1);
                this.emitQueue();
                return this.queue.length;
            case 'getAgentState':
                return { ...this.state, queue: this.queue.map((q) => q.text), plan: this.orchestrator.getCurrentPlan(), unfinished: this.orchestrator.isBusy() ? null : await (0, taskStore_1.unfinishedTask)() };
            case 'resumeAgentTask':
                return this.start('continue', undefined, false, args[0], true);
            case 'dismissUnfinished':
                return typeof args[0] === 'string' ? (0, taskStore_1.dismissTask)(args[0]) : null;
            case 'stopAgentTask':
                this.queue = [];
                this.emitQueue();
                return this.orchestrator.stop();
            case 'steerAgentTask':
                return this.orchestrator.steer(args[0], args[1]);
            case 'stopSubTask':
                return this.orchestrator.stopTask(args[0]);
            case 'approveAgentAction':
                return this.orchestrator.resolveApproval(args[0], args[1]);
            case 'focusAgentWindow':
                return this.tab ? this.bridge.call('show', this.tab.tabId) : false;
            case 'readResume':
                return (0, preflight_1.readResume)(args[0], await this.loadSettings());
            case 'openDeliverable':
                return (0, desktop_1.openPath)(await toolSandbox_1.toolSandbox.resolvePath(args[0]));
            case 'revealDeliverable':
                return (0, desktop_1.showItemInFolder)(await toolSandbox_1.toolSandbox.resolvePath(args[0]));
            default:
                return this.api(method, args);
        }
    }
}
exports.ChromeAgent = ChromeAgent;
const HOST = 'com.agentbrowser.host';
exports.EXTENSION_ID = 'nfjkkadfgcjepfhlipolnhbohjjlmanc';
/**
 * The launcher the browser runs: a shell script on macOS and Linux, a .cmd file on Windows. It runs the
 * connector (host.cjs, copied beside it) with the same Node that runs this service: the one bundled with
 * an installed copy, or the Node that ran `npm start` in a checkout.
 */
function writeLauncher(root) {
    const socket = (0, platform_1.bridgeAddress)((0, env_1.userDataDir)());
    const relay = node_path_1.default.join(root, 'host.cjs');
    node_fs_1.default.copyFileSync(node_path_1.default.join((0, env_1.appRoot)(), 'chrome', 'host', 'host.cjs'), relay);
    // How the connector starts the service when it is not running.
    node_fs_1.default.writeFileSync(node_path_1.default.join(root, 'launch.json'), JSON.stringify([process.execPath, node_path_1.default.join((0, env_1.appRoot)(), 'dist-service', 'main.js'), '--background']));
    const node = process.execPath;
    // Test copies never start the real service.
    const noLaunch = Boolean(process.env.AGENT_BROWSER_TEST);
    if (platform_1.isWindows) {
        const script = node_path_1.default.join(root, 'host.cmd');
        // cmd expands %; double it so a path like C:\50%\ survives.
        const v = (x) => x.replace(/%/g, '%%');
        node_fs_1.default.writeFileSync(script, ['@echo off', `set "AGENT_BROWSER_SOCKET=${v(socket)}"`, noLaunch ? 'set "AGENT_BROWSER_NO_LAUNCH=1"' : '', `"${v(node)}" "${v(relay)}" %*`, '']
            .filter((l, i, all) => l || i === all.length - 1)
            .join('\r\n'));
        return script;
    }
    const script = node_path_1.default.join(root, 'host.sh');
    const q = (x) => `'${x.replace(/'/g, `'\\''`)}'`;
    const env = `AGENT_BROWSER_SOCKET=${q(socket)}${noLaunch ? ' AGENT_BROWSER_NO_LAUNCH=1' : ''}`;
    node_fs_1.default.writeFileSync(script, `#!/bin/sh\n${env} exec ${q(node)} ${q(relay)}\n`, { mode: 0o700 });
    return script;
}
const manifestFor = (script) => JSON.stringify({ name: HOST, description: 'Tabhaus', path: script, type: 'stdio', allowed_origins: [`chrome-extension://${exports.EXTENSION_ID}/`] }, null, 2);
/**
 * Registers the local connector for this extension only. Returns the manifest path.
 * `target` is a browser, or a browser data folder (tests and unusual installs). macOS and Linux browsers
 * read NativeMessagingHosts in their data folder; Windows browsers read a registry key that names the manifest.
 */
function installHost(target) {
    const root = node_path_1.default.join((0, env_1.userDataDir)(), 'native-host');
    node_fs_1.default.mkdirSync(root, { recursive: true });
    const script = writeLauncher(root);
    if (platform_1.isWindows && typeof target === 'string') {
        const file = node_path_1.default.join(root, `${HOST}.json`);
        node_fs_1.default.writeFileSync(file, manifestFor(script));
        (0, platform_1.writeRegistryDefault)((0, platform_1.registryKey)(target, HOST), file);
        return file;
    }
    const dir = node_path_1.default.join(typeof target === 'string' ? (0, platform_1.browserDataDir)(target) : target.dir, 'NativeMessagingHosts');
    node_fs_1.default.mkdirSync(dir, { recursive: true });
    const file = node_path_1.default.join(dir, `${HOST}.json`);
    node_fs_1.default.writeFileSync(file, manifestFor(script));
    return file;
}
/** Browsers installed for this user (their data folder exists). */
function installedBrowsers() {
    return ['edge', 'chrome', 'chromium'].filter((b) => node_fs_1.default.existsSync((0, platform_1.browserDataDir)(b)));
}
/**
 * The folder to pick in "Load unpacked". An installed copy puts the extension in its data folder, so it
 * stays put when the app is updated or moved; a checkout uses chrome/extension directly.
 */
function prepareExtensionFolder() {
    const src = node_path_1.default.join((0, env_1.appRoot)(), 'chrome', 'extension');
    if (!(0, env_1.isInstalled)())
        return src;
    const dest = node_path_1.default.join((0, env_1.userDataDir)(), 'browser-extension');
    node_fs_1.default.cpSync(src, dest, { recursive: true, force: true });
    return dest;
}
/** True when this browser was connected before, so the connector is refreshed on every start. */
function hostInstalled(browser) {
    if (platform_1.isWindows)
        return (0, platform_1.readRegistryDefault)((0, platform_1.registryKey)(browser, HOST)) !== null;
    return node_fs_1.default.existsSync(node_path_1.default.join((0, platform_1.browserDataDir)(browser), 'NativeMessagingHosts', `${HOST}.json`));
}
