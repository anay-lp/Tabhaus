"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChromeTab = exports.CdpTab = exports.ChromeBridge = void 0;
const node_events_1 = require("node:events");
const node_fs_1 = __importDefault(require("node:fs"));
const node_net_1 = __importDefault(require("node:net"));
const pageImage_1 = require("./pageImage");
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Talks to the extension in the user's real Chrome through a socket only this user can open. */
class ChromeBridge extends node_events_1.EventEmitter {
    sock = null;
    seq = 0;
    /** True while the extension's connector is attached. */
    get connected() {
        return Boolean(this.sock);
    }
    waiting = new Map();
    /** Answers control commands from another copy of Tabhaus on this computer. */
    onControl;
    listen(path) {
        const pipe = process.platform === 'win32';
        // A Windows named pipe is not a file and vanishes with its server.
        if (!pipe)
            node_fs_1.default.rmSync(path, { force: true });
        const server = node_net_1.default.createServer((s) => {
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
            s.on('data', (d) => {
                text += d;
                for (let i; (i = text.indexOf('\n')) >= 0; text = text.slice(i + 1)) {
                    let m;
                    try {
                        m = JSON.parse(text.slice(0, i));
                    }
                    catch (err) {
                        console.error('[Chrome bridge]', err);
                        continue;
                    }
                    if (!adopted && typeof m?.control === 'string') {
                        Promise.resolve(this.onControl?.(m.control, m))
                            .then((r) => s.end(`${JSON.stringify({ control: m.control, result: r ?? null })}\n`))
                            .catch((err) => s.end(`${JSON.stringify({ control: m.control, error: String(err) })}\n`));
                        return;
                    }
                    if (!adopted)
                        adopt();
                    try {
                        this.receive(m);
                    }
                    catch (err) {
                        console.error('[Chrome bridge]', err);
                    }
                }
            });
            s.on('error', () => { });
            s.on('close', () => {
                if (this.sock !== s)
                    return;
                this.sock = null;
                for (const w of this.waiting.values())
                    w.reject(new Error('Chrome disconnected.'));
                this.waiting.clear();
                this.emit('gone');
            });
        });
        server.listen(path, () => {
            if (!pipe)
                node_fs_1.default.chmodSync(path, 0o600);
        });
        return server;
    }
    receive(m) {
        if (m.event) {
            this.emit(m.event, m);
            return;
        }
        const w = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error)
            w?.reject(new Error(m.error));
        else
            w?.resolve(m.result);
    }
    notify(event, body) {
        this.sock?.write(`${JSON.stringify({ event, ...body })}\n`);
    }
    /** A frozen page or a restarted extension never answers; nothing waits on it forever. */
    call(method, tabId, params, timeoutMs = 30_000) {
        const s = this.sock;
        if (!s)
            return Promise.reject(new Error('Chrome is not connected.'));
        const id = ++this.seq;
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => {
                this.waiting.delete(id);
                reject(new Error(`The browser did not answer "${method}" in time.`));
            }, timeoutMs);
            const done = (f) => (v) => {
                clearTimeout(t);
                f(v);
            };
            this.waiting.set(id, { resolve: done(resolve), reject: done(reject) });
            s.write(`${JSON.stringify({ id, method, tabId, params })}\n`);
        });
    }
}
exports.ChromeBridge = ChromeBridge;
const KEYS = {
    Return: ['Enter', 'Enter', 13], Up: ['ArrowUp', 'ArrowUp', 38], Down: ['ArrowDown', 'ArrowDown', 40],
    Left: ['ArrowLeft', 'ArrowLeft', 37], Right: ['ArrowRight', 'ArrowRight', 39], Space: [' ', 'Space', 32],
};
/**
 * A tab driven through the Chrome DevTools Protocol: the part of a browser tab the agent uses.
 * Subclasses say how commands reach the browser (the extension, or the headless browser).
 */
