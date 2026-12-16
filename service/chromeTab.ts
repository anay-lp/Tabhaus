import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import { PageImage } from './pageImage';
import type { WebContents } from './webContents';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Talks to the extension in the user's real Chrome through a socket only this user can open. */
export class ChromeBridge extends EventEmitter {
  private sock: net.Socket | null = null;
  private seq = 0;

  /** True while the extension's connector is attached. */
  public get connected(): boolean {
    return Boolean(this.sock);
  }
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  /** Answers control commands from another copy of Tabhaus on this computer. */
  public onControl?: (command: string, message: any) => unknown;

  public listen(path: string): net.Server {
    const pipe = process.platform === 'win32';
    // A Windows named pipe is not a file and vanishes with its server.
    if (!pipe) fs.rmSync(path, { force: true });
    const server = net.createServer((s) => {
      // A connection is the extension's only once it says something that is not a control command
      // (a second copy of Tabhaus checking whether one is running, or asking it to show setup).
      let adopted = false;
      const adopt = () => {
        adopted = true;
        this.sock?.destroy();
        this.sock = s;
        s.write(`${JSON.stringify({ event: 'ready' })}\n`);
      };
      let text = '';
      s.setEncoding('utf8');
      s.on('data', (d: string) => {
        text += d;
        for (let i; (i = text.indexOf('\n')) >= 0; text = text.slice(i + 1)) {
          let m: any;
          try {
            m = JSON.parse(text.slice(0, i));
          } catch (err) {
            console.error('[Chrome bridge]', err);
            continue;
          }
          if (!adopted && typeof m?.control === 'string') {
            Promise.resolve(this.onControl?.(m.control, m))
              .then((r) => s.end(`${JSON.stringify({ control: m.control, result: r ?? null })}\n`))
              .catch((err) => s.end(`${JSON.stringify({ control: m.control, error: String(err) })}\n`));
            return;
          }
          if (!adopted) adopt();
          try {
            this.receive(m);
          } catch (err) {
            console.error('[Chrome bridge]', err);
          }
        }
      });
      s.on('error', () => {});
      s.on('close', () => {
        if (this.sock !== s) return;
        this.sock = null;
        for (const w of this.waiting.values()) w.reject(new Error('Chrome disconnected.'));
        this.waiting.clear();
        this.emit('gone');
      });
    });
    server.listen(path, () => {
      if (!pipe) fs.chmodSync(path, 0o600);
    });
    return server;
  }

  private receive(m: any): void {
    if (m.event) {
      this.emit(m.event, m);
      return;
    }
    const w = this.waiting.get(m.id);
    this.waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error));
    else w?.resolve(m.result);
  }

  public notify(event: string, body: object): void {
    this.sock?.write(`${JSON.stringify({ event, ...body })}\n`);
  }

  /** A frozen page or a restarted extension never answers; nothing waits on it forever. */
  public call(method: string, tabId?: number, params?: unknown, timeoutMs = 30_000): Promise<any> {
    const s = this.sock;
    if (!s) return Promise.reject(new Error('Chrome is not connected.'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`The browser did not answer "${method}" in time.`));
      }, timeoutMs);
      const done = <T,>(f: (v: T) => void) => (v: T) => {
        clearTimeout(t);
        f(v);
      };
      this.waiting.set(id, { resolve: done(resolve), reject: done(reject) });
      s.write(`${JSON.stringify({ id, method, tabId, params })}\n`);
    });
  }
}

const KEYS: Record<string, [key: string, code: string, vk: number]> = {
  Return: ['Enter', 'Enter', 13], Up: ['ArrowUp', 'ArrowUp', 38], Down: ['ArrowDown', 'ArrowDown', 40],
  Left: ['ArrowLeft', 'ArrowLeft', 37], Right: ['ArrowRight', 'ArrowRight', 39], Space: [' ', 'Space', 32],
};

/**
 * A tab driven through the Chrome DevTools Protocol: the part of a browser tab the agent uses.
 * Subclasses say how commands reach the browser (the extension, or the headless browser).
 */
export abstract class CdpTab extends EventEmitter implements WebContents {
  protected gone = false;
  protected loading = false;
  protected url = '';
  protected title = '';
  private dialog: string | null = null;

