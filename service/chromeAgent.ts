import fs from 'node:fs';
import path from 'node:path';
import type { AgentSettings } from './agentEngine';
import { ChromeBridge, ChromeTab } from './chromeTab';
import { openPath, showItemInFolder } from './desktop';
import { appRoot, isInstalled, userDataDir } from './env';
import type { RunResult } from './orchestrator';
import type { SavedCredential } from './passwordManager';
import { isHomeworkIntent, onHomeworkPage } from './homework';
import { ComputerOrchestrator } from './orchestrator';
import { dismissTask, unfinishedTask } from './taskStore';
import { readResume } from './preflight';
import { toolSandbox } from './toolSandbox';
import { serviceCommand } from './autostart';
import { bridgeAddress, browserDataDir, isWindows, readRegistryDefault, registryKey, writeRegistryDefault, type HostBrowser } from './platform';

/** Games need a visible tab; "this page" means the one the user is looking at. */
export const usesCurrentPage = (prompt: string): boolean => /\b(this|current|the open) (page|tab|site|form|article|video|email|thread|post|product|document|quiz|assignment|application|job)\b|\b(on|from|in) here\b|\b(on|from|in) (the|my) (page|tab|screen)\b|\b(go|move|skip|jump|take me) (on |back )?to (the|my) (next|previous|following|prior) \w+|\b(my|the) open(ed)? (\w+ ){0,3}(page|tab|form)\b|\b(page|tab|form) (that )?I have open\b|\bthis\s*[.!?]?$|\bplay\b/i.test(prompt);

/** Runs the same agent on tabs of the user's own Edge or Chrome, controlled from the extension's side panel. */
export class ChromeAgent {
  private readonly bridge = new ChromeBridge();
  private readonly orchestrator: ComputerOrchestrator;
  private tab: ChromeTab | null = null;
  private ownTab: number | undefined;
  private releaseTimer: ReturnType<typeof setTimeout> | undefined;
  /** What a panel needs to pick up where it was after being closed. */
  private state = { status: 'idle' as string, logs: [] as unknown[], approval: null as unknown };
  /** "Do next" lives here, not in the panel, so closing the panel does not lose it. */
  private queue: Array<{ text: string; turbo: boolean }> = [];

  constructor(
    private readonly loadSettings: () => Promise<AgentSettings>,
    private readonly logins: { credentials: () => Promise<SavedCredential[]> },
    /** Panel calls that are not about the running task (settings, memory, schedules...). */
    private readonly api: (method: string, args: any[]) => Promise<unknown>
  ) {
    const emit = (name: string) => (payload: unknown) => {
      if (name === 'log') this.state.logs = [...this.state.logs.slice(-200), payload];
      if (name === 'status') this.state.status = payload as string;
      if (name === 'approval') this.state.approval = payload;
      this.bridge.notify('panel', { name, payload });
    };
    this.orchestrator = new ComputerOrchestrator(path.join(userDataDir(), 'playwright-profile-chrome'), {
      onLog: emit('log'),
      onStatus: (s) => {
        emit('status')(s);
        if ((s === 'completed' || s === 'error') && this.queue.length) setTimeout(() => void this.runNext(), 700);
        // Lets go of the tab after the outcome has shown; a task that starts sooner cancels it.
        if (s === 'idle' || s === 'completed' || s === 'error') {
          clearTimeout(this.releaseTimer);
          this.releaseTimer = setTimeout(() => void this.release(), 3500);
        }
      },
      onFrame: () => {},
      onApprovalRequest: emit('approval'),
      onPlanUpdate: emit('plan'),
      onDeliverableCreated: emit('deliverable'),
      getActiveWebContents: () => this.tab?.asWebContents() ?? null,
      showStoreTab: async () => {
        const tab=this.tab;
        if (!tab || tab.tabId!==this.ownTab || tab.isDestroyed()) return null;
        await this.bridge.call('show',tab.tabId);
        return tab;
      },
      knownUrls: async () => ((await this.bridge.call('tabs')) as Array<{ url: string }>).map((t) => t.url),
      onOpenUrl: (url) => void this.tab?.loadURL(url).catch(() => {}),
      getImportedCredentials: () => this.logins.credentials().catch(() => []),
    });
    this.bridge.on('rpc', (m) => {
      this.handle(m.method, m.args ?? []).then(
        (result) => this.bridge.notify('reply', { id: m.rpc, result }),
        (err) => this.bridge.notify('reply', { id: m.rpc, error: err instanceof Error ? err.message : String(err) })
      );
    });
    // Pressing Cancel on the browser's own "started debugging" bar is a stop button.
    this.bridge.on('detached', (m) => {
      if (m.tabId === this.tab?.tabId && m.reason === 'canceled_by_user') this.orchestrator.stop();
    });
    this.bridge.on('gone', () => this.orchestrator.stop());
  }

