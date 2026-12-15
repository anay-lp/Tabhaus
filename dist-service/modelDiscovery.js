"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.dropFolder = dropFolder;
exports.ensureDropFolder = ensureDropFolder;
exports.ggufLocations = ggufLocations;
exports.findGgufs = findGgufs;
exports.findOllamaModels = findOllamaModels;
exports.discoverModels = discoverModels;
exports.pickBestModel = pickBestModel;
exports.memoryBudgetB = memoryBudgetB;
const promises_1 = __importDefault(require("node:fs/promises"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const MIN_GGUF_BYTES = 50_000_000; // smaller files are tokenizers, adapters or test fixtures
const SKIP_GGUF = /mmproj|embed|bge-|rerank|whisper|vocab|lora/i;
/** Tabhaus's "drop your model here" folder. */
function dropFolder(userData) {
    return node_path_1.default.join(userData, 'models');
}
async function ensureDropFolder(userData) {
    const dir = dropFolder(userData);
    await promises_1.default.mkdir(dir, { recursive: true });
    const readme = node_path_1.default.join(dir, 'PUT MODELS HERE.txt');
    await promises_1.default
        .writeFile(readme, 'Drop a .gguf model file into this folder and Tabhaus will use it automatically.\n\n' +
        'Not sure which model? The Tabhaus setup window suggests models that fit this computer, with download links.\n' +
        'You can also download GGUF models from huggingface.co (search for "GGUF"). A 4-bit model of 4 to 12 billion\n' +
        'parameters is a good start for most computers. If you use Ollama or LM Studio, you do not need this folder:\n' +
        'Tabhaus finds their models by itself.\n', { flag: 'wx' })
        .catch(() => { });
    return dir;
}
/** Folders worth searching for GGUF files, with a label and how deep to look. */
function ggufLocations(userData, home = node_os_1.default.homedir(), platform = process.platform, env = process.env) {
    const local = env.LOCALAPPDATA || node_path_1.default.join(home, 'AppData', 'Local');
    const roaming = env.APPDATA || node_path_1.default.join(home, 'AppData', 'Roaming');
    const support = node_path_1.default.join(home, 'Library', 'Application Support');
    const share = env.XDG_DATA_HOME || node_path_1.default.join(home, '.local', 'share');
    const cache = env.XDG_CACHE_HOME || node_path_1.default.join(home, '.cache');
    const list = [
        [dropFolder(userData), 'Tabhaus models folder', 3],
        [node_path_1.default.resolve(__dirname, '..', 'models'), 'Tabhaus models folder', 2],
        [node_path_1.default.join(home, '.lmstudio', 'models'), 'LM Studio', 4],
        [node_path_1.default.join(cache, 'lm-studio', 'models'), 'LM Studio', 4],
        [node_path_1.default.join(env.HF_HOME || node_path_1.default.join(cache, 'huggingface'), 'hub'), 'Hugging Face', 5],
        [node_path_1.default.join(home, 'jan', 'models'), 'Jan', 4],
        [node_path_1.default.join(home, 'Downloads'), 'Downloads', 2],
        [node_path_1.default.join(home, 'models'), 'models folder', 3],
    ];
    if (env.AGENT_BROWSER_MODELS_DIR)
        list.unshift([env.AGENT_BROWSER_MODELS_DIR, 'Tabhaus models folder', 3]);
    if (platform === 'darwin') {
        list.push([node_path_1.default.join(support, 'Jan', 'data', 'models'), 'Jan', 4], [node_path_1.default.join(support, 'nomic.ai', 'GPT4All'), 'GPT4All', 2]);
    }
    else if (platform === 'win32') {
        list.push([node_path_1.default.join(roaming, 'Jan', 'data', 'models'), 'Jan', 4], [node_path_1.default.join(local, 'nomic.ai', 'GPT4All'), 'GPT4All', 2]);
    }
    else {
        list.push([node_path_1.default.join(share, 'nomic.ai', 'GPT4All'), 'GPT4All', 2]);
    }
    return list;
}
async function walk(dir, depth, out, budget) {
    if (depth < 0 || budget.n <= 0)
        return;
    let entries;
    try {
        entries = await promises_1.default.readdir(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const e of entries) {
        if (--budget.n <= 0)
            return;
        const full = node_path_1.default.join(dir, e.name);
        if (e.name.startsWith('.') && e.name !== '.cache')
            continue;
        if (e.isDirectory())
            await walk(full, depth - 1, out, budget);
        // Hugging Face snapshots are symlinks to blobs.
        else if ((e.isFile() || e.isSymbolicLink()) && e.name.toLowerCase().endsWith('.gguf'))
            out.push(full);
    }
}
async function findGgufs(userData) {
    const found = new Map();
    for (const [dir, source, depth] of ggufLocations(userData)) {
        const files = [];
        await walk(dir, depth, files, { n: 5000 });
        for (const file of files) {
            const name = node_path_1.default.basename(file);
            if (SKIP_GGUF.test(name))
                continue;
            // A model split into parts loads from its first part.
            if (/-0000[2-9]-of-|-000[1-9]\d-of-/.test(name))
                continue;
            try {
                const real = await promises_1.default.realpath(file);
                const { size } = await promises_1.default.stat(real);
                if (size < MIN_GGUF_BYTES || found.has(real))
                    continue;
                found.set(real, { file, name, sizeBytes: size, source });
            }
            catch {
                // broken link
            }
        }
    }
    return [...found.values()];
}
/** Models Ollama has pulled, read from its manifests so Ollama does not have to be running. */
async function findOllamaModels(home = node_os_1.default.homedir(), env = process.env) {
    const root = node_path_1.default.join(env.OLLAMA_MODELS || node_path_1.default.join(home, '.ollama', 'models'), 'manifests');
    const names = [];
    const hosts = await promises_1.default.readdir(root).catch(() => []);
    for (const host of hosts) {
        for (const ns of await promises_1.default.readdir(node_path_1.default.join(root, host)).catch(() => [])) {
            for (const model of await promises_1.default.readdir(node_path_1.default.join(root, host, ns)).catch(() => [])) {
                for (const tag of await promises_1.default.readdir(node_path_1.default.join(root, host, ns, model)).catch(() => [])) {
                    const base = host === 'registry.ollama.ai' ? (ns === 'library' ? model : `${ns}/${model}`) : `${host}/${ns}/${model}`;
                    names.push(`${base}:${tag}`);
                }
            }
        }
    }
    return names;
}
async function discoverModels(userData) {
    const [ollama, ggufs] = await Promise.all([findOllamaModels(), findGgufs(userData)]);
    return { ollama, ggufs, dropFolder: dropFolder(userData) };
}
const EMBED = /embed|bge|rerank|whisper|minilm|nomic-embed/i;
const ALL_ROUND = /gemma-?4|qwen-?3\.[5-9]|qwen3-vl|ministral-3/i;
const GOOD = /qwen-?3|gemma|llama-?3\.[1-9]|llama-?4|mistral|phi-?4|gpt-oss|deepseek/i;
/** Billions of parameters from a name like "qwen3:8b" or "gemma-4-26B-A4B", for preferring bigger models. */
function paramsB(name) {
    const m = /(\d+(?:\.\d+)?)\s*b(?![a-z])/i.exec(name.replace(/a\d+(\.\d+)?b/i, ''));
    return m ? Number(m[1]) : 0;
}
/** The best chat model out of a list: an all-round model first, then a strong family, then the biggest that fits. */
function pickBestModel(names, maxParamsB = 40) {
    const chat = names.filter((n) => !EMBED.test(n));
    const fits = chat.filter((n) => paramsB(n) <= maxParamsB);
    const pool = fits.length ? fits : chat;
    const score = (n) => (ALL_ROUND.test(n) ? 2000 : GOOD.test(n) ? 1000 : 0) + Math.min(paramsB(n), maxParamsB);
    return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
}
/** Roughly how big a model this computer can run: at 4-bit a model takes ~0.6 GB per billion parameters, and ~60% of memory is free for it. */
function memoryBudgetB(totalBytes = node_os_1.default.totalmem()) {
    return Math.max(4, Math.floor(totalBytes / 1e9));
}
