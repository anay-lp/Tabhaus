import './env';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { AgentSettings } from './agentEngine';
import { autostartEnabled, setAutostart } from './autostart';
import { ChromeAgent, hostInstalled, installedBrowsers, installHost, prepareExtensionFolder } from './chromeAgent';
import { notify, openExternal, openPath } from './desktop';
import { appRoot, isInstalled, userDataDir } from './env';
import { closeHeadless, openBackgroundTab } from './headlessBrowser';
import { disposeLocalModels, listEmbeddedModels } from './localModel';
import { mcpManager, type McpServerConfig } from './mcpClient';
import { memoryManager, type MemoryInput } from './memoryManager';
import { currentAdvice, MODEL_CATALOG } from './modelAdvisor';
import { discoverModels, ensureDropFolder, memoryBudgetB, pickBestModel } from './modelDiscovery';
import { describeRoles, detectLocalServers, EMBEDDED, testModelConnection, type ModelConfig } from './modelRouter';
import { cancelPull, ensureOllama, pullModel, pullState, stopOllama } from './ollama';
import { ComputerOrchestrator, type RunResult } from './orchestrator';
import { PasswordManager, type SavedCredential } from './passwordManager';
import { bridgeAddress, ollamaBinary, type HostBrowser } from './platform';
import { readResume } from './preflight';
import { profileManager, type UserProfile } from './profileManager';
import { taskScheduler, type ScheduleInput, type ScheduledTask } from './scheduler';
import { setupPageUrl, stopSetupServer } from './setupServer';
import { siteStore } from './siteStore';
import { toolSandbox } from './toolSandbox';
import type { WebContents } from './webContents';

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
const connectOnly = (['edge', 'chrome', 'chromium'] as HostBrowser[]).filter((b) => argv.includes(`--connect-${b}`));

// ---------------------------------------------------------------------------
// Logging: a started-in-the-background service has no terminal, so it writes to a file
// ---------------------------------------------------------------------------