  /** Starts listening for the extension's connector. Resolves once listening; rejects if the address is taken. */
  public listen(onControl: (command: string, message: any) => unknown): Promise<() => void> {
    const socket = bridgeAddress(userDataDir());
    this.bridge.onControl = onControl;
    const server = this.bridge.listen(socket);
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('listening', () => {
        server.off('error', reject);
        server.on('error', (err) => console.error('[Chrome bridge]', err));
        resolve(() => {
          server.close();
          if (!isWindows) fs.rmSync(socket, { force: true });
        });
      });
    });
  }

  public isConnected(): boolean {
    return this.bridge.connected;
  }

  /** Sends an event to every open panel (for example a scheduled task's result). */
  public notifyPanels(name: string, payload: unknown): void {
    this.bridge.notify('panel', { name, payload });
  }

  /** Shows a desktop notification through the browser, when it is connected. */
  public async browserNotification(title: string, body: string): Promise<boolean> {
    if (!this.bridge.connected) return false;
    return Boolean(await this.bridge.call('notify', undefined, { title, body }, 5000).catch(() => false));
  }

  /**
   * Runs a scheduled task in a background tab of the user's own browser, with their sign-ins, without
   * touching the task in the panel. The tab closes afterwards. Null when the browser is not connected.
   */
  public async runInBackgroundTab(run: (wc: ChromeTab) => Promise<RunResult>, startUrl?: string): Promise<RunResult | null> {
    if (!this.bridge.connected) return null;
    const usable = startUrl && /^https?:/.test(startUrl);
    const id = (await this.bridge.call('open', undefined, { url: usable ? startUrl : 'about:blank' })) as number;
    const tab = new ChromeTab(this.bridge, id);
    try {
      for (let i = 0; i < 25 && usable; i++) {
        await new Promise((r) => setTimeout(r, 300));
        const t = ((await this.bridge.call('tabs')) as Array<{ id: number; status: string }>).find((x) => x.id === id);
        if (!t || t.status === 'complete') break;
      }
      await tab.attach();
      return await run(tab);
    } finally {
      await tab.detach().catch(() => {});
      await tab.close().catch(() => {});
      tab.dispose();
    }
  }

  private emitQueue(): void {
    this.bridge.notify('panel', { name: 'queue', payload: this.queue.map((q) => q.text) });
  }

  private async runNext(): Promise<void> {
    if (this.orchestrator.isBusy()) return;
    const next = this.queue.shift();
    if (!next) return;
    this.emitQueue();
    this.bridge.notify('panel', { name: 'run', payload: next.text });
    await this.start(next.text, undefined, next.turbo).catch((err) => console.error('[Chrome agent] queued task', err));
  }

  private async release(): Promise<void> {
    if (this.orchestrator.isBusy() || !this.tab) return;
    const tab = this.tab;
    this.tab = null;
    await tab.detach().catch(() => {});
    tab.dispose();
  }

  private async start(prompt: string, file?: string, turbo?: boolean, history?: Array<{ role: 'user' | 'assistant'; content: string }>, resume = false): Promise<void> {
    clearTimeout(this.releaseTimer);
    this.orchestrator.stop();
    this.state.logs = [];
    const old = this.tab;
    const tabs = (await this.bridge.call('tabs')) as Array<{ id: number; url: string; active: boolean; focused: boolean }>;
    const here = tabs.find((t) => t.active && t.focused) ?? tabs.find((t) => t.active);
    const usable = here && /^https?:|^about:blank$/.test(here.url);
    // Work happens in a background tab of the agent's own, unless the request is about the page in front.
    const inPlace = usable && (usesCurrentPage(prompt) || (onHomeworkPage(here.url) && isHomeworkIntent(prompt)));
    const mine = !inPlace && tabs.find((t) => t.id === this.ownTab && !t.active);
    const id = inPlace ? here.id : mine ? mine.id : ((await this.bridge.call('open', undefined, { url: usable ? here.url : 'about:blank' })) as number);
    if (!inPlace) this.ownTab = id;
    const target = usable ? here.url : '';
    const moved = Boolean(mine && target && mine.url !== target);
    if (moved) await this.bridge.call('navigate', id, { url: target });
    if (old && old.tabId !== id) {
      await old.detach().catch(() => {});
      old.dispose();
    }
    for (let i = 0; i < 25 && !inPlace && usable; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const t = ((await this.bridge.call('tabs')) as Array<{ id: number; status: string; url: string }>).find((x) => x.id === id);
      // A reused tab still reports the old page as complete until the new one starts loading.
      if (!t || (t.status === 'complete' && (!moved || t.url === target))) break;
    }
    this.tab = old?.tabId === id ? old : new ChromeTab(this.bridge, id);
    await this.tab.attach();
    void this.orchestrator.executeGoal(prompt, usable ? here.url : 'agent://home', await this.loadSettings(), {
      attachedFilePath: file,
      turboMode: turbo === true,
      chatHistory: history,
      resume,
    });
  }

  /** The panel may call exactly these. */
  private async handle(method: string, args: any[]): Promise<unknown> {
    switch (method) {
      case 'startAgentTask':
        if (typeof args[0] !== 'string' || !args[0].trim()) return null;
        return this.start(args[0], args[2], args[3], args[4]);
      case 'queueAgentTask':
        if (typeof args[0] !== 'string' || !args[0].trim()) return null;
        this.queue.push({ text: args[0].trim().slice(0, 4000), turbo: args[1] === true });
        this.emitQueue();
        if (!this.orchestrator.isBusy()) void this.runNext();
        return this.queue.length;
      case 'unqueueAgentTask':
        if (typeof args[0] === 'number') this.queue.splice(args[0], 1);
        this.emitQueue();
        return this.queue.length;
      case 'getAgentState':
        return { ...this.state, queue: this.queue.map((q) => q.text), plan: this.orchestrator.getCurrentPlan(), unfinished: this.orchestrator.isBusy() ? null : await unfinishedTask() };
      case 'resumeAgentTask':
        return this.start('continue', undefined, false, args[0], true);
      case 'dismissUnfinished':
        return typeof args[0] === 'string' ? dismissTask(args[0]) : null;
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
        return readResume(args[0], await this.loadSettings());
      case 'openDeliverable':
        return openPath(await toolSandbox.resolvePath(args[0]));
      case 'revealDeliverable':
        return showItemInFolder(await toolSandbox.resolvePath(args[0]));
      default:
        return this.api(method, args);
    }
  }
}

