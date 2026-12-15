"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.listEmbeddedModels = listEmbeddedModels;
exports.trimMiddle = trimMiddle;
exports.callEmbeddedLocalModel = callEmbeddedLocalModel;
exports.disposeLocalModels = disposeLocalModels;
const promises_1 = __importDefault(require("node:fs/promises"));
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const modelDiscovery_1 = require("./modelDiscovery");
const loaded = new Map();
const grammarCache = new Map();
let llamaPromise = null;
function importLlama() {
    // Preserve a native ESM import from CommonJS output.
    return Function('return import("node-llama-cpp")')();
}
function getLlamaInstance() {
    if (!llamaPromise) {
        llamaPromise = importLlama()
            .then((m) => m.getLlama())
            .catch((err) => {
            llamaPromise = null;
            throw err;
        });
    }
    return llamaPromise;
}
function modelDirs() {
    return [
        ...(process.env.AGENT_BROWSER_MODELS_DIR ? [process.env.AGENT_BROWSER_MODELS_DIR] : []),
        (0, modelDiscovery_1.dropFolder)((0, env_1.userDataDir)()),
        node_path_1.default.resolve(__dirname, '..', 'models'),
        node_path_1.default.resolve(process.cwd(), 'models'),
    ];
}
async function listEmbeddedModels() {
    const names = new Set();
    for (const dir of modelDirs()) {
        try {
            for (const f of await promises_1.default.readdir(dir))
                if (f.endsWith('.gguf') && !/mmproj/i.test(f))
                    names.add(f);
        }
        catch {
            // Directory missing
        }
    }
    return [...names];
}
async function findLocalModelPath(preferredModel) {
    // Found by model discovery somewhere on this computer (LM Studio, Downloads, ...).
    if (preferredModel && node_path_1.default.isAbsolute(preferredModel) && (await promises_1.default.stat(preferredModel).then((s) => s.isFile(), () => false)))
        return preferredModel;
    let fallback = null;
    for (const dir of modelDirs()) {
        let ggufs;
        try {
            ggufs = (await promises_1.default.readdir(dir)).filter((f) => f.endsWith('.gguf') && !/mmproj/i.test(f)).sort();
        }
        catch {
            continue;
        }
        if (preferredModel) {
            const exact = ggufs.find((f) => f === preferredModel) || ggufs.find((f) => f.includes(preferredModel));
            if (exact)
                return node_path_1.default.join(dir, exact);
        }
        if (!fallback && ggufs[0])
            fallback = node_path_1.default.join(dir, ggufs[0]);
    }
    if (fallback)
        return fallback;
    throw new Error('No .gguf model file was found. Drop one into Tabhaus\'s models folder (Settings > AI & Models > Open models folder), or install Ollama.');
}
async function getLoadedModel(preferredModel) {
    const modelPath = await findLocalModelPath(preferredModel);
    const existing = loaded.get(modelPath);
    if (existing)
        return existing;
    const promise = (async () => {
        const llama = await getLlamaInstance();
        let model = await llama.loadModel({ modelPath });
        let context;
        try {
            context = await model.createContext({ contextSize: 8192 });
        }
        catch {
            await model.dispose().catch(() => { });
            model = await llama.loadModel({ modelPath, gpuLayers: 0 });
            context = await model.createContext({ contextSize: 4096 });
        }
        return {
            llama,
            model,
            context,
            contextSize: context.contextSize ?? 4096,
            modelName: node_path_1.default.basename(modelPath),
            queue: Promise.resolve(),
        };
    })();
    loaded.set(modelPath, promise);
    promise.catch(() => loaded.delete(modelPath));
    return promise;
}
/**
 * Builds a grammar. Note: `{ type: 'object' }` without properties compiles to a grammar that can only
 * emit `{}`, so generic JSON mode must use llama.cpp's own JSON grammar instead.
 */
async function getGrammar(llama, schema) {
    const key = schema ? JSON.stringify(schema) : '__json__';
    const hit = grammarCache.get(key);
    if (hit)
        return hit;
    const grammar = schema
        ? await llama.createGrammarForJsonSchema(schema)
        : await llama.getGrammarFor('json');
    grammarCache.set(key, grammar);
    return grammar;
}
/** Keeps the head and tail of an over-long prompt; instructions live at the ends, page data in the middle. */
function trimMiddle(text, maxChars) {
    if (text.length <= maxChars)
        return text;
    const head = Math.floor(maxChars * 0.65);
    const tail = maxChars - head;
    return `${text.slice(0, head)}\n...[trimmed]...\n${text.slice(text.length - tail)}`;
}
function abortError() {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return err;
}
async function callEmbeddedLocalModel(messages, options = {}) {
    const entry = await getLoadedModel(options.preferredModel);
    const { signal } = options;
    const run = async () => {
        if (signal?.aborted)
            throw abortError();
        const { LlamaChatSession } = await importLlama();
        const toText = (c) => {
            if (typeof c === 'string')
                return c;
            if (c.some((p) => p.type === 'image_url')) {
                throw new Error('The embedded text model cannot read images. Configure a local vision model.');
            }
            return c.map((part) => part.text || '').join('\n');
        };
        const system = messages.filter((m) => m.role === 'system').map((m) => toText(m.content)).join('\n\n');
        let user = messages
            .filter((m) => m.role !== 'system')
            .map((m) => (m.role === 'assistant' ? `[Earlier assistant reply]\n${toText(m.content)}` : toText(m.content)))
            .join('\n\n');
        const maxTokens = options.maxTokens ?? 1024;
        const budget = Math.max(512, entry.contextSize - maxTokens - 160);
        const countTokens = (t) => entry.model.tokenize(t).length;
        const systemTokens = system ? countTokens(system) : 0;
        let userTokens = countTokens(user);
        for (let i = 0; i < 4 && systemTokens + userTokens > budget; i++) {
            const ratio = Math.max(0.1, (budget - systemTokens) / userTokens) * 0.95;
            user = trimMiddle(user, Math.max(400, Math.floor(user.length * ratio)));
            userTokens = countTokens(user);
        }
        const grammar = options.jsonSchema || options.jsonMode
            ? await getGrammar(entry.llama, options.jsonSchema ?? null)
            : undefined;
        // A stalled generation must never block every other sub-agent waiting in the queue.
        const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000);
        const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
        const sequence = entry.context.getSequence();
        try {
            const session = new LlamaChatSession({
                contextSequence: sequence,
                systemPrompt: system || undefined,
            });
            return await session.prompt(user, {
                maxTokens,
                temperature: options.temperature ?? 0.2,
                signal: combined,
                repeatPenalty: grammar ? undefined : { penalty: 1.08, penalizeNewLine: false },
                ...(grammar ? { grammar } : {}),
            });
        }
        catch (err) {
            if (timeout.aborted && !signal?.aborted)
                throw new Error('Local model timed out.');
            throw err;
        }
        finally {
            sequence.dispose();
        }
    };
    const result = entry.queue.then(run, run);
    entry.queue = result.catch(() => { });
    return result;
}
async function disposeLocalModels() {
    const entries = [...loaded.values()];
    loaded.clear();
    grammarCache.clear();
    for (const p of entries) {
        try {
            const e = await p;
            await e.context.dispose();
            await e.model.dispose();
        }
        catch {
            // Already gone
        }
    }
}