  protected abstract cdp(name: string, args?: unknown): Promise<any>;
  public abstract loadURL(url: string): Promise<void>;

  protected noteDialog(kind: string, message: string, accepted: boolean): void {
    this.dialog = `(${kind}) "${message}" and it was ${accepted ? 'closed with OK' : 'cancelled'}.`;
  }

  /** The pop-up the browser answered since the last look, if any. */
  public takeDialog(): string | null {
    const d = this.dialog;
    this.dialog = null;
    return d;
  }

  public isDestroyed = () => this.gone;
  public isLoading = () => this.loading;
  public getURL = () => this.url;
  public getTitle = () => this.title;
  public getZoomFactor = () => 1;
  public focus(): void {}

  public async executeJavaScript(code: string): Promise<unknown> {
    const r = await this.cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value;
  }

  public insertText = (text: string): Promise<void> => this.cdp('Input.insertText', { text });

  public sendInputEvent(e: any): void {
    const mouse: Record<string, string> = { mouseMove: 'mouseMoved', mouseDown: 'mousePressed', mouseUp: 'mouseReleased' };
    if (mouse[e.type]) {
      const button = e.type === 'mouseMove' ? 'none' : 'left';
      void this.cdp('Input.dispatchMouseEvent', { type: mouse[e.type], x: e.x, y: e.y, button, clickCount: e.clickCount ?? 0 }).catch(() => {});
      return;
    }
    const [key, code, vk] = KEYS[e.keyCode] ?? [e.keyCode, '', 0];
    if (e.type === 'char') {
      void this.cdp('Input.dispatchKeyEvent', { type: 'char', text: key === 'Enter' ? '\r' : key }).catch(() => {});
      return;
    }
    void this.cdp('Input.dispatchKeyEvent', { type: e.type === 'keyDown' ? 'rawKeyDown' : 'keyUp', key, code, windowsVirtualKeyCode: vk }).catch(() => {});
  }

  public async capturePage(): Promise<PageImage> {
    const r = await this.cdp('Page.captureScreenshot', { format: 'png' });
    return PageImage.fromPng(Buffer.from(r.data, 'base64'));
  }

  public readonly debugger = {
    isAttached: () => true,
    attach: () => {},
    detach: () => {},
    sendCommand: (name: string, args?: unknown) => this.cdp(name, args),
  };
}

/** A real tab in the user's Edge or Chrome, driven through the extension's debugger connection. */
export class ChromeTab extends CdpTab {
  constructor(private readonly bridge: ChromeBridge, public readonly tabId: number) {
    super();
    bridge.on('tab', this.onTab);
    bridge.on('removed', this.onRemoved);
    bridge.on('gone', this.onGone);
    bridge.on('dialog', this.onDialog);
  }

  private onRemoved = (m: any) => {
    if (m.tabId === this.tabId) this.gone = true;
  };
  private onGone = () => {
    this.gone = true;
  };
  private onDialog = (m: any) => {
    if (m.tabId === this.tabId) this.noteDialog(m.kind, m.message, m.accepted);
  };
  private onTab = (m: any) => {
    if (m.tabId !== this.tabId) return;
    this.url = m.url;
    this.title = m.title;
    this.loading = m.status === 'loading';
    if (m.loaded) {
      this.emit('dom-ready');
      this.emit('did-stop-loading');
    }
  };

  public dispose(): void {
    this.bridge.off('tab', this.onTab);
    this.bridge.off('removed', this.onRemoved);
    this.bridge.off('gone', this.onGone);
    this.bridge.off('dialog', this.onDialog);
  }

  public asWebContents(): WebContents {
    return this;
  }

  public async attach(): Promise<void> {
    await this.bridge.call('attach', this.tabId);
    const me = (await this.bridge.call('tabs')).find((t: any) => t.id === this.tabId);
    this.url = me?.url ?? '';
    this.title = me?.title ?? '';
  }

  public detach = () => this.bridge.call('detach', this.tabId);
  protected cdp = (name: string, args?: unknown) => this.bridge.call('cdp', this.tabId, { name, args });

  public loadURL(url: string): Promise<void> {
    this.loading = true;
    this.url = url;
    return this.bridge.call('navigate', this.tabId, { url });
  }

  /** Closes the tab: only for a tab the agent opened itself. */
  public close = () => this.bridge.call('close', this.tabId);
}