const HOST = 'com.agentbrowser.host';
export const EXTENSION_ID = 'nfjkkadfgcjepfhlipolnhbohjjlmanc';

/**
 * The launcher the browser runs: a shell script on macOS and Linux, a .cmd file on Windows. It runs the
 * connector (host.cjs, copied beside it) with the same Node that runs this service: the one bundled with
 * an installed copy, or the Node that ran `npm start` in a checkout.
 */
function writeLauncher(root: string): string {
  const socket = bridgeAddress(userDataDir());
  const relay = path.join(root, 'host.cjs');
  fs.copyFileSync(path.join(appRoot(), 'chrome', 'host', 'host.cjs'), relay);
  // How the connector starts the service when it is not running.
  fs.writeFileSync(path.join(root, 'launch.json'), JSON.stringify(serviceCommand()));
  // The Windows install starts the service with Tabhaus.exe, a copy of node.exe that opens no console window.
  // The connector talks over stdin and stdout, so it runs with the plain node.exe beside it.
  const beside = path.join(path.dirname(process.execPath), 'node.exe');
  const node = isWindows && /tabhaus\.exe$/i.test(process.execPath) && fs.existsSync(beside) ? beside : process.execPath;
  // Test copies never start the real service.
  const noLaunch = Boolean(process.env.AGENT_BROWSER_TEST);
  if (isWindows) {
    const script = path.join(root, 'host.cmd');
    // cmd expands %; double it so a path like C:\50%\ survives.
    const v = (x: string) => x.replace(/%/g, '%%');
    fs.writeFileSync(
      script,
      ['@echo off', `set "AGENT_BROWSER_SOCKET=${v(socket)}"`, noLaunch ? 'set "AGENT_BROWSER_NO_LAUNCH=1"' : '', `"${v(node)}" "${v(relay)}" %*`, '']
        .filter((l, i, all) => l || i === all.length - 1)
        .join('\r\n')
    );
    return script;
  }
  const script = path.join(root, 'host.sh');
  const q = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`;
  const env = `AGENT_BROWSER_SOCKET=${q(socket)}${noLaunch ? ' AGENT_BROWSER_NO_LAUNCH=1' : ''}`;
  fs.writeFileSync(script, `#!/bin/sh\n${env} exec ${q(node)} ${q(relay)}\n`, { mode: 0o700 });
  return script;
}

