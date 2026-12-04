import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';

const BINARIES = ['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama'];
let child: ChildProcess | null = null;
let starting: Promise<boolean> | null = null;

const alive = () =>
  fetch('http://localhost:11434/api/version', { signal: AbortSignal.timeout(800) }).then((r) => r.ok, () => false);

/** Starts Ollama when the app needs it and nobody else is running it. It stops with the app. */
export function ensureOllama(baseUrl: string): Promise<boolean> {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1):11434\b/.test(baseUrl)) return Promise.resolve(true);
  starting ??= (async () => {
    if (await alive()) return true;
    const bin = BINARIES.find((b) => fs.existsSync(b));
    if (!bin) return false;
    child = spawn(bin, ['serve'], {
      stdio: 'ignore',
      env: {
        ...process.env,
        OLLAMA_HOST: '127.0.0.1:11434',
        OLLAMA_CONTEXT_LENGTH: '16384',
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
      if (await alive()) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  })().finally(() => (starting = null));
  return starting;
}

export function stopOllama(): void {
  child?.kill();
}