class CdpTab extends node_events_1.EventEmitter {
    gone = false;
    loading = false;
    url = '';
    title = '';
    dialog = null;
    noteDialog(kind, message, accepted) {
        this.dialog = `(${kind}) "${message}" and it was ${accepted ? 'closed with OK' : 'cancelled'}.`;
    }
    /** The pop-up the browser answered since the last look, if any. */
    takeDialog() {
        const d = this.dialog;
        this.dialog = null;
        return d;
    }
    isDestroyed = () => this.gone;
    isLoading = () => this.loading;
    getURL = () => this.url;
    getTitle = () => this.title;
    getZoomFactor = () => 1;
    focus() { }
    async executeJavaScript(code) {
        const r = await this.cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails)
            throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result?.value;
    }
    insertText = (text) => this.cdp('Input.insertText', { text });
    sendInputEvent(e) {
        const mouse = { mouseMove: 'mouseMoved', mouseDown: 'mousePressed', mouseUp: 'mouseReleased' };
        if (mouse[e.type]) {
            const button = e.type === 'mouseMove' ? 'none' : 'left';
            void this.cdp('Input.dispatchMouseEvent', { type: mouse[e.type], x: e.x, y: e.y, button, clickCount: e.clickCount ?? 0 }).catch(() => { });
            return;
        }
        const [key, code, vk] = KEYS[e.keyCode] ?? [e.keyCode, '', 0];
        if (e.type === 'char') {
            void this.cdp('Input.dispatchKeyEvent', { type: 'char', text: key === 'Enter' ? '\r' : key }).catch(() => { });
            return;
        }
        void this.cdp('Input.dispatchKeyEvent', { type: e.type === 'keyDown' ? 'rawKeyDown' : 'keyUp', key, code, windowsVirtualKeyCode: vk }).catch(() => { });
    }
    async capturePage() {
        const r = await this.cdp('Page.captureScreenshot', { format: 'png' });
        return pageImage_1.PageImage.fromPng(Buffer.from(r.data, 'base64'));
    }
    debugger = {
        isAttached: () => true,
        attach: () => { },
        detach: () => { },
        sendCommand: (name, args) => this.cdp(name, args),
    };
}
exports.CdpTab = CdpTab;
/** A real tab in the user's Edge or Chrome, driven through the extension's debugger connection. */
class ChromeTab extends CdpTab {
    bridge;
    tabId;
    constructor(bridge, tabId) {
        super();
        this.bridge = bridge;
        this.tabId = tabId;
        bridge.on('tab', this.onTab);
        bridge.on('removed', this.onRemoved);
        bridge.on('gone', this.onGone);
        bridge.on('dialog', this.onDialog);
    }
    onRemoved = (m) => {
        if (m.tabId === this.tabId)
            this.gone = true;
    };
    onGone = () => {
        this.gone = true;
    };
    onDialog = (m) => {
        if (m.tabId === this.tabId)
            this.noteDialog(m.kind, m.message, m.accepted);
    };
    onTab = (m) => {
        if (m.tabId !== this.tabId)
            return;
        this.url = m.url;
        this.title = m.title;
        this.loading = m.status === 'loading';
        if (m.loaded) {
            this.emit('dom-ready');
            this.emit('did-stop-loading');
        }
    };
    dispose() {
        this.bridge.off('tab', this.onTab);
        this.bridge.off('removed', this.onRemoved);
        this.bridge.off('gone', this.onGone);
        this.bridge.off('dialog', this.onDialog);
    }
    asWebContents() {
        return this;
    }
    async attach() {
        await this.bridge.call('attach', this.tabId);
        const me = (await this.bridge.call('tabs')).find((t) => t.id === this.tabId);
        this.url = me?.url ?? '';
        this.title = me?.title ?? '';
    }
    detach = () => this.bridge.call('detach', this.tabId);
    cdp = (name, args) => this.bridge.call('cdp', this.tabId, { name, args });
    loadURL(url) {
        this.loading = true;
        this.url = url;
        return this.bridge.call('navigate', this.tabId, { url });
    }
    /** Closes the tab: only for a tab the agent opened itself. */
    close = () => this.bridge.call('close', this.tabId);
}
exports.ChromeTab = ChromeTab;
