import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Finds models already on this computer so nobody has to type a model name: models Ollama has pulled
 * (even while Ollama is not running), and GGUF files from LM Studio, Jan, GPT4All, the Hugging Face cache,
 * Downloads, and Tabhaus's own drop-in folder.
 */

export interface FoundGguf {
  file: string;
  name: string;
  sizeBytes: number;
  source: string;
}

export interface Discovery {
  ollama: string[];
  ggufs: FoundGguf[];
  dropFolder: string;
}

const MIN_GGUF_BYTES = 50_000_000; // smaller files are tokenizers, adapters or test fixtures
const SKIP_GGUF = /mmproj|embed|bge-|rerank|whisper|vocab|lora/i;

/** Tabhaus's "drop your model here" folder. */
export function dropFolder(userData: string): string {
  return path.join(userData, 'models');
}

export async function ensureDropFolder(userData: string): Promise<string> {
  const dir = dropFolder(userData);
  await fs.mkdir(dir, { recursive: true });
  const readme = path.join(dir, 'PUT MODELS HERE.txt');
  await fs
    .writeFile(
      readme,
      'Drop a .gguf model file into this folder and Tabhaus will use it automatically.\n\n' +
        'Not sure which model? The Tabhaus setup window suggests models that fit this computer, with download links.\n' +
        'You can also download GGUF models from huggingface.co (search for "GGUF"). A 4-bit model of 4 to 12 billion\n' +
        'parameters is a good start for most computers. If you use Ollama or LM Studio, you do not need this folder:\n' +
        'Tabhaus finds their models by itself.\n',
      { flag: 'wx' }
    )
    .catch(() => {});
  return dir;
}

/** Folders worth searching for GGUF files, with a label and how deep to look. */
export function ggufLocations(userData: string, home = os.homedir(), platform = process.platform, env = process.env): Array<[string, string, number]> {
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const support = path.join(home, 'Library', 'Application Support');
  const share = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const cache = env.XDG_CACHE_HOME || path.join(home, '.cache');
  const list: Array<[string, string, number]> = [
    [dropFolder(userData), 'Tabhaus models folder', 3],
    [path.resolve(__dirname, '..', 'models'), 'Tabhaus models folder', 2],
    [path.join(home, '.lmstudio', 'models'), 'LM Studio', 4],
    [path.join(cache, 'lm-studio', 'models'), 'LM Studio', 4],
    [path.join(env.HF_HOME || path.join(cache, 'huggingface'), 'hub'), 'Hugging Face', 5],
    [path.join(home, 'jan', 'models'), 'Jan', 4],
    [path.join(home, 'Downloads'), 'Downloads', 2],
    [path.join(home, 'models'), 'models folder', 3],
  ];
  if (env.AGENT_BROWSER_MODELS_DIR) list.unshift([env.AGENT_BROWSER_MODELS_DIR, 'Tabhaus models folder', 3]);
  if (platform === 'darwin') {
    list.push([path.join(support, 'Jan', 'data', 'models'), 'Jan', 4], [path.join(support, 'nomic.ai', 'GPT4All'), 'GPT4All', 2]);
  } else if (platform === 'win32') {
    list.push([path.join(roaming, 'Jan', 'data', 'models'), 'Jan', 4], [path.join(local, 'nomic.ai', 'GPT4All'), 'GPT4All', 2]);
  } else {
    list.push([path.join(share, 'nomic.ai', 'GPT4All'), 'GPT4All', 2]);
  }
  return list;
}

async function walk(dir: string, depth: number, out: string[], budget: { n: number }): Promise<void> {
  if (depth < 0 || budget.n <= 0) return;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (--budget.n <= 0) return;
    const full = path.join(dir, e.name);
    if (e.name.startsWith('.') && e.name !== '.cache') continue;
    if (e.isDirectory()) await walk(full, depth - 1, out, budget);
    // Hugging Face snapshots are symlinks to blobs.
    else if ((e.isFile() || e.isSymbolicLink()) && e.name.toLowerCase().endsWith('.gguf')) out.push(full);
  }
}

export async function findGgufs(userData: string): Promise<FoundGguf[]> {
  const found = new Map<string, FoundGguf>();
  for (const [dir, source, depth] of ggufLocations(userData)) {
    const files: string[] = [];
    await walk(dir, depth, files, { n: 5000 });
    for (const file of files) {
      const name = path.basename(file);
      if (SKIP_GGUF.test(name)) continue;
      // A model split into parts loads from its first part.
      if (/-0000[2-9]-of-|-000[1-9]\d-of-/.test(name)) continue;
      try {
        const real = await fs.realpath(file);
        const { size } = await fs.stat(real);
        if (size < MIN_GGUF_BYTES || found.has(real)) continue;
        found.set(real, { file, name, sizeBytes: size, source });
      } catch {
        // broken link
      }
    }
  }
  return [...found.values()];
}

/** Models Ollama has pulled, read from its manifests so Ollama does not have to be running. */
export async function findOllamaModels(home = os.homedir(), env = process.env): Promise<string[]> {
  const root = path.join(env.OLLAMA_MODELS || path.join(home, '.ollama', 'models'), 'manifests');
  const names: string[] = [];
  const hosts = await fs.readdir(root).catch(() => [] as string[]);
  for (const host of hosts) {
    for (const ns of await fs.readdir(path.join(root, host)).catch(() => [] as string[])) {
      for (const model of await fs.readdir(path.join(root, host, ns)).catch(() => [] as string[])) {
        for (const tag of await fs.readdir(path.join(root, host, ns, model)).catch(() => [] as string[])) {
          const base = host === 'registry.ollama.ai' ? (ns === 'library' ? model : `${ns}/${model}`) : `${host}/${ns}/${model}`;
          names.push(`${base}:${tag}`);
        }
      }
    }
  }
  return names;
}

export async function discoverModels(userData: string): Promise<Discovery> {
  const [ollama, ggufs] = await Promise.all([findOllamaModels(), findGgufs(userData)]);
  return { ollama, ggufs, dropFolder: dropFolder(userData) };
}

const EMBED = /embed|bge|rerank|whisper|minilm|nomic-embed/i;
const ALL_ROUND = /gemma-?4|qwen-?3\.[5-9]|qwen3-vl|ministral-3/i;
const GOOD = /qwen-?3|gemma|llama-?3\.[1-9]|llama-?4|mistral|phi-?4|gpt-oss|deepseek/i;

/** Billions of parameters from a name like "qwen3:8b" or "gemma-4-26B-A4B", for preferring bigger models. */
function paramsB(name: string): number {
  const m = /(\d+(?:\.\d+)?)\s*b(?![a-z])/i.exec(name.replace(/a\d+(\.\d+)?b/i, ''));
  return m ? Number(m[1]) : 0;
}

/** The best chat model out of a list: an all-round model first, then a strong family, then the biggest that fits. */
export function pickBestModel(names: string[], maxParamsB = 40): string | null {
  const chat = names.filter((n) => !EMBED.test(n));
  const fits = chat.filter((n) => paramsB(n) <= maxParamsB);
  const pool = fits.length ? fits : chat;
  const score = (n: string) => (ALL_ROUND.test(n) ? 2000 : GOOD.test(n) ? 1000 : 0) + Math.min(paramsB(n), maxParamsB);
  return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Roughly how big a model this computer can run: at 4-bit a model takes ~0.6 GB per billion parameters, and ~60% of memory is free for it. */
export function memoryBudgetB(totalBytes = os.totalmem()): number {
  return Math.max(4, Math.floor(totalBytes / 1e9));
}
