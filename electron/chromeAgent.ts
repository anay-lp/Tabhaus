import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, shell } from 'electron';
import type { AgentSettings } from './agentEngine';
import { ChromeBridge, ChromeTab } from './chromeTab';
import { isHomeworkIntent, onHomeworkPage } from './homework';
import { ComputerOrchestrator } from './orchestrator';
import { dismissTask, unfinishedTask } from './taskStore';
import { readResume } from './preflight';
import { toolSandbox } from './toolSandbox';
import { bridgeAddress, browserDataDir, isWindows, readRegistryDefault, registryKey, writeRegistryDefault, type HostBrowser } from './platform';

/** Games need a visible tab; "this page" means the one the user is looking at. */
export const usesCurrentPage = (prompt: string): boolean => /\b(this|current|the open) (page|tab|site|form|article|video|email|thread|post|product|document|quiz|assignment|application|job)\b|\b(on|from|in) here\b|\bthis\s*[.!?]?$|\bplay\b/i.test(prompt);

/** Runs the same agent on tabs of the user's own Edge or Chrome, controlled from the extension's side panel. */
export class ChromeAgent {
  private readonly bridge = new ChromeBridge();
  private readonly orchestrator: ComputerOrchestrator;
  private tab: ChromeTab | null = null;
  private ownTab: number | undefined;
  /** What a panel needs to pick up where it was after being closed. */
  private state = { status: 'idle' as string, logs: [] as unknown[], approval: null as unknown };
  /** "Do next" lives here, not in the panel, so closing the panel does not lose it. */
  private queue: Array<{ text: string; turbo: boolean }> = [];

