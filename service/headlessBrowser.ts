import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import { CdpTab } from './chromeTab';
import { userDataDir } from './env';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A browser with no window, for work that happens without the side panel: scheduled tasks while the
 * user's browser is closed, and research reads that must not carry the user's cookies. It is the Edge or
 * Chrome already installed (Playwright drives it), so nothing extra is downloaded.
 */

const UA_HINT = 'Tabhaus scheduled tasks and research need Microsoft Edge or Google Chrome installed.';

/** Which browser to start: TABHAUS_BROWSER (a path), else installed Chrome or Edge, else Playwright's own Chromium. */
async function launchOptions(): Promise<Array<{ channel?: string; executablePath?: string }>> {
  const forced = process.env.TABHAUS_BROWSER || process.env.AB_BROWSER;
  if (forced) return [{ executablePath: forced }];
  const own = (() => {
    try {
      const p = chromium.executablePath();
      return p && fs.existsSync(p) ? [{ executablePath: p }] : [];
    } catch {
      return [];
    }
  })();
  return [{ channel: 'chrome' }, { channel: 'msedge' }, ...own];
}

async function firstThatStarts<T>(start: (o: { channel?: string; executablePath?: string }) => Promise<T>): Promise<T> {
  let last: unknown;
  for (const o of await launchOptions()) {
    try {
      return await start(o);
    } catch (err) {
      last = err;
    }
  }
  throw new Error(`${UA_HINT} (${last instanceof Error ? last.message.split('\n')[0] : String(last)})`);
}

const ARGS = ['--disable-blink-features=AutomationControlled', '--mute-audio', '--no-first-run', '--no-default-browser-check'];

/** A Playwright page as a tab the agent can drive, with the same rules as the extension's tabs. */
export class HeadlessTab extends CdpTab {
  private session: CDPSession | null = null;

  constructor(public readonly page: Page) {
    super();
    this.url = page.url();
    page.on('domcontentloaded', () => {
      this.url = page.url();
      void page.title().then((t) => (this.title = t)).catch(() => {});
      this.emit('dom-ready');
    });
    page.on('load', () => {
      this.loading = false;
      this.url = page.url();
      void page.title().then((t) => (this.title = t)).catch(() => {});
      this.emit('did-stop-loading');
    });
    page.on('framenavigated', (f) => {
      if (f !== page.mainFrame()) return;
      this.url = f.url();
      this.emit('did-navigate');
    });
    page.on('close', () => {
      this.gone = true;
      this.emit('destroyed');
    });
    // An alert only needs OK; a confirm or prompt is a question for a person, so it is always cancelled.
    page.on('dialog', (d) => {
      const accept = d.type() === 'alert' || d.type() === 'beforeunload';
      this.noteDialog(d.type(), d.message().slice(0, 300), accept);
      void (accept ? d.accept() : d.dismiss()).catch(() => {});
    });
    // Links that open a new tab stay in this one, as they do in the extension.
    page.on('popup', (p) => {
      void p.waitForURL(/^https?:/, { timeout: 5000 }).then(
        () => {
          const u = p.url();
          void p.close().catch(() => {});
          void this.loadURL(u);
        },
        () => void p.close().catch(() => {})
      );
    });
  }

  protected async cdp(name: string, args?: unknown): Promise<any> {
    this.session ??= await this.page.context().newCDPSession(this.page);
    return this.session.send(name as any, args as any);
  }