if (!process.stdout.isTTY && !process.env.AGENT_BROWSER_TEST && !connectOnly.length) {
  try {
    fs.mkdirSync(userDataDir(), { recursive: true });
    const file = path.join(userDataDir(), 'service.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 5_000_000) fs.renameSync(file, `${file}.old`);
    const out = fs.createWriteStream(file, { flags: 'a' });
    const write = (level: string) => (...args: unknown[]) =>
      out.write(`${new Date().toISOString()} ${level} ${args.map((a) => (a instanceof Error ? a.stack ?? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
    console.log = write('info');
    console.info = write('info');
    console.warn = write('warn');
    console.error = write('error');
  } catch {
    // no log file; carry on
  }
}
process.on('uncaughtException', (err) => console.error('[uncaught]', err));
process.on('unhandledRejection', (err) => console.error('[unhandled]', err));

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

// Any OpenAI-compatible server works (Ollama, llama-server, LM Studio, vLLM...). Change it in the panel or with these variables.
const DEFAULT_SETTINGS: AgentSettings = {
  baseUrl: process.env.TABHAUS_BASE_URL || 'http://localhost:11434/v1',
  apiKey: process.env.TABHAUS_API_KEY || '',
  model: process.env.TABHAUS_MODEL || 'gemma4:26b-a4b-it-qat',
};

const settingsPath = () => path.join(userDataDir(), 'agent-browser-settings.json');

let autoPick: { at: number; settings: AgentSettings } | null = null;
/**
 * Settings for someone who never chose a model: the best model already on this computer. Ollama's own
 * models first (it starts on demand), then any running local server, then a GGUF file for the built-in engine.
 */
async function autoSettings(): Promise<AgentSettings> {
  if (process.env.TABHAUS_BASE_URL || process.env.TABHAUS_MODEL || process.env.AGENT_BROWSER_TEST) return DEFAULT_SETTINGS;
  if (autoPick && Date.now() - autoPick.at < 60_000) return autoPick.settings;
  const settings = await (async (): Promise<AgentSettings> => {
    const [servers, found] = await Promise.all([detectLocalServers(), discoverModels(userDataDir())]);
    const budget = memoryBudgetB();
    const ollamaUrl = DEFAULT_SETTINGS.baseUrl;
    const ollama = [...new Set([...(servers.find((s) => s.baseUrl === ollamaUrl)?.models ?? []), ...found.ollama])];
    if (ollama.includes(DEFAULT_SETTINGS.model)) return DEFAULT_SETTINGS;
    const fromOllama = pickBestModel(ollama, budget);
    if (fromOllama) return { ...DEFAULT_SETTINGS, model: fromOllama };
    for (const s of servers.filter((x) => x.baseUrl !== ollamaUrl)) {
      const m = pickBestModel(s.models, budget);
      if (m) return { ...DEFAULT_SETTINGS, baseUrl: s.baseUrl, model: m };
    }
    const name = pickBestModel(found.ggufs.map((g) => g.name), budget);
    const gguf = found.ggufs.find((g) => g.name === name);
    if (gguf) return { ...DEFAULT_SETTINGS, baseUrl: EMBEDDED, model: gguf.file };
    return DEFAULT_SETTINGS;
  })().catch(() => DEFAULT_SETTINGS);
  autoPick = { at: Date.now(), settings };
  return settings;
}

async function loadSettings(): Promise<AgentSettings> {
  try {
    const parsed = JSON.parse(await fsp.readFile(settingsPath(), 'utf-8'));
    return {
      baseUrl: parsed.baseUrl || DEFAULT_SETTINGS.baseUrl,
      apiKey: parsed.apiKey ?? parsed.geminiApiKey ?? 'not-needed',
      model: parsed.model || DEFAULT_SETTINGS.model,
      roles: parsed.roles && typeof parsed.roles === 'object' ? parsed.roles : undefined,
      autoDetect: parsed.autoDetect !== false,
    };
  } catch {
    return autoSettings();
  }
}

/** Only the fields the agent uses are kept; anything else a panel sends is dropped. */
async function saveSettings(input: AgentSettings): Promise<AgentSettings> {
  if (!input || typeof input.baseUrl !== 'string' || typeof input.model !== 'string') throw new Error('Settings need a base URL and a model.');
  const old = await fsp.readFile(settingsPath(), 'utf-8').then((t) => JSON.parse(t), () => ({}));
  const next = {
    ...old,
    baseUrl: input.baseUrl.trim(),
    model: input.model.trim(),
    apiKey: typeof input.apiKey === 'string' ? input.apiKey : old.apiKey ?? '',
    roles: input.roles && typeof input.roles === 'object' ? input.roles : undefined,
    autoDetect: input.autoDetect !== false,
  };
  await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
  await fsp.writeFile(settingsPath(), JSON.stringify(next, null, 2), 'utf-8');
  autoPick = null;
  void ensureOllama(next.baseUrl);
  return loadSettings();
}

// ---------------------------------------------------------------------------
// The agent, scheduled runs, and what the panel may ask
// ---------------------------------------------------------------------------

const passwords = new PasswordManager();
let chromeAgent: ChromeAgent;

/** A scheduled task's result, kept so a panel opened later still shows it. */
interface FeedItem {
  id: string;
  taskId: string;
  taskName: string;
  status: 'completed' | 'failed' | 'needs_approval';
  output: string;
  deliverables: unknown[];
  timestamp: number;
}
const feedPath = () => path.join(userDataDir(), 'scheduled-results.json');
async function loadFeed(): Promise<FeedItem[]> {
  return fsp.readFile(feedPath(), 'utf8').then((t) => JSON.parse(t) as FeedItem[], () => []);
}
async function pushFeed(item: FeedItem): Promise<void> {
  const list = [...(await loadFeed()), item].slice(-30);
  await fsp.writeFile(feedPath(), JSON.stringify(list, null, 2)).catch(() => {});
  chromeAgent.notifyPanels('feed', item);
}

/**
 * Runs one scheduled task with no one to ask. In a background tab of the user's own browser when it is
 * connected (their sign-ins work there), otherwise in Tabhaus's own windowless browser.
 */
async function runScheduled(task: ScheduledTask): Promise<{ status: 'completed' | 'failed' | 'needs_approval'; output: string }> {
  const settings = await loadSettings();
  const execute = async (tab: WebContents & { loadURL(url: string): Promise<void> }): Promise<RunResult> => {
    const agent = new ComputerOrchestrator(
      path.join(userDataDir(), 'playwright-profile-background'),
      {
        onLog: () => {},
        onStatus: () => {},
        onFrame: () => {},
        onApprovalRequest: () => {},
        onDeliverableCreated: (d) => chromeAgent.notifyPanels('deliverable', d),
        getActiveWebContents: () => tab,
        onOpenUrl: (url) => void tab.loadURL(url).catch(() => {}),
        getImportedCredentials: () => passwords.getCredentials().catch(() => []),
      },
      true
    );
    const timeout = setTimeout(() => agent.stop(), 15 * 60_000);
    try {
      return await agent.executeGoal(task.instruction, task.targetUrl, settings);
    } finally {
      clearTimeout(timeout);
      await agent.dispose().catch(() => {});
    }
  };
  let res = await chromeAgent.runInBackgroundTab(execute, task.targetUrl).catch((err) => {
    console.error('[schedule] browser tab', err);
    return null;
  });
  let note = '';
  if (!res) {
    const tab = await openBackgroundTab(task.targetUrl && /^https?:/.test(task.targetUrl) ? task.targetUrl : 'about:blank');
    try {
      res = await execute(tab);
      note = '\n\n_Your browser was closed, so this ran in Tabhaus\'s own background browser, without your sign-ins._';
    } finally {
      await tab.close();
    }
  }
  const status = res.status === 'completed' ? 'completed' : res.status === 'needs_approval' ? 'needs_approval' : 'failed';
  const output =
    status === 'needs_approval'
      ? `This task reached a step that needs your approval, so it stopped there. Run it from the chat to continue.\n\n${res.output}`
      : res.output + (status === 'completed' ? '' : note);
  await pushFeed({ id: `feed-${Date.now()}`, taskId: task.id, taskName: task.name, status, output, deliverables: res.deliverables, timestamp: Date.now() });
  if (!(await chromeAgent.browserNotification(task.name, output.replace(/[#*_`]/g, '').slice(0, 180)))) notify(task.name, output);
  return { status, output };
}

