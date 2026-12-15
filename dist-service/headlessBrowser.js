"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.HeadlessTab = void 0;
exports.backgroundProfileDir = backgroundProfileDir;
exports.openBackgroundTab = openBackgroundTab;
exports.withIsolatedPage = withIsolatedPage;
exports.closeHeadless = closeHeadless;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const playwright_1 = require("playwright");
const chromeTab_1 = require("./chromeTab");
const env_1 = require("./env");
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * A browser with no window, for work that happens without the side panel: scheduled tasks while the
 * user's browser is closed, and research reads that must not carry the user's cookies. It is the Edge or
 * Chrome already installed (Playwright drives it), so nothing extra is downloaded.
 */
const UA_HINT = 'Tabhaus scheduled tasks and research need Microsoft Edge or Google Chrome installed.';
/** Which browser to start: TABHAUS_BROWSER (a path), else installed Chrome or Edge, else Playwright's own Chromium. */
async function launchOptions() {
    const forced = process.env.TABHAUS_BROWSER || process.env.AB_BROWSER;
    if (forced)
        return [{ executablePath: forced }];
    const own = (() => {
        try {
            const p = playwright_1.chromium.executablePath();
            return p && node_fs_1.default.existsSync(p) ? [{ executablePath: p }] : [];
        }
        catch {
            return [];
        }
    })();
    return [{ channel: 'chrome' }, { channel: 'msedge' }, ...own];
}
async function firstThatStarts(start) {
    let last;
    for (const o of await launchOptions()) {
        try {
            return await start(o);
        }
        catch (err) {
            last = err;
        }
    }
    throw new Error(`${UA_HINT} (${last instanceof Error ? last.message.split('\n')[0] : String(last)})`);
}
const ARGS = ['--disable-blink-features=AutomationControlled', '--mute-audio', '--no-first-run', '--no-default-browser-check'];
/** A Playwright page as a tab the agent can drive, with the same rules as the extension's tabs. */
class HeadlessTab extends chromeTab_1.CdpTab {
    page;
    session = null;
    constructor(page) {
        super();
        this.page = page;
        this.url = page.url();
        page.on('domcontentloaded', () => {
            this.url = page.url();
            void page.title().then((t) => (this.title = t)).catch(() => { });
            this.emit('dom-ready');
        });
        page.on('load', () => {
            this.loading = false;
            this.url = page.url();
            void page.title().then((t) => (this.title = t)).catch(() => { });
            this.emit('did-stop-loading');
        });
        page.on('framenavigated', (f) => {
            if (f !== page.mainFrame())
                return;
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
            void (accept ? d.accept() : d.dismiss()).catch(() => { });
        });
        // Links that open a new tab stay in this one, as they do in the extension.
        page.on('popup', (p) => {
            void p.waitForURL(/^https?:/, { timeout: 5000 }).then(() => {
                const u = p.url();
                void p.close().catch(() => { });
                void this.loadURL(u);
            }, () => void p.close().catch(() => { }));
        });
    }
    async cdp(name, args) {
        this.session ??= await this.page.context().newCDPSession(this.page);
        return this.session.send(name, args);
    }
    async loadURL(url) {
        this.loading = true;
        this.url = url;
        await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {
            this.loading = false;
            this.emit('did-fail-load');
        });
        this.url = this.page.url();
    }
    async close() {
        await this.page.close().catch(() => { });
    }
}
exports.HeadlessTab = HeadlessTab;
// ---------------------------------------------------------------------------
// Scheduled tasks: one profile of their own, kept between runs (sign-ins made there stay)
// ---------------------------------------------------------------------------
let background = null;
function backgroundProfileDir() {
    return node_path_1.default.join((0, env_1.userDataDir)(), 'playwright-profile-background');
}
async function backgroundContext() {
    background ??= firstThatStarts((o) => playwright_1.chromium.launchPersistentContext(backgroundProfileDir(), {
        ...o,
        headless: process.env.TABHAUS_HEADED !== '1',
        viewport: { width: 1280, height: 900 },
        args: ARGS,
        acceptDownloads: false,
    })).then((ctx) => {
        ctx.on('close', () => (background = null));
        return ctx;
    }, (err) => {
        background = null;
        throw err;
    });
    return background;
}
/** A new tab in the background profile. Close it when done; the browser closes with its last tab. */
async function openBackgroundTab(url = 'about:blank') {
    const ctx = await backgroundContext();
    const page = await ctx.newPage();
    const tab = new HeadlessTab(page);
    page.on('close', () => {
        setTimeout(() => {
            if (ctx.pages().length === 0)
                void ctx.close().catch(() => { });
        }, 30_000);
    });
    if (url !== 'about:blank')
        await tab.loadURL(url);
    return tab;
}
// ---------------------------------------------------------------------------
// Research reads: a fresh, cookie-less context for each page
// ---------------------------------------------------------------------------
let isolated = null;
let isolatedUsers = 0;
let isolatedIdle = null;
async function isolatedBrowser() {
    isolated ??= firstThatStarts((o) => playwright_1.chromium.launch({ ...o, headless: true, args: ARGS })).then((b) => {
        b.on('disconnected', () => (isolated = null));
        return b;
    }, (err) => {
        isolated = null;
        throw err;
    });
    return isolated;
}
/**
 * Runs `fn` with a page that has none of the user's cookies or sign-ins, no images, no permissions and
 * no downloads, then throws the page and its cookies away.
 */
async function withIsolatedPage(userAgent, fn) {
    isolatedUsers++;
    if (isolatedIdle)
        clearTimeout(isolatedIdle);
    let ctx = null;
    try {
        const browser = await isolatedBrowser();
        ctx = await browser.newContext({ userAgent, viewport: { width: 1200, height: 900 }, acceptDownloads: false, permissions: [] });
        await ctx.route('**/*', (route) => (['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue()));
        const tab = new HeadlessTab(await ctx.newPage());
        return await fn(tab);
    }
    finally {
        await ctx?.close().catch(() => { });
        if (--isolatedUsers === 0) {
            isolatedIdle = setTimeout(() => {
                const b = isolated;
                isolated = null;
                void b?.then((x) => x.close()).catch(() => { });
            }, 60_000);
        }
    }
}
/** Closes every headless browser (quitting). */
async function closeHeadless() {
    const b = background;
    background = null;
    const i = isolated;
    isolated = null;
    await Promise.allSettled([b?.then((c) => c.close()), i?.then((x) => x.close())]);
}
