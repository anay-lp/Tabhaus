import type { PageImage } from './pageImage';

export type TabEvent = 'dom-ready' | 'did-stop-loading' | 'did-fail-load' | 'did-navigate' | 'destroyed';

/**
 * One browser tab, as the agent drives it. The extension's tabs (chromeTab.ts) and the headless browser's
 * pages (headlessBrowser.ts) both provide it. The shape follows what the agent was written against.
 */
export interface WebContents {
  isDestroyed(): boolean;
  isLoading(): boolean;
  getURL(): string;
  getTitle(): string;
  getZoomFactor(): number;
  focus(): void;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string): Promise<unknown>;
  insertText(text: string): Promise<void>;
  sendInputEvent(e: { type: string; x?: number; y?: number; keyCode?: string; clickCount?: number; button?: string; modifiers?: string[] }): void;
  capturePage(): Promise<PageImage>;
  readonly debugger: {
    isAttached(): boolean;
    attach(version?: string): void;
    detach(): void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sendCommand(name: string, args?: unknown): Promise<any>;
  };
  on(event: TabEvent, fn: (...args: unknown[]) => void): this;
  once(event: TabEvent, fn: (...args: unknown[]) => void): this;
  removeListener(event: string, fn: (...args: unknown[]) => void): this;
  /** The pop-up the browser answered for the page since the last look, if any. */
  takeDialog?(): string | null;
}
