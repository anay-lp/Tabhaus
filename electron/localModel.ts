import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { dropFolder } from './modelDiscovery';
import type { ChatMessage, ChatMessageContentPart } from './modelRouter';

type LlamaModule = typeof import('node-llama-cpp');

/* eslint-disable @typescript-eslint/no-explicit-any */
interface LoadedModel {
  llama: any;
  model: any;
  context: any;
  contextSize: number;
  modelName: string;
  /** Serializes generations: a context owns one sequence, so overlapping prompts must queue. */
  queue: Promise<unknown>;
}

const loaded = new Map<string, Promise<LoadedModel>>();
const grammarCache = new Map<string, any>();
let llamaPromise: Promise<any> | null = null;

function importLlama(): Promise<LlamaModule> {
  // Preserve a native ESM import from CommonJS output.
  return (Function('return import("node-llama-cpp")') as () => Promise<LlamaModule>)();
}

function getLlamaInstance(): Promise<any> {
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

function modelDirs(): string[] {
  return [
    ...(process.env.AGENT_BROWSER_MODELS_DIR ? [process.env.AGENT_BROWSER_MODELS_DIR] : []),
    ...(app ? [dropFolder(app.getPath('userData'))] : []),
    path.resolve(__dirname, '..', 'models'),
    path.resolve(process.cwd(), 'models'),
  ];
}

export async function listEmbeddedModels(): Promise<string[]> {
  const names = new Set<string>();
  for (const dir of modelDirs()) {
    try {
      for (const f of await fs.readdir(dir)) if (f.endsWith('.gguf') && !/mmproj/i.test(f)) names.add(f);
    } catch {
      // Directory missing
    }
  }
  return [...names];
}

async function findLocalModelPath(preferredModel?: string): Promise<string> {
  // Found by model discovery somewhere on this computer (LM Studio, Downloads, ...).
  if (preferredModel && path.isAbsolute(preferredModel) && (await fs.stat(preferredModel).then((s) => s.isFile(), () => false))) return preferredModel;
  let fallback: string | null = null;
  for (const dir of modelDirs()) {
    let ggufs: string[];
    try {
      ggufs = (await fs.readdir(dir)).filter((f) => f.endsWith('.gguf') && !/mmproj/i.test(f)).sort();
    } catch {
      continue;
    }
    if (preferredModel) {
      const exact = ggufs.find((f) => f === preferredModel) || ggufs.find((f) => f.includes(preferredModel));
      if (exact) return path.join(dir, exact);
    }
    if (!fallback && ggufs[0]) fallback = path.join(dir, ggufs[0]);
  }
  if (fallback) return fallback;
  throw new Error(
    'No .gguf model file was found. Drop one into Tabhaus\'s models folder (Settings > AI & Models > Open models folder), or install Ollama.'
  );
}

async function getLoadedModel(preferredModel?: string): Promise<LoadedModel> {
  const modelPath = await findLocalModelPath(preferredModel);
  const existing = loaded.get(modelPath);
  if (existing) return existing;

  const promise = (async (): Promise<LoadedModel> => {
    const llama = await getLlamaInstance();
    let model = await llama.loadModel({ modelPath });
    let context: any;
    try {
      context = await model.createContext({ contextSize: 8192 });
    } catch {
      await model.dispose().catch(() => {});
      model = await llama.loadModel({ modelPath, gpuLayers: 0 });
      context = await model.createContext({ contextSize: 4096 });
    }
    return {
      llama,
      model,
      context,
      contextSize: context.contextSize ?? 4096,
      modelName: path.basename(modelPath),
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
async function getGrammar(llama: any, schema: Record<string, any> | null): Promise<any> {
  const key = schema ? JSON.stringify(schema) : '__json__';
  const hit = grammarCache.get(key);
  if (hit) return hit;
  const grammar = schema
    ? await llama.createGrammarForJsonSchema(schema)
    : await llama.getGrammarFor('json');
  grammarCache.set(key, grammar);
  return grammar;
}

/** Keeps the head and tail of an over-long prompt; instructions live at the ends, page data in the middle. */
export function trimMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.65);
  const tail = maxChars - head;
  return `${text.slice(0, head)}\n...[trimmed]...\n${text.slice(text.length - tail)}`;
}

function abortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export interface EmbeddedOptions {
  preferredModel?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  jsonSchema?: Record<string, any>;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export async function callEmbeddedLocalModel(
  messages: ChatMessage[],
  options: EmbeddedOptions = {}
): Promise<string> {
  const entry = await getLoadedModel(options.preferredModel);
  const { signal } = options;

  const run = async (): Promise<string> => {
    if (signal?.aborted) throw abortError();
    const { LlamaChatSession } = await importLlama();

    const toText = (c: string | ChatMessageContentPart[]): string => {
      if (typeof c === 'string') return c;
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
    const countTokens = (t: string): number => entry.model.tokenize(t).length;
    const systemTokens = system ? countTokens(system) : 0;
    let userTokens = countTokens(user);
    for (let i = 0; i < 4 && systemTokens + userTokens > budget; i++) {
      const ratio = Math.max(0.1, (budget - systemTokens) / userTokens) * 0.95;
      user = trimMiddle(user, Math.max(400, Math.floor(user.length * ratio)));
      userTokens = countTokens(user);
    }

    const grammar =
      options.jsonSchema || options.jsonMode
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
      } as any);
    } catch (err) {
      if (timeout.aborted && !signal?.aborted) throw new Error('Local model timed out.');
      throw err;
    } finally {
      sequence.dispose();
    }
  };

  const result = entry.queue.then(run, run);
  entry.queue = result.catch(() => {});
  return result;
}

export async function disposeLocalModels(): Promise<void> {
  const entries = [...loaded.values()];
  loaded.clear();
  grammarCache.clear();
  for (const p of entries) {
    try {
      const e = await p;
      await e.context.dispose();
      await e.model.dispose();
    } catch {
      // Already gone
    }
  }
}