let extensionFolder: string | null = null;
const extensionFolderPath = () => (extensionFolder ??= prepareExtensionFolder());

async function modelSummary() {
  const [servers, found] = await Promise.all([detectLocalServers(), discoverModels(userDataDir())]);
  const count = new Set([...servers.flatMap((s) => s.models), ...found.ollama]).size + found.ggufs.length;
  const s = await loadSettings();
  const name = s.model.split(/[\\/]/).pop();
  const source = s.baseUrl === EMBEDDED ? found.ggufs.find((g) => g.file === s.model)?.source : s.baseUrl.includes(':11434') ? 'Ollama' : s.baseUrl.includes(':1234') ? 'LM Studio' : undefined;
  return { model: count ? name : null, modelSource: source, modelCount: count };
}

/** The setup page's calls (served on 127.0.0.1 with a token; see setupServer.ts). */
const setupHandlers = {
  status: async () => ({ ...(await modelSummary()), extensionFolder: extensionFolderPath(), extensionConnected: chromeAgent.isConnected() }),
  'show-extension-folder': () => openPath(extensionFolderPath()),
  'open-models-folder': async () => openPath(await ensureDropFolder(userDataDir())),
  advice: async () => ({ ...(await currentAdvice()), ollamaInstalled: Boolean(ollamaBinary()) }),
  pull: (tag: unknown) => {
    if (typeof tag !== 'string' || !MODEL_CATALOG.some((m) => m.ollama.tag === tag)) throw new Error('Not allowed.');
    autoPick = null;
    return pullModel(tag);
  },
  'pull-status': () => {
    const p = pullState();
    if (p?.status === 'done') autoPick = null;
    return p;
  },
  'cancel-pull': () => cancelPull(),
} as Record<string, (...args: any[]) => unknown>;