  constructor(private readonly loadSettings: () => Promise<AgentSettings>, history: () => Promise<string[]>) {
    const emit = (name: string) => (payload: unknown) => {
      if (name === 'log') this.state.logs = [...this.state.logs.slice(-200), payload];
      if (name === 'status') this.state.status = payload as string;
      if (name === 'approval') this.state.approval = payload;
      this.bridge.notify('panel', { name, payload });
    };
    this.orchestrator = new ComputerOrchestrator(path.join(app.getPath('userData'), 'playwright-profile-chrome'), {
      onLog: emit('log'),
      onStatus: (s) => {
        emit('status')(s);
        if ((s === 'completed' || s === 'error') && this.queue.length) setTimeout(() => void this.runNext(), 700);
        if (s === 'idle' || s === 'completed' || s === 'error') setTimeout(() => void this.release(), 3500);
      },
      onFrame: () => {},
      onApprovalRequest: emit('approval'),
      onPlanUpdate: emit('plan'),
      onDeliverableCreated: emit('deliverable'),
      getActiveWebContents: () => this.tab?.asWebContents() ?? null,
      knownUrls: async () => [...((await this.bridge.call('tabs')) as Array<{ url: string }>).map((t) => t.url), ...(await history())],
      onOpenUrl: (url) => void this.tab?.loadURL(url).catch(() => {}),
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

  public listen(): void {
    const socket = bridgeAddress(app.getPath('userData'));
    const server = this.bridge.listen(socket);
    server.on('error', (err) => console.error('[Chrome bridge]', err));
    app.on('will-quit', () => {
      server.close();
      if (!isWindows) fs.rmSync(socket, { force: true });
    });
  }

  public isConnected(): boolean {
    return this.bridge.connected;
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
    if (mine && usable && mine.url !== here.url) await this.bridge.call('navigate', id, { url: here.url });
    if (old && old.tabId !== id) {
      await old.detach().catch(() => {});
      old.dispose();
    }
    for (let i = 0; i < 25 && !inPlace && usable; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const t = ((await this.bridge.call('tabs')) as Array<{ id: number; status: string }>).find((x) => x.id === id);
      if (!t || t.status === 'complete') break;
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
      case 'pickFile': {
        app.focus({ steal: true });
        const r = await dialog.showOpenDialog({ properties: ['openFile'] });
        return r.canceled ? null : r.filePaths[0];
      }
      case 'readResume':
        return readResume(args[0], await this.loadSettings());
      case 'openDeliverable':
        return shell.openPath(await toolSandbox.resolvePath(args[0]));
      case 'revealDeliverable':
        return shell.showItemInFolder(await toolSandbox.resolvePath(args[0]));
      default:
        throw new Error('Not allowed.');
    }
  }
}

const HOST = 'com.agentbrowser.host';
export const EXTENSION_ID = 'nfjkkadfgcjepfhlipolnhbohjjlmanc';

/** The program to run: an AppImage runs from a new temporary mount each time, so use the AppImage file itself. */
export const appExecutable = () => process.env.APPIMAGE || process.execPath;

/**
 * The launcher the browser runs: a shell script on macOS and Linux, a .cmd file on Windows. The connector
 * script is copied beside it, because an installed app keeps its own copy inside an archive (or, as an
 * AppImage, in a folder that moves on every start).
 */
function writeLauncher(root: string): string {
  const socket = bridgeAddress(app.getPath('userData'));
  const relay = path.join(root, 'host.cjs');
  fs.copyFileSync(path.join(__dirname, '../chrome/host/host.cjs'), relay);
  const launch = app.isPackaged ? [appExecutable(), '--headless'] : [process.execPath, path.join(__dirname, '..'), '--headless'];
  fs.writeFileSync(path.join(root, 'launch.json'), JSON.stringify(launch));
  const hostScript = () => relay;
  const exe = appExecutable();
  // Test copies never start the real app.
  const noLaunch = Boolean(process.env.AGENT_BROWSER_TEST);
  if (isWindows) {
    const script = path.join(root, 'host.cmd');
    // cmd expands %; double it so a path like C:\50%\ survives.
    const v = (s: string) => s.replace(/%/g, '%%');
    fs.writeFileSync(
      script,
      [
        '@echo off',
        `set "AGENT_BROWSER_SOCKET=${v(socket)}"`,
        noLaunch ? 'set "AGENT_BROWSER_NO_LAUNCH=1"' : '',
        'set "ELECTRON_RUN_AS_NODE=1"',
        `"${v(exe)}" "${v(hostScript())}" %*`,
        '',
      ]
        .filter((l, i, a) => l || i === a.length - 1)
        .join('\r\n')
    );
    return script;
  }
  const script = path.join(root, 'host.sh');
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const env = `AGENT_BROWSER_SOCKET=${q(socket)}${noLaunch ? ' AGENT_BROWSER_NO_LAUNCH=1' : ''} ELECTRON_RUN_AS_NODE=1`;
  const appImage = process.env.APPIMAGE;
  fs.writeFileSync(
    script,
    appImage
      ? // An AppImage's own launcher adds --no-sandbox, which the Node mode rejects ("bad option"). So mount the
        // AppImage and run the program inside it directly, for as long as the connector runs.
        [
          '#!/bin/sh',
          `export ${env}`,
          'fifo=$(mktemp -u) && mkfifo "$fifo" || exit 1',
          `${q(appImage)} --appimage-mount > "$fifo" &`,
          'mounter=$!',
          'read -r mountpoint < "$fifo"',
          'rm -f "$fifo"',
          // Foreground, so it keeps the browser's stdin; it exits when the browser closes that.
          `"$mountpoint"/${q(path.basename(process.execPath))} ${q(hostScript())}`,
          'status=$?',
          'kill $mounter 2>/dev/null',
          'exit $status',
          '',
        ].join('\n')
      : `#!/bin/sh\n${env} exec ${q(exe)} ${q(hostScript())}\n`,
    { mode: 0o700 }
  );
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
  const root = path.join(app.getPath('userData'), 'native-host');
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
 * The extension, copied where the person can pick it in "Load unpacked". An installed app's own copy sits
 * inside its install folder (or, as an AppImage, in a folder that moves on every start).
 */
export function prepareExtensionFolder(): string {
  const src = path.join(__dirname, '../chrome/extension').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  const dest = path.join(app.getPath('userData'), 'browser-extension');
  fs.cpSync(src, dest, { recursive: true, force: true });
  return dest;
}

/** True when this browser was connected before, so the connector is refreshed on every start. */
export function hostInstalled(browser: HostBrowser): boolean {
  if (isWindows) return readRegistryDefault(registryKey(browser, HOST)) !== null;
  return fs.existsSync(path.join(browserDataDir(browser), 'NativeMessagingHosts', `${HOST}.json`));
}
