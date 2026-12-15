"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("./env");
const node_fs_1 = __importDefault(require("node:fs"));
const promises_1 = __importDefault(require("node:fs/promises"));
const node_net_1 = __importDefault(require("node:net"));
const node_path_1 = __importDefault(require("node:path"));
const autostart_1 = require("./autostart");
const chromeAgent_1 = require("./chromeAgent");
const desktop_1 = require("./desktop");
const env_1 = require("./env");
const headlessBrowser_1 = require("./headlessBrowser");
const localModel_1 = require("./localModel");
const mcpClient_1 = require("./mcpClient");
const memoryManager_1 = require("./memoryManager");
const modelAdvisor_1 = require("./modelAdvisor");
const modelDiscovery_1 = require("./modelDiscovery");
const modelRouter_1 = require("./modelRouter");
const ollama_1 = require("./ollama");
const orchestrator_1 = require("./orchestrator");
const passwordManager_1 = require("./passwordManager");
const platform_1 = require("./platform");
const profileManager_1 = require("./profileManager");
const scheduler_1 = require("./scheduler");
const setupServer_1 = require("./setupServer");
const siteStore_1 = require("./siteStore");
const toolSandbox_1 = require("./toolSandbox");
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The Tabhaus service: a plain Node process with no window. The browser extension's side panel talks to
 * it through the native messaging connector. It runs the agent, keeps settings, memory and saved
 * passwords, runs scheduled tasks, and serves the setup page.
 *
 *   node dist-service/main.js                 start (or reuse) the service and open the setup page
 *   node dist-service/main.js --background    start the service quietly (the extension and log-in start use this)
 *   node dist-service/main.js --connect-edge  register the connector for Edge (also -chrome, -chromium), then exit
 */