async function openSetup(): Promise<string> {
  const url = await setupPageUrl(setupHandlers);
  // The installer smoke test reads the address instead of opening a browser.
  if (process.env.TABHAUS_SETUP_URL_FILE) {
    fs.writeFileSync(process.env.TABHAUS_SETUP_URL_FILE, url);
    return url;
  }
  await openExternal(url).catch((err) => console.error('[setup] could not open the browser', err));
  return url;
}

const str = (v: unknown, max = 4000) => {
  if (typeof v !== 'string' || v.length > max) throw new Error('Not allowed.');
  return v;
};

/**
 * Files chosen in the panel (one to attach to a task, a resume). Kept in the data folder, never run.
 * Attachments are cleared after a day; `keep` (a resume) stays in documents/.
 */
async function saveUpload(name: unknown, base64: unknown, keep: unknown): Promise<string> {
  const clean = path.basename(str(name, 200)).replace(/[^\w.\- ()]/g, '_') || 'file';
  const data = Buffer.from(str(base64, 60_000_000), 'base64');
  if (keep === true) {
    const docs = path.join(userDataDir(), 'documents');
    await fsp.mkdir(docs, { recursive: true });
    const file = path.join(docs, `${Date.now()}-${clean}`);
    await fsp.writeFile(file, data, { mode: 0o600 });
    return file;
  }
  const dir = path.join(userDataDir(), 'uploads');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${clean}`);
  await fsp.writeFile(file, data, { mode: 0o600 });
  // Old uploads go after a day.
  for (const f of await fsp.readdir(dir).catch(() => [] as string[])) {
    const p = path.join(dir, f);
    const st = await fsp.stat(p).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 86_400_000) await fsp.rm(p, { force: true }).catch(() => {});
  }
  return file;
}

/** Saved logins as the panel lists them: never the password itself. */
async function listLogins() {
  const list = await passwords.getCredentials();
  return list.map(({ password: _password, ...rest }) => rest);
}

/** Every panel call besides the running task's (those live in chromeAgent.ts). Nothing else is reachable. */
const panelApi: Record<string, (...args: any[]) => unknown> = {
  getSettings: () => loadSettings(),
  saveSettings: (s: AgentSettings) => saveSettings(s),
  testModelEndpoint: (c: ModelConfig) => testModelConnection(c),
  getUserProfile: () => profileManager.getProfile(),
  saveUserProfile: (u: Partial<UserProfile>) => profileManager.saveProfile(u),

  getModelStatus: async () => {
    const servers = await detectLocalServers(true);
    autoPick = null;
    const settings = await loadSettings();
    return { servers, roles: await describeRoles(settings), embedded: await listEmbeddedModels(), discovered: await discoverModels(userDataDir()), active: { baseUrl: settings.baseUrl, model: settings.model } };
  },
  openModelsFolder: async () => openPath(await ensureDropFolder(userDataDir())),
  suggestModels: () => openSetup(),
  openSetup: () => openSetup(),
  serviceInfo: async () => ({ ...(await modelSummary()), extensionFolder: extensionFolderPath(), dataFolder: userDataDir(), autostart: autostartEnabled(), version: appVersion() }),
  setAutostart: (on: unknown) => setAutostart(on === true),

  getMemories: () => memoryManager.getAll(),
  saveMemory: (m: MemoryInput) => memoryManager.save(m),
  deleteMemory: (id: unknown) => memoryManager.delete(str(id)),
  clearMemories: () => memoryManager.clear(),

  getScheduledTasks: () => taskScheduler.getAllTasks(),
  scheduleTask: (t: ScheduleInput) => taskScheduler.scheduleTask(t),
  cancelScheduledTask: (id: unknown) => taskScheduler.cancelTask(str(id)),
  toggleScheduledTask: (id: unknown, on: unknown) => taskScheduler.toggleTask(str(id), on === true),
  runScheduledTaskNow: (id: unknown) => taskScheduler.runTaskNow(str(id)),
  getScheduledResults: () => loadFeed(),

  getDeliverables: () => toolSandbox.listDeliverables(),
  deleteDeliverableFile: (name: unknown) => toolSandbox.deleteFile(str(name)),
  readDeliverableFile: (name: unknown) => toolSandbox.readFile(str(name)),
  getApprovedFolders: () => toolSandbox.getApprovedFolders(),
  addApprovedFolder: async (dir: unknown) => {
    const d = str(dir, 1000).trim().replace(/^~(?=$|[\\/])/, process.env.HOME || process.env.USERPROFILE || '~');
    if (!path.isAbsolute(d) || !(await fsp.stat(d).then((s) => s.isDirectory(), () => false))) throw new Error('That is not a folder on this computer. Paste its full path.');
    return toolSandbox.approveFolder(d);
  },
  removeApprovedFolder: (dir: unknown) => toolSandbox.revokeFolder(str(dir, 1000)),

  getSites: () => siteStore.getAll(),
  addSite: (url: unknown) => siteStore.add(str(url, 500)),
  removeSite: (id: unknown) => siteStore.remove(str(id)),

  getMcpServers: () => mcpManager.getServers(),
  saveMcpServer: (s: Partial<McpServerConfig>) => mcpManager.saveServer(s),
  removeMcpServer: (id: unknown) => mcpManager.removeServer(str(id)),
  listMcpTools: () => mcpManager.listTools(),

  getSavedCredentials: () => listLogins(),
  saveCredential: async (c: Omit<SavedCredential, 'id' | 'createdAt'>) => {
    const { password: _password, ...rest } = await passwords.addCredential({ name: str(c?.name ?? '', 300), url: str(c?.url, 2000), username: str(c?.username, 300), password: str(c?.password, 1000) });
    return rest;
  },
  deleteCredential: (id: unknown) => passwords.deleteCredential(str(id)),
  passwordStatus: async () => ({ encrypted: await passwords.isEncrypted(), error: await passwords.getCredentials().then(() => null, (e: Error) => e.message) }),

  saveUpload: (name: unknown, data: unknown, keep: unknown) => saveUpload(name, data, keep),
};

function appVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(appRoot(), 'package.json'), 'utf8')).version;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// One copy per user: a second start asks the running one to show setup, then exits
// ---------------------------------------------------------------------------

function askRunning(command: string): Promise<any | undefined> {
  return new Promise((resolve) => {
    const s = net.connect(bridgeAddress(userDataDir()));
    let text = '';
    const done = (v: any) => {
      s.destroy();
      resolve(v);
    };
    s.setEncoding('utf8');
    s.once('connect', () => s.write(`${JSON.stringify({ control: command })}\n`));
    s.on('data', (d: string) => {
      text += d;
      const i = text.indexOf('\n');
      if (i < 0) return;
      try {
        done(JSON.parse(text.slice(0, i)));
      } catch {
        done(undefined);
      }
    });
    s.once('error', () => done(undefined));
    s.once('close', () => done(text ? undefined : undefined));
    setTimeout(() => done(undefined), 5000);
  });
}

function registerConnectors(only: HostBrowser[]): string[] {
  const done: string[] = [];
  try {
    if (process.env.AGENT_BROWSER_BRIDGE) {
      done.push(installHost({ dir: process.env.AGENT_BROWSER_BRIDGE }));
      return done;
    }
    // An installed copy connects every browser it finds: installing Tabhaus is the deliberate step.
    // A checkout connects the browsers named with --connect-*, and refreshes ones connected before.
    const wanted = new Set<HostBrowser>(only.length ? only : isInstalled() ? installedBrowsers() : []);
    for (const browser of ['edge', 'chrome', 'chromium'] as const) {
      if (wanted.has(browser) || (!only.length && hostInstalled(browser))) done.push(installHost(browser));
    }
  } catch (err) {
    console.error('[connector] Could not register the browser connector:', err);
  }
  return done;
}

let cleanup: () => Promise<void> = async () => {};

async function main(): Promise<void> {
  if (connectOnly.length) {
    const files = registerConnectors(connectOnly);
    process.stdout.write(
      `${files.map((f) => `Registered the Tabhaus connector: ${f}`).join('\n')}\n` +
        `Now load the extension from ${extensionFolderPath()} (Developer mode > Load unpacked), then click the Tabhaus icon in the toolbar.\n`
    );
    return;
  }

  // --quit stops a running copy (the Windows uninstaller and installer use it).
  if (argv.includes('--quit')) {
    const r = await askRunning('quit');
    process.stdout.write(r ? 'Tabhaus stopped.\n' : 'Tabhaus was not running.\n');
    return;
  }

  const running = await askRunning(background ? 'ping' : 'setup');
  if (running) {
    if (!background) console.log(`Tabhaus is already running. ${running.result ? `Setup: ${running.result}` : ''}`);
    return;
  }

  chromeAgent = new ChromeAgent(loadSettings, { credentials: () => passwords.getCredentials() }, async (method, args) => {
    const fn = Object.prototype.hasOwnProperty.call(panelApi, method) ? panelApi[method] : null;
    if (!fn) throw new Error('Not allowed.');
    return fn(...args);
  });
  let closeBridge: () => void;
  try {
    closeBridge = await chromeAgent.listen(async (command) => {
      if (command === 'ping') return 'pong';
      if (command === 'setup') return openSetup();
      if (command === 'quit') {
        setTimeout(() => void shutdown(), 50);
        return 'bye';
      }
      throw new Error('Unknown command');
    });
  } catch (err) {
    // Another copy took the address between the check and now.
    console.error('[service] Could not listen; is another copy running?', err);
    return;
  }

  void ensureDropFolder(userDataDir()).catch(() => {});
  registerConnectors(connectOnly);
  await toolSandbox.init().catch(console.error);
  void loadSettings().then((s) => ensureOllama(s.baseUrl));

  taskScheduler.setOnChange(() => chromeAgent.notifyPanels('schedules', null));
  taskScheduler.setOnTrigger(runScheduled);
  taskScheduler.start(Number(process.env.AGENT_BROWSER_SCHEDULE_POLL_MS) || 30_000);

  cleanup = async () => {
    taskScheduler.stop();
    mcpManager.dispose();
    stopOllama();
    stopSetupServer();
    closeBridge();
    await Promise.race([Promise.allSettled([closeHeadless(), disposeLocalModels()]), new Promise((r) => setTimeout(r, 3000))]);
  };

  console.log(`[service] Tabhaus service ${appVersion()} is running. Data: ${userDataDir()}`);
  // Opened by a person (not by the extension or at log-in): show the setup page.
  if (!background && !process.env.AGENT_BROWSER_TEST) await openSetup();
}

let quitting = false;
async function shutdown(): Promise<void> {
  if (quitting) return;
  quitting = true;
  await cleanup().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('SIGHUP', () => void shutdown());

void main().catch((err) => {
  console.error('[service] failed to start', err);
  process.exitCode = 1;
});