  public async loadURL(url: string): Promise<void> {
    this.loading = true;
    this.url = url;
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {
      this.loading = false;
      this.emit('did-fail-load');
    });
    this.url = this.page.url();
  }

  public async close(): Promise<void> {
    await this.page.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Scheduled tasks: one profile of their own, kept between runs (sign-ins made there stay)
// ---------------------------------------------------------------------------

let background: Promise<BrowserContext> | null = null;

export function backgroundProfileDir(): string {
  return path.join(userDataDir(), 'playwright-profile-background');
}

async function backgroundContext(): Promise<BrowserContext> {
  background ??= firstThatStarts((o) =>
    chromium.launchPersistentContext(backgroundProfileDir(), {
      ...o,
      headless: process.env.TABHAUS_HEADED !== '1',
      viewport: { width: 1280, height: 900 },
      args: ARGS,
      acceptDownloads: false,
    })
  ).then(
    (ctx) => {
      ctx.on('close', () => (background = null));
      return ctx;
    },
    (err) => {
      background = null;
      throw err;
    }
  );
  return background;
}

/** A new tab in the background profile. Close it when done; the browser closes with its last tab. */
export async function openBackgroundTab(url = 'about:blank'): Promise<HeadlessTab> {
  const ctx = await backgroundContext();
  const page = await ctx.newPage();
  const tab = new HeadlessTab(page);
  page.on('close', () => {
    setTimeout(() => {
      if (ctx.pages().length === 0) void ctx.close().catch(() => {});
    }, 30_000);
  });
  if (url !== 'about:blank') await tab.loadURL(url);
  return tab;
}

// ---------------------------------------------------------------------------
// Research reads: a fresh, cookie-less context for each page
// ---------------------------------------------------------------------------

// Temporary storefront sessions share a retailer's locale and fulfillment
// selection only within one research task. Every read still navigates afresh.
interface StoreVisit {
  context: Promise<BrowserContext>;
  queue: Promise<void>;
}
interface ShoppingSession {
  browser?: Promise<Browser>;
  stores: Map<string,StoreVisit>;
}
const shopping=new AsyncLocalStorage<ShoppingSession>();

export async function withShoppingSession<T>(run:()=>Promise<T>):Promise<T> {
  const session:ShoppingSession={stores:new Map()};
  try {
    return await shopping.run(session,run);
  } finally {
    await session.browser?.then(b=>b.close()).catch(()=>{});
  }
}

export async function withStorePage<T>(url:string,signal:AbortSignal,read:(tab:HeadlessTab)=>Promise<T>):Promise<T> {
  const session=shopping.getStore();
  if (!session) return withIsolatedPage(undefined,read);
  const origin=new URL(url).origin;
  let visit=session.stores.get(origin);
  if (!visit) {
    const visible=process.env.TABHAUS_SHOW_RESEARCH==='1' ||
      (process.platform==='darwin' && !process.env.CI && process.env.TABHAUS_SHOW_RESEARCH!=='0');
    session.browser ??= firstThatStarts(o=>chromium.launch({...o,headless:!visible}));
    const context=session.browser.then(b=>b.newContext({acceptDownloads:false,permissions:[],viewport:{width:1200,height:900},serviceWorkers:'block'}));
    visit={context,queue:Promise.resolve()};
    session.stores.set(origin,visit);
  }
  const {context,queue}=visit;
  const result=queue.then(async()=>{
    signal.throwIfAborted();
    const ctx=await context;
    const page=await ctx.newPage();
    try {
      signal.throwIfAborted();
      const result=await read(new HeadlessTab(page));
      // Let the storefront finish initializing the locale and shipping session
      // before the next navigation closes this document.
      if (!signal.aborted && !page.isClosed()) {
        await page.waitForLoadState('load',{timeout:3000}).catch(()=>{});
      }
      return result;
    } finally {
      await page.close().catch(()=>{});
    }
  });
  visit.queue=result.then(()=>{},()=>{});
  return result;
}

let isolated: Promise<Browser> | null = null;
let isolatedUsers = 0;
let isolatedIdle: NodeJS.Timeout | null = null;

async function isolatedBrowser(): Promise<Browser> {
  const visible=process.env.TABHAUS_SHOW_RESEARCH==='1';
  isolated ??= firstThatStarts((o) => chromium.launch({ ...o, headless: !visible, args: visible ? [] : ARGS })).then(
    (b) => {
      b.on('disconnected', () => (isolated = null));
      return b;
    },
    (err) => {
      isolated = null;
      throw err;
    }
  );
  return isolated;
}

/**
 * Runs `fn` with a page that has none of the user's cookies or sign-ins, no permissions and
 * no downloads, then throws the page and its cookies away.
 */
export async function withIsolatedPage<T>(userAgent: string | undefined, fn: (tab: HeadlessTab) => Promise<T>): Promise<T> {
  isolatedUsers++;
  if (isolatedIdle) clearTimeout(isolatedIdle);
  let ctx: BrowserContext | null = null;
  try {
    const browser = await isolatedBrowser();
    ctx = await browser.newContext({ userAgent, viewport: { width: 1200, height: 900 }, acceptDownloads: false, permissions: [] });
    // A storefront may need normal resource loading to finish rendering its purchase panel.
    if (userAgent) await ctx.route('**/*', (route) => (['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue()));
    const tab = new HeadlessTab(await ctx.newPage());
    return await fn(tab);
  } finally {
    await ctx?.close().catch(() => {});
    if (--isolatedUsers === 0) {
      isolatedIdle = setTimeout(() => {
        const b = isolated;
        isolated = null;
        void b?.then((x) => x.close()).catch(() => {});
      }, 60_000);
    }
  }
}

/** Closes every headless browser (quitting). */
export async function closeHeadless(): Promise<void> {
  if (isolatedIdle) clearTimeout(isolatedIdle);
  isolatedIdle=null;
  const b = background;
  background = null;
  const i = isolated;
  isolated = null;
  await Promise.allSettled([b?.then((c) => c.close()), i?.then((x) => x.close())]);
}
