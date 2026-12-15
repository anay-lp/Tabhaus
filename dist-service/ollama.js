"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pullState = exports.OLLAMA_CONTEXT = exports.isOllamaUrl = void 0;
exports.ensureOllama = ensureOllama;
exports.stopOllama = stopOllama;
exports.cancelPull = cancelPull;
exports.pullModel = pullModel;
const node_child_process_1 = require("node:child_process");
const platform_1 = require("./platform");
let child = null;
let starting = null;
const alive = () => fetch('http://localhost:11434/api/version', { signal: AbortSignal.timeout(800) }).then((r) => r.ok, () => false);
const isOllamaUrl = (baseUrl) => /^https?:\/\/(localhost|127\.0\.0\.1):11434\b/.test(baseUrl.trim());
exports.isOllamaUrl = isOllamaUrl;
/** The context Tabhaus asks Ollama for, whoever started it. */
exports.OLLAMA_CONTEXT = 16384;
/** Starts Ollama when the app needs it and nobody else is running it. It stops with the app. */
function ensureOllama(baseUrl) {
    if (!(0, exports.isOllamaUrl)(baseUrl))
        return Promise.resolve(true);
    starting ??= (async () => {
        if (await alive())
            return true;
        const bin = (0, platform_1.ollamaBinary)();
        if (!bin)
            return false;
        child = (0, node_child_process_1.spawn)(bin, ['serve'], {
            stdio: 'ignore',
            windowsHide: true,
            env: {
                ...process.env,
                OLLAMA_HOST: '127.0.0.1:11434',
                OLLAMA_CONTEXT_LENGTH: String(exports.OLLAMA_CONTEXT),
                OLLAMA_FLASH_ATTENTION: '1',
                OLLAMA_KV_CACHE_TYPE: 'q8_0',
                OLLAMA_MAX_LOADED_MODELS: '1', // two large models do not fit in memory together
                OLLAMA_NUM_PARALLEL: '1',
                // Sign-ins and approvals often take longer than the 5 minute default; reloading 14 GB costs half a minute.
                OLLAMA_KEEP_ALIVE: '30m',
            },
        });
        child.on('exit', () => (child = null));
        child.on('error', () => (child = null));
        for (let i = 0; i < 40; i++) {
            if (await alive())
                return true;
            await new Promise((r) => setTimeout(r, 250));
        }
        return false;
    })().finally(() => (starting = null));
    return starting;
}
function stopOllama() {
    child?.kill();
}
let pull = null;
let pullAbort = null;
const pullState = () => pull;
exports.pullState = pullState;
function cancelPull() {
    pullAbort?.abort();
}
/** Downloads a model through Ollama's API, starting Ollama first if it is installed but not running. */
async function pullModel(tag) {
    if (pull?.status === 'pulling')
        return pull;
    pull = { tag, status: 'pulling', detail: 'Starting Ollama', completed: 0, total: 0 };
    const state = pull;
    pullAbort = new AbortController();
    void (async () => {
        try {
            if (!(await ensureOllama('http://localhost:11434')))
                throw new Error('Ollama is not installed or did not start.');
            state.detail = 'Connecting';
            const res = await fetch('http://localhost:11434/api/pull', { method: 'POST', body: JSON.stringify({ model: tag, stream: true }), signal: pullAbort.signal });
            if (!res.ok || !res.body)
                throw new Error(`Ollama answered ${res.status}.`);
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = '';
            for (;;) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                buf += decoder.decode(value, { stream: true });
                let nl;
                while ((nl = buf.indexOf('\n')) >= 0) {
                    const line = buf.slice(0, nl).trim();
                    buf = buf.slice(nl + 1);
                    if (!line)
                        continue;
                    const msg = JSON.parse(line);
                    if (msg.error)
                        throw new Error(msg.error);
                    state.detail = msg.status ?? state.detail;
                    // Each layer reports its own progress; the big one is the model itself.
                    if (msg.total && msg.total >= state.total) {
                        state.total = msg.total;
                        state.completed = msg.completed ?? 0;
                    }
                    if (msg.status === 'success')
                        state.status = 'done';
                }
            }
            if (state.status !== 'done')
                throw new Error('The download stopped before it finished.');
        }
        catch (e) {
            state.status = 'error';
            state.error = e.name === 'AbortError' ? 'Download cancelled.' : e.message;
        }
    })();
    return state;
}