const argv = process.argv.slice(2);
const background = argv.includes('--background') || argv.includes('--headless');
const connectOnly = ['edge', 'chrome', 'chromium'].filter((b) => argv.includes(`--connect-${b}`));
// ---------------------------------------------------------------------------
// Logging: a started-in-the-background service has no terminal, so it writes to a file
// ---------------------------------------------------------------------------
if (!process.stdout.isTTY && !process.env.AGENT_BROWSER_TEST && !connectOnly.length) {
    try {
        node_fs_1.default.mkdirSync((0, env_1.userDataDir)(), { recursive: true });
        const file = node_path_1.default.join((0, env_1.userDataDir)(), 'service.log');
        if (node_fs_1.default.existsSync(file) && node_fs_1.default.statSync(file).size > 5_000_000)
            node_fs_1.default.renameSync(file, `${file}.old`);
        const out = node_fs_1.default.createWriteStream(file, { flags: 'a' });
        const write = (level) => (...args) => out.write(`${new Date().toISOString()} ${level} ${args.map((a) => (a instanceof Error ? a.stack ?? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
        console.log = write('info');
        console.info = write('info');
        console.warn = write('warn');
        console.error = write('error');
    }
    catch {
        // no log file; carry on
    }
}
process.on('uncaughtException', (err) => console.error('[uncaught]', err));
process.on('unhandledRejection', (err) => console.error('[unhandled]', err));
// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
// Any OpenAI-compatible server works (Ollama, llama-server, LM Studio, vLLM...). Change it in the panel or with these variables.
const DEFAULT_SETTINGS = {
    baseUrl: process.env.TABHAUS_BASE_URL || 'http://localhost:11434/v1',
    apiKey: process.env.TABHAUS_API_KEY || '',
    model: process.env.TABHAUS_MODEL || 'gemma4:26b-a4b-it-qat',
};
const settingsPath = () => node_path_1.default.join((0, env_1.userDataDir)(), 'agent-browser-settings.json');
let autoPick = null;
/**
 * Settings for someone who never chose a model: the best model already on this computer. Ollama's own
 * models first (it starts on demand), then any running local server, then a GGUF file for the built-in engine.
 */
async function autoSettings() {
    if (process.env.TABHAUS_BASE_URL || process.env.TABHAUS_MODEL || process.env.AGENT_BROWSER_TEST)
        return DEFAULT_SETTINGS;
    if (autoPick && Date.now() - autoPick.at < 60_000)
        return autoPick.settings;
    const settings = await (async () => {
        const [servers, found] = await Promise.all([(0, modelRouter_1.detectLocalServers)(), (0, modelDiscovery_1.discoverModels)((0, env_1.userDataDir)())]);
        const budget = (0, modelDiscovery_1.memoryBudgetB)();
        const ollamaUrl = DEFAULT_SETTINGS.baseUrl;
        const ollama = [...new Set([...(servers.find((s) => s.baseUrl === ollamaUrl)?.models ?? []), ...found.ollama])];
        if (ollama.includes(DEFAULT_SETTINGS.model))
            return DEFAULT_SETTINGS;
        const fromOllama = (0, modelDiscovery_1.pickBestModel)(ollama, budget);
        if (fromOllama)
            return { ...DEFAULT_SETTINGS, model: fromOllama };
        for (const s of servers.filter((x) => x.baseUrl !== ollamaUrl)) {
            const m = (0, modelDiscovery_1.pickBestModel)(s.models, budget);
            if (m)
                return { ...DEFAULT_SETTINGS, baseUrl: s.baseUrl, model: m };
        }
        const name = (0, modelDiscovery_1.pickBestModel)(found.ggufs.map((g) => g.name), budget);
        const gguf = found.ggufs.find((g) => g.name === name);
        if (gguf)
            return { ...DEFAULT_SETTINGS, baseUrl: modelRouter_1.EMBEDDED, model: gguf.file };
        return DEFAULT_SETTINGS;
    })().catch(() => DEFAULT_SETTINGS);
    autoPick = { at: Date.now(), settings };
    return settings;
}
async function loadSettings() {
    try {
        const parsed = JSON.parse(await promises_1.default.readFile(settingsPath(), 'utf-8'));
        return {
            baseUrl: parsed.baseUrl || DEFAULT_SETTINGS.baseUrl,
            apiKey: parsed.apiKey ?? parsed.geminiApiKey ?? 'not-needed',
            model: parsed.model || DEFAULT_SETTINGS.model,
            roles: parsed.roles && typeof parsed.roles === 'object' ? parsed.roles : undefined,
            autoDetect: parsed.autoDetect !== false,
        };
    }
    catch {
        return autoSettings();
    }
}
/** Only the fields the agent uses are kept; anything else a panel sends is dropped. */
async function saveSettings(input) {
    if (!input || typeof input.baseUrl !== 'string' || typeof input.model !== 'string')
        throw new Error('Settings need a base URL and a model.');
    const old = await promises_1.default.readFile(settingsPath(), 'utf-8').then((t) => JSON.parse(t), () => ({}));
    const next = {
        ...old,
        baseUrl: input.baseUrl.trim(),
        model: input.model.trim(),
        apiKey: typeof input.apiKey === 'string' ? input.apiKey : old.apiKey ?? '',
        roles: input.roles && typeof input.roles === 'object' ? input.roles : undefined,
        autoDetect: input.autoDetect !== false,
    };
    await promises_1.default.mkdir(node_path_1.default.dirname(settingsPath()), { recursive: true });
    await promises_1.default.writeFile(settingsPath(), JSON.stringify(next, null, 2), 'utf-8');
    autoPick = null;
    void (0, ollama_1.ensureOllama)(next.baseUrl);
    return loadSettings();
}
// ---------------------------------------------------------------------------
// The agent, scheduled runs, and what the panel may ask
// ---------------------------------------------------------------------------
const passwords = new passwordManager_1.PasswordManager();
let chromeAgent;
const feedPath = () => node_path_1.default.join((0, env_1.userDataDir)(), 'scheduled-results.json');
async function loadFeed() {
    return promises_1.default.readFile(feedPath(), 'utf8').then((t) => JSON.parse(t), () => []);
}
async function pushFeed(item) {
    const list = [...(await loadFeed()), item].slice(-30);
    await promises_1.default.writeFile(feedPath(), JSON.stringify(list, null, 2)).catch(() => { });
    chromeAgent.notifyPanels('feed', item);
}
/**
 * Runs one scheduled task with no one to ask. In a background tab of the user's own browser when it is
 * connected (their sign-ins work there), otherwise in Tabhaus's own windowless browser.
 */
async function runScheduled(task) {
    const settings = await loadSettings();
    const execute = async (tab) => {
        const agent = new orchestrator_1.ComputerOrchestrator(node_path_1.default.join((0, env_1.userDataDir)(), 'playwright-profile-background'), {
            onLog: () => { },
            onStatus: () => { },
            onFrame: () => { },
            onApprovalRequest: () => { },
            onDeliverableCreated: (d) => chromeAgent.notifyPanels('deliverable', d),
            getActiveWebContents: () => tab,
            onOpenUrl: (url) => void tab.loadURL(url).catch(() => { }),
            getImportedCredentials: () => passwords.getCredentials().catch(() => []),
        }, true);
        const timeout = setTimeout(() => agent.stop(), 15 * 60_000);
        try {
            return await agent.executeGoal(task.instruction, task.targetUrl, settings);
        }
        finally {
            clearTimeout(timeout);
            await agent.dispose().catch(() => { });
        }
    };
    let res = await chromeAgent.runInBackgroundTab(execute, task.targetUrl).catch((err) => {
        console.error('[schedule] browser tab', err);
        return null;
    });
    let note = '';
    if (!res) {
        const tab = await (0, headlessBrowser_1.openBackgroundTab)(task.targetUrl && /^https?:/.test(task.targetUrl) ? task.targetUrl : 'about:blank');
        try {
            res = await execute(tab);
            note = '\n\n_Your browser was closed, so this ran in Tabhaus\'s own background browser, without your sign-ins._';
        }
        finally {
            await tab.close();
        }
    }
    const status = res.status === 'completed' ? 'completed' : res.status === 'needs_approval' ? 'needs_approval' : 'failed';
    const output = status === 'needs_approval'
        ? `This task reached a step that needs your approval, so it stopped there. Run it from the chat to continue.\n\n${res.output}`
        : res.output + (status === 'completed' ? '' : note);
    await pushFeed({ id: `feed-${Date.now()}`, taskId: task.id, taskName: task.name, status, output, deliverables: res.deliverables, timestamp: Date.now() });
    if (!(await chromeAgent.browserNotification(task.name, output.replace(/[#*_`]/g, '').slice(0, 180))))
        (0, desktop_1.notify)(task.name, output);
    return { status, output };
}
let extensionFolder = null;
const extensionFolderPath = () => (extensionFolder ??= (0, chromeAgent_1.prepareExtensionFolder)());
async function modelSummary() {
    const [servers, found] = await Promise.all([(0, modelRouter_1.detectLocalServers)(), (0, modelDiscovery_1.discoverModels)((0, env_1.userDataDir)())]);
    const count = new Set([...servers.flatMap((s) => s.models), ...found.ollama]).size + found.ggufs.length;
    const s = await loadSettings();
    const name = s.model.split(/[\\/]/).pop();
    const source = s.baseUrl === modelRouter_1.EMBEDDED ? found.ggufs.find((g) => g.file === s.model)?.source : s.baseUrl.includes(':11434') ? 'Ollama' : s.baseUrl.includes(':1234') ? 'LM Studio' : undefined;
    return { model: count ? name : null, modelSource: source, modelCount: count };
}
/** The setup page's calls (served on 127.0.0.1 with a token; see setupServer.ts). */
const setupHandlers = {
    status: async () => ({ ...(await modelSummary()), extensionFolder: extensionFolderPath(), extensionConnected: chromeAgent.isConnected() }),
    'show-extension-folder': () => (0, desktop_1.openPath)(extensionFolderPath()),
    'open-models-folder': async () => (0, desktop_1.openPath)(await (0, modelDiscovery_1.ensureDropFolder)((0, env_1.userDataDir)())),
    advice: async () => ({ ...(await (0, modelAdvisor_1.currentAdvice)()), ollamaInstalled: Boolean((0, platform_1.ollamaBinary)()) }),
    pull: (tag) => {
        if (typeof tag !== 'string' || !modelAdvisor_1.MODEL_CATALOG.some((m) => m.ollama.tag === tag))
            throw new Error('Not allowed.');
        autoPick = null;
        return (0, ollama_1.pullModel)(tag);
    },
    'pull-status': () => {
        const p = (0, ollama_1.pullState)();
        if (p?.status === 'done')
            autoPick = null;
        return p;
    },
    'cancel-pull': () => (0, ollama_1.cancelPull)(),
};
async function openSetup() {
    const url = await (0, setupServer_1.setupPageUrl)(setupHandlers);
    await (0, desktop_1.openExternal)(url).catch((err) => console.error('[setup] could not open the browser', err));
    return url;
}
const str = (v, max = 4000) => {
    if (typeof v !== 'string' || v.length > max)
        throw new Error('Not allowed.');
    return v;
};
/**
 * Files chosen in the panel (one to attach to a task, a resume). Kept in the data folder, never run.
 * Attachments are cleared after a day; `keep` (a resume) stays in documents/.
 */