const manifestFor = (script: string) =>
  JSON.stringify({ name: HOST, description: 'Tabhaus', path: script, type: 'stdio', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] }, null, 2);

/**
 * Registers the local connector for this extension only. Returns the manifest path.
 * `target` is a browser, or a browser data folder (tests and unusual installs). macOS and Linux browsers
 * read NativeMessagingHosts in their data folder; Windows browsers read a registry key that names the manifest.
 */
export function installHost(target: HostBrowser | { dir: string }): string {
  const root = path.join(userDataDir(), 'native-host');
  fs.mkdirSync(root, { recursive: true });
  const script = writeLauncher(root);
  if (isWindows && typeof target === 'string') {
    const file = path.join(root, `${HOST}.json`);
    fs.writeFileSync(file, manifestFor(script));
    writeRegistryDefault(registryKey(target, HOST), file);
    return file;
  }
  const dir = path.join(typeof target === 'string' ? browserDataDir(target) : target.dir, 'NativeMessagingHosts');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${HOST}.json`);
  fs.writeFileSync(file, manifestFor(script));
  return file;
}

/** Browsers installed for this user (their data folder exists). */
export function installedBrowsers(): HostBrowser[] {
  return (['edge', 'chrome', 'chromium'] as const).filter((b) => fs.existsSync(browserDataDir(b)));
}

/**
 * The folder to pick in "Load unpacked". An installed copy puts the extension in its data folder, so it
 * stays put when the app is updated or moved; a checkout uses chrome/extension directly.
 */
export function prepareExtensionFolder(): string {
  const src = path.join(appRoot(), 'chrome', 'extension');
  if (!isInstalled()) return src;
  const dest = path.join(userDataDir(), 'browser-extension');
  fs.cpSync(src, dest, { recursive: true, force: true });
  return dest;
}

/** True when this browser was connected before, so the connector is refreshed on every start. */
export function hostInstalled(browser: HostBrowser): boolean {
  if (isWindows) return readRegistryDefault(registryKey(browser, HOST)) !== null;
  return fs.existsSync(path.join(browserDataDir(browser), 'NativeMessagingHosts', `${HOST}.json`));
}