async function saveUpload(name, base64, keep) {
    const clean = node_path_1.default.basename(str(name, 200)).replace(/[^\w.\- ()]/g, '_') || 'file';
    const data = Buffer.from(str(base64, 60_000_000), 'base64');
    if (keep === true) {
        const docs = node_path_1.default.join((0, env_1.userDataDir)(), 'documents');
        await promises_1.default.mkdir(docs, { recursive: true });
        const file = node_path_1.default.join(docs, `${Date.now()}-${clean}`);
        await promises_1.default.writeFile(file, data, { mode: 0o600 });
        return file;
    }
    const dir = node_path_1.default.join((0, env_1.userDataDir)(), 'uploads');
    await promises_1.default.mkdir(dir, { recursive: true });
    const file = node_path_1.default.join(dir, `${Date.now()}-${clean}`);
    await promises_1.default.writeFile(file, data, { mode: 0o600 });
    // Old uploads go after a day.
    for (const f of await promises_1.default.readdir(dir).catch(() => [])) {
        const p = node_path_1.default.join(dir, f);
        const st = await promises_1.default.stat(p).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 86_400_000)
            await promises_1.default.rm(p, { force: true }).catch(() => { });
    }
    return file;
}
/** Saved logins as the panel lists them: never the password itself. */
async function listLogins() {
    const list = await passwords.getCredentials();
    return list.map(({ password: _password, ...rest }) => rest);
}
/** Every panel call besides the running task's (those live in chromeAgent.ts). Nothing else is reachable. */
const panelApi = {
    getSettings: () => loadSettings(),
    saveSettings: (s) => saveSettings(s),
    testModelEndpoint: (c) => (0, modelRouter_1.testModelConnection)(c),
    getUserProfile: () => profileManager_1.profileManager.getProfile(),
    saveUserProfile: (u) => profileManager_1.profileManager.saveProfile(u),
    getModelStatus: async () => {
        const servers = await (0, modelRouter_1.detectLocalServers)(true);
        autoPick = null;
        const settings = await loadSettings();
        return { servers, roles: await (0, modelRouter_1.describeRoles)(settings), embedded: await (0, localModel_1.listEmbeddedModels)(), discovered: await (0, modelDiscovery_1.discoverModels)((0, env_1.userDataDir)()), active: { baseUrl: settings.baseUrl, model: settings.model } };
    },
    openModelsFolder: async () => (0, desktop_1.openPath)(await (0, modelDiscovery_1.ensureDropFolder)((0, env_1.userDataDir)())),
    suggestModels: () => openSetup(),
    openSetup: () => openSetup(),
    serviceInfo: async () => ({ ...(await modelSummary()), extensionFolder: extensionFolderPath(), dataFolder: (0, env_1.userDataDir)(), autostart: (0, autostart_1.autostartEnabled)(), version: appVersion() }),
    setAutostart: (on) => (0, autostart_1.setAutostart)(on === true),
    getMemories: () => memoryManager_1.memoryManager.getAll(),
    saveMemory: (m) => memoryManager_1.memoryManager.save(m),
    deleteMemory: (id) => memoryManager_1.memoryManager.delete(str(id)),
    clearMemories: () => memoryManager_1.memoryManager.clear(),
    getScheduledTasks: () => scheduler_1.taskScheduler.getAllTasks(),
    scheduleTask: (t) => scheduler_1.taskScheduler.scheduleTask(t),
    cancelScheduledTask: (id) => scheduler_1.taskScheduler.cancelTask(str(id)),
    toggleScheduledTask: (id, on) => scheduler_1.taskScheduler.toggleTask(str(id), on === true),
    runScheduledTaskNow: (id) => scheduler_1.taskScheduler.runTaskNow(str(id)),
    getScheduledResults: () => loadFeed(),
    getDeliverables: () => toolSandbox_1.toolSandbox.listDeliverables(),
    deleteDeliverableFile: (name) => toolSandbox_1.toolSandbox.deleteFile(str(name)),
    readDeliverableFile: (name) => toolSandbox_1.toolSandbox.readFile(str(name)),
    getApprovedFolders: () => toolSandbox_1.toolSandbox.getApprovedFolders(),
    addApprovedFolder: async (dir) => {
        const d = str(dir, 1000).trim().replace(/^~(?=$|[\\/])/, process.env.HOME || process.env.USERPROFILE || '~');
        if (!node_path_1.default.isAbsolute(d) || !(await promises_1.default.stat(d).then((s) => s.isDirectory(), () => false)))
            throw new Error('That is not a folder on this computer. Paste its full path.');
        return toolSandbox_1.toolSandbox.approveFolder(d);
    },
    removeApprovedFolder: (dir) => toolSandbox_1.toolSandbox.revokeFolder(str(dir, 1000)),
    getSites: () => siteStore_1.siteStore.getAll(),
    addSite: (url) => siteStore_1.siteStore.add(str(url, 500)),
    removeSite: (id) => siteStore_1.siteStore.remove(str(id)),
    getMcpServers: () => mcpClient_1.mcpManager.getServers(),
    saveMcpServer: (s) => mcpClient_1.mcpManager.saveServer(s),
    removeMcpServer: (id) => mcpClient_1.mcpManager.removeServer(str(id)),
    listMcpTools: () => mcpClient_1.mcpManager.listTools(),
    getSavedCredentials: () => listLogins(),
    saveCredential: async (c) => {
        const { password: _password, ...rest } = await passwords.addCredential({ name: str(c?.name ?? '', 300), url: str(c?.url, 2000), username: str(c?.username, 300), password: str(c?.password, 1000) });
        return rest;
    },
    deleteCredential: (id) => passwords.deleteCredential(str(id)),
    passwordStatus: async () => ({ encrypted: await passwords.isEncrypted(), error: await passwords.getCredentials().then(() => null, (e) => e.message) }),
    saveUpload: (name, data, keep) => saveUpload(name, data, keep),
};
function appVersion() {
    try {
        return JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join((0, env_1.appRoot)(), 'package.json'), 'utf8')).version;
    }
    catch {
        return '';
    }
}
// ---------------------------------------------------------------------------
// One copy per user: a second start asks the running one to show setup, then exits
// ---------------------------------------------------------------------------
function askRunning(command) {
    return new Promise((resolve) => {
        const s = node_net_1.default.connect((0, platform_1.bridgeAddress)((0, env_1.userDataDir)()));
        let text = '';
        const done = (v) => {
            s.destroy();
            resolve(v);
        };
        s.setEncoding('utf8');
        s.once('connect', () => s.write(`${JSON.stringify({ control: command })}\n`));
        s.on('data', (d) => {
            text += d;
            const i = text.indexOf('\n');
            if (i < 0)
                return;
            try {
                done(JSON.parse(text.slice(0, i)));
            }
            catch {
                done(undefined);
            }
        });
        s.once('error', () => done(undefined));
        s.once('close', () => done(text ? undefined : undefined));
        setTimeout(() => done(undefined), 5000);
    });
}
function registerConnectors(only) {
    const done = [];
    try {
        if (process.env.AGENT_BROWSER_BRIDGE) {
            done.push((0, chromeAgent_1.installHost)({ dir: process.env.AGENT_BROWSER_BRIDGE }));
            return done;
        }
        // An installed copy connects every browser it finds: installing Tabhaus is the deliberate step.
        // A checkout connects the browsers named with --connect-*, and refreshes ones connected before.
        const wanted = new Set(only.length ? only : (0, env_1.isInstalled)() ? (0, chromeAgent_1.installedBrowsers)() : []);
        for (const browser of ['edge', 'chrome', 'chromium']) {
            if (wanted.has(browser) || (!only.length && (0, chromeAgent_1.hostInstalled)(browser)))
                done.push((0, chromeAgent_1.installHost)(browser));
        }
    }
    catch (err) {
        console.error('[connector] Could not register the browser connector:', err);
    }
    return done;
}
let cleanup = async () => { };
async function main() {
    if (connectOnly.length) {
        const files = registerConnectors(connectOnly);
        process.stdout.write(`${files.map((f) => `Registered the Tabhaus connector: ${f}`).join('\n')}\n` +
            `Now load the extension from ${extensionFolderPath()} (Developer mode > Load unpacked), then click the Tabhaus icon in the toolbar.\n`);
        return;
    }
    const running = await askRunning(background ? 'ping' : 'setup');
    if (running) {
        if (!background)
            console.log(`Tabhaus is already running. ${running.result ? `Setup: ${running.result}` : ''}`);
        return;
    }
    chromeAgent = new chromeAgent_1.ChromeAgent(loadSettings, { credentials: () => passwords.getCredentials() }, async (method, args) => {
        const fn = Object.prototype.hasOwnProperty.call(panelApi, method) ? panelApi[method] : null;
        if (!fn)
            throw new Error('Not allowed.');
        return fn(...args);
    });
    let closeBridge;
    try {
        closeBridge = await chromeAgent.listen(async (command) => {
            if (command === 'ping')
                return 'pong';
            if (command === 'setup')
                return openSetup();
            if (command === 'quit') {
                setTimeout(() => void shutdown(), 50);
                return 'bye';
            }
            throw new Error('Unknown command');
        });
    }
    catch (err) {
        // Another copy took the address between the check and now.
        console.error('[service] Could not listen; is another copy running?', err);
        return;
    }
    void (0, modelDiscovery_1.ensureDropFolder)((0, env_1.userDataDir)()).catch(() => { });
    registerConnectors(connectOnly);
    await toolSandbox_1.toolSandbox.init().catch(console.error);
    void loadSettings().then((s) => (0, ollama_1.ensureOllama)(s.baseUrl));
    scheduler_1.taskScheduler.setOnChange(() => chromeAgent.notifyPanels('schedules', null));
    scheduler_1.taskScheduler.setOnTrigger(runScheduled);
    scheduler_1.taskScheduler.start(Number(process.env.AGENT_BROWSER_SCHEDULE_POLL_MS) || 30_000);
    cleanup = async () => {
        scheduler_1.taskScheduler.stop();
        mcpClient_1.mcpManager.dispose();
        (0, ollama_1.stopOllama)();
        (0, setupServer_1.stopSetupServer)();
        closeBridge();
        await Promise.race([Promise.allSettled([(0, headlessBrowser_1.closeHeadless)(), (0, localModel_1.disposeLocalModels)()]), new Promise((r) => setTimeout(r, 3000))]);
    };
    console.log(`[service] Tabhaus service ${appVersion()} is running. Data: ${(0, env_1.userDataDir)()}`);
    // Opened by a person (not by the extension or at log-in): show the setup page.
    if (!background && !process.env.AGENT_BROWSER_TEST)
        await openSetup();
}
let quitting = false;
async function shutdown() {
    if (quitting)
        return;
    quitting = true;
    await cleanup().catch(() => { });
    process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('SIGHUP', () => void shutdown());
void main().catch((err) => {
    console.error('[service] failed to start', err);
    process.exitCode = 1;
});
