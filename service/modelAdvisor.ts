import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { promisify } from 'node:util';

/**
 * For someone with no local model yet: what this computer has (memory, graphics card, free disk), and which
 * models from a short list will run well on it, with the Ollama command and the GGUF file for each.
 */

const run = promisify(execFile);
const GB = 1e9;
/** Memory is sold in binary gigabytes: a "16 GB" laptop has 16 GiB. */
const GIB = 1024 ** 3;

export interface Gpu {
  name: string;
  /** Dedicated video memory in bytes; 0 when unknown or shared with the system. */
  vramBytes: number;
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other';
}

export interface Hardware {
  platform: NodeJS.Platform;
  arch: string;
  osName: string;
  cpu: string;
  cores: number;
  totalMemBytes: number;
  /** Apple silicon: the graphics share the system memory, and nearly all of it can hold a model. */
  unifiedMemory: boolean;
  gpus: Gpu[];
  /** Free space on the drive that holds the home folder (where Ollama and Downloads keep models). */
  freeDiskBytes: number | null;
}

export interface CatalogModel {
  id: string;
  name: string;
  maker: string;
  /** Higher is a better agent. The best one that fits is the recommendation. */
  rank: number;
  /** Mixture-of-experts: only a few billion parameters work per word, so it stays quick off the GPU. */
  moe: boolean;
  blurb: string;
  ollama: { tag: string; sizeGB: number; page: string };
  gguf: { repo: string; file: string; sizeGB: number };
}

/** Checked against ollama.com/library and huggingface.co on 2026-12-05. Sizes are the download sizes. */
export const MODEL_CATALOG: CatalogModel[] = [
  {
    id: 'gemma4-e2b',
    name: 'Gemma 4 E2B',
    maker: 'Google',
    rank: 1,
    moe: false,
    blurb: 'Tiny and quick. Good for questions and summaries; often stalls on tasks with many steps.',
    ollama: { tag: 'gemma4:e2b-it-qat', sizeGB: 4.3, page: 'https://ollama.com/library/gemma4' },
    gguf: { repo: 'ggml-org/gemma-4-E2B-it-GGUF', file: 'gemma-4-E2B-it-Q4_0.gguf', sizeGB: 2.8 },
  },
  {
    id: 'gemma4-e4b',
    name: 'Gemma 4 E4B',
    maker: 'Google',
    rank: 2,
    moe: false,
    blurb: 'Small and quick. Handles short tasks on a page; long tasks are hit and miss.',
    ollama: { tag: 'gemma4:e4b-it-qat', sizeGB: 6.1, page: 'https://ollama.com/library/gemma4' },
    gguf: { repo: 'ggml-org/gemma-4-E4B-it-GGUF', file: 'gemma-4-E4B-it-Q4_0.gguf', sizeGB: 4.6 },
  },
  {
    id: 'qwen3.5-9b',
    name: 'Qwen 3.5 9B',
    maker: 'Alibaba',
    rank: 3,
    moe: false,
    blurb: 'A strong small model. Follows instructions well and is good at structured answers.',
    ollama: { tag: 'qwen3.5:9b-q4_K_M', sizeGB: 6.6, page: 'https://ollama.com/library/qwen3.5' },
    gguf: { repo: 'unsloth/Qwen3.5-9B-GGUF', file: 'Qwen3.5-9B-Q4_K_M.gguf', sizeGB: 5.7 },
  },
  {
    id: 'gemma4-12b',
    name: 'Gemma 4 12B',
    maker: 'Google',
    rank: 4,
    moe: false,
    blurb: 'The best fit for 16 GB computers. Plans everyday tasks reliably.',
    ollama: { tag: 'gemma4:12b-it-qat', sizeGB: 7.2, page: 'https://ollama.com/library/gemma4' },
    gguf: { repo: 'ggml-org/gemma-4-12B-it-GGUF', file: 'gemma-4-12B-it-Q4_0.gguf', sizeGB: 7.2 },
  },
  {
    id: 'qwen3.5-27b',
    name: 'Qwen 3.5 27B',
    maker: 'Alibaba',
    rank: 5,
    moe: false,
    blurb: 'Large and careful. Strong at code and long instructions, slower than Gemma 4 26B.',
    ollama: { tag: 'qwen3.5:27b-q4_K_M', sizeGB: 17, page: 'https://ollama.com/library/qwen3.5' },
    gguf: { repo: 'unsloth/Qwen3.5-27B-GGUF', file: 'Qwen3.5-27B-Q4_K_M.gguf', sizeGB: 16.7 },
  },
  {
    id: 'gemma4-31b',
    name: 'Gemma 4 31B',
    maker: 'Google',
    rank: 6,
    moe: false,
    blurb: 'The largest Gemma 4. A little smarter than 26B, and several times slower.',
    ollama: { tag: 'gemma4:31b-it-qat', sizeGB: 19, page: 'https://ollama.com/library/gemma4' },
    gguf: { repo: 'ggml-org/gemma-4-31B-it-GGUF', file: 'gemma-4-31B-it-Q4_0.gguf', sizeGB: 18 },
  },
  {
    id: 'gemma4-26b',
    name: 'Gemma 4 26B',
    maker: 'Google',
    rank: 7,
    moe: true,
    blurb: "Tabhaus's default. Plans long tasks well and stays fast, because only 4B of its parameters work at a time.",
    ollama: { tag: 'gemma4:26b-a4b-it-qat', sizeGB: 16, page: 'https://ollama.com/library/gemma4' },
    gguf: { repo: 'ggml-org/gemma-4-26B-A4B-it-GGUF', file: 'gemma-4-26B-A4B-it-Q4_0.gguf', sizeGB: 14.6 },
  },
];

export const ggufPage = (m: CatalogModel) => `https://huggingface.co/${m.gguf.repo}`;
export const ggufDownload = (m: CatalogModel) => `https://huggingface.co/${m.gguf.repo}/resolve/main/${m.gguf.file}?download=true`;

/** The only addresses the setup window may open: the catalog's pages, and Ollama's download page. */
export function allowedLinks(): Set<string> {
  const set = new Set(['https://ollama.com/download', 'https://ollama.com/library', 'https://huggingface.co/models?library=gguf']);
  for (const m of MODEL_CATALOG) [m.ollama.page, ggufPage(m), ggufDownload(m)].forEach((u) => set.add(u));
  return set;
}

export type Speed = 'fast' | 'good' | 'slow';
export interface Suggestion {
  id: string;
  name: string;
  maker: string;
  blurb: string;
  recommended: boolean;
  speed: Speed;
  /** Where it runs and how quick it feels, in a few words. */
  fit: string;
  diskOk: boolean;
  ollama: { tag: string; sizeGB: number; page: string; command: string };
  gguf: { repo: string; file: string; sizeGB: number; page: string; download: string };
}

export interface Advice {
  summary: string;
  /** How many GB of model this computer holds comfortably, for the hardware card. */
  budgetGB: number;
  runsOn: 'apple' | 'gpu' | 'cpu';
  suggestions: Suggestion[];
  /** Bigger models from the list that will not fit, so nobody wonders why they are missing. */
  tooBig: string[];
  warning?: string;
}

/** Room a model needs beyond its file: the conversation it keeps in memory, and the engine. */
const OVERHEAD_GB = 1.5;
const overhead = (sizeGB: number) => (sizeGB < 8 ? 1 : OVERHEAD_GB);
/** Share of memory a model can have when it runs on the CPU; the rest is for the system and the browser. */
const CPU_SHARE = 0.7;
/** macOS lets the graphics use about three quarters of unified memory. */
const UNIFIED_SHARE = 0.75;

/** A graphics card worth running a model on: dedicated memory, not a chip sharing system memory. */
export const bestGpu = (gpus: Gpu[]) =>
  [...gpus].filter((g) => g.vendor !== 'apple' && g.vramBytes >= 3.5 * GB).sort((a, b) => b.vramBytes - a.vramBytes)[0];

const round = (n: number) => Math.round(n * 10) / 10;

/** Which models from the catalog suit this computer, best first. Pure, so it can be tested with any hardware. */
export function recommendModels(hw: Hardware, catalog: CatalogModel[] = MODEL_CATALOG): Advice {
  const ram = hw.totalMemBytes / GIB;
  const gpu = bestGpu(hw.gpus);
  const vram = gpu ? gpu.vramBytes / GIB : 0;
  const runsOn: Advice['runsOn'] = hw.unifiedMemory ? 'apple' : gpu ? 'gpu' : 'cpu';
  const freeDisk = hw.freeDiskBytes === null ? Infinity : hw.freeDiskBytes / GB;

  const judge = (m: CatalogModel): { speed: Speed; fit: string } | null => {
    const need = m.ollama.sizeGB + overhead(m.ollama.sizeGB);
    if (runsOn === 'apple') {
      if (need > ram * UNIFIED_SHARE) return null;
      return { speed: 'fast', fit: m.moe || m.ollama.sizeGB < 10 ? 'Runs fast on Apple silicon' : 'Runs well on Apple silicon' };
    }
    if (runsOn === 'gpu') {
      if (need <= vram * 0.95) return { speed: 'fast', fit: `Runs fast on your ${gpu!.name.replace(/^NVIDIA\s+/i, '')}` };
      // Part of it on the card, the rest in system memory.
      if (need <= vram + ram * 0.5) return m.moe ? { speed: 'good', fit: 'Mostly on your graphics card, still quick' } : { speed: 'slow', fit: 'Split between graphics card and memory, slower' };
      return null;
    }
    if (need > ram * CPU_SHARE) return null;
    return m.moe || m.ollama.sizeGB < 7 ? { speed: 'good', fit: 'Runs on the processor, usable speed' } : { speed: 'slow', fit: 'Runs on the processor, slow' };
  };

  const order = [...catalog].sort((a, b) => b.rank - a.rank);
  const fits = order.map((m) => ({ m, j: judge(m) })).filter((x): x is { m: CatalogModel; j: { speed: Speed; fit: string } } => Boolean(x.j));
  // The smartest model that does not crawl; a slow one only when nothing else fits.
  const usable = (s: Speed) => (s === 'slow' ? 0 : 1);
  const ranked = [...fits].sort((a, b) => usable(b.j.speed) - usable(a.j.speed) || b.m.rank - a.m.rank);
  const best = ranked[0];
  const others = ranked.slice(1, 3);
  let picks = best ? [best, ...others] : [];
  let warning: string | undefined;
  if (!picks.length) {
    const smallest = [...catalog].sort((a, b) => a.ollama.sizeGB - b.ollama.sizeGB)[0];
    picks = [{ m: smallest, j: { speed: 'slow', fit: 'Will be slow on this computer' } }];
    warning = `This computer has ${Math.round(ram)} GB of memory, which is tight for a local model. The smallest one may still work for short questions.`;
  }

  const suggestions: Suggestion[] = picks.map(({ m, j }, i) => ({
    id: m.id,
    name: m.name,
    maker: m.maker,
    blurb: m.blurb,
    recommended: i === 0,
    speed: j.speed,
    fit: j.fit,
    diskOk: Math.min(m.ollama.sizeGB, m.gguf.sizeGB) + 2 <= freeDisk,
    ollama: { ...m.ollama, command: `ollama pull ${m.ollama.tag}` },
    gguf: { ...m.gguf, page: ggufPage(m), download: ggufDownload(m) },
  }));
  if (!warning && suggestions.length && !suggestions[0].diskOk) {
    warning = `Only ${round(freeDisk)} GB of disk space is free. Free up some space before downloading ${suggestions[0].name}.`;
  }

  const budgetGB = round(Math.max(0, (runsOn === 'apple' ? ram * UNIFIED_SHARE : runsOn === 'gpu' ? vram * 0.95 : ram * CPU_SHARE) - 1));
  // The system reports a little less than the size on the box (16 GB shows as 15.7).
  const r = (n: number) => Math.round(n);
  const where = runsOn === 'apple' ? `${r(ram)} GB of unified memory` : runsOn === 'gpu' ? `${r(vram)} GB of video memory and ${r(ram)} GB of RAM` : `${r(ram)} GB of RAM and no graphics card a model can use`;
  const tooBig = order.filter((m) => !picks.some((f) => f.m === m) && !fits.some((f) => f.m === m)).map((m) => m.name);
  return { summary: `This computer has ${where}.`, budgetGB, runsOn, suggestions, tooBig, warning };
}

// ---- Detecting the hardware. Every probe is best effort: a missing tool means "unknown", never an error. ----

async function out(cmd: string, args: string[], timeout = 4000): Promise<string> {
  try {
    return (await run(cmd, args, { timeout, windowsHide: true, maxBuffer: 2_000_000 })).stdout;
  } catch {
    return '';
  }
}

const vendorOf = (name: string): Gpu['vendor'] =>
  /nvidia|geforce|rtx|quadro|tesla/i.test(name) ? 'nvidia' : /amd|radeon|ati\b/i.test(name) ? 'amd' : /intel|arc\b|iris|uhd/i.test(name) ? 'intel' : /apple/i.test(name) ? 'apple' : 'other';

/** `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` → one card per line, memory in MiB. */
export function parseNvidiaSmi(text: string): Gpu[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.split(',').map((s) => s.trim()))
    .filter(([name, mib]) => name && Number(mib) > 0)
    .map(([name, mib]) => ({ name, vramBytes: Number(mib) * 1024 * 1024, vendor: 'nvidia' as const }));
}

/** Windows display adapters as "Name|qwMemorySize" lines (from the registry, which is right above 4 GB, unlike WMI). */
export function parseWindowsAdapters(text: string): Gpu[] {
  const seen = new Set<string>();
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().split('|'))
    .filter(([name]) => name && !/basic display|remote|virtual|parsec|mirror/i.test(name))
    .map(([name, bytes]) => ({ name: name.trim(), vramBytes: Number(bytes) || 0, vendor: vendorOf(name) }))
    .filter((g) => !seen.has(g.name) && seen.add(g.name));
}

/** Intel Macs: `system_profiler SPDisplaysDataType -json`. */
export function parseMacDisplays(json: string): Gpu[] {
  try {
    const list = JSON.parse(json).SPDisplaysDataType as Array<Record<string, string>>;
    return list.map((d) => {
      const name = d.sppci_model || d._name || 'Graphics';
      const m = /(\d+(?:\.\d+)?)\s*(GB|MB)/i.exec(d.spdisplays_vram || d.spdisplays_vram_shared || '');
      const vramBytes = m ? Number(m[1]) * (m[2].toUpperCase() === 'GB' ? 1024 ** 3 : 1024 ** 2) : 0;
      return { name, vramBytes, vendor: vendorOf(name) };
    });
  } catch {
    return [];
  }
}

async function linuxGpus(): Promise<Gpu[]> {
  const gpus: Gpu[] = [];
  const cards = await fs.readdir('/sys/class/drm').catch(() => [] as string[]);
  for (const card of cards.filter((c) => /^card\d+$/.test(c))) {
    const dev = `/sys/class/drm/${card}/device`;
    const vendorId = (await fs.readFile(`${dev}/vendor`, 'utf8').catch(() => '')).trim();
    if (vendorId === '0x10de') continue; // NVIDIA comes from nvidia-smi
    const vram = Number((await fs.readFile(`${dev}/mem_info_vram_total`, 'utf8').catch(() => '0')).trim()) || 0;
    const vendor = vendorId === '0x1002' ? 'amd' : vendorId === '0x8086' ? 'intel' : 'other';
    if (vendor === 'other' && !vram) continue;
    gpus.push({ name: vendor === 'amd' ? 'AMD Radeon graphics' : vendor === 'intel' ? 'Intel graphics' : 'Graphics card', vramBytes: vram, vendor });
  }
  return gpus;
}

const WIN_ADAPTERS =
  "Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object { '{0}|{1}' -f $_.DriverDesc, $_.'HardwareInformation.qwMemorySize' }";

export async function detectGpus(platform = process.platform, arch = os.arch()): Promise<Gpu[]> {
  if (platform === 'darwin') {
    if (arch === 'arm64') {
      const chip = (await out('/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string'])).trim() || 'Apple silicon';
      return [{ name: chip, vramBytes: 0, vendor: 'apple' }];
    }
    // Ollama and llama.cpp run on the processor on Intel Macs, so the card is shown but not counted on.
    return parseMacDisplays(await out('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], 8000)).map((g) => ({ ...g, vramBytes: 0 }));
  }
  const nvidia = parseNvidiaSmi(await out('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']));
  if (platform === 'win32') {
    const adapters = parseWindowsAdapters(await out('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_ADAPTERS], 8000));
    return [...nvidia, ...adapters.filter((a) => !(a.vendor === 'nvidia' && nvidia.length))];
  }
  return [...nvidia, ...(await linuxGpus())];
}

async function osName(platform: NodeJS.Platform): Promise<string> {
  if (platform === 'darwin') {
    const v = (await out('/usr/bin/sw_vers', ['-productVersion'])).trim();
    return v ? `macOS ${v}` : 'macOS';
  }
  if (platform === 'win32') return Number(os.release().split('.')[2]) >= 22000 ? 'Windows 11' : 'Windows 10';
  const rel = await fs.readFile('/etc/os-release', 'utf8').catch(() => '');
  return /^PRETTY_NAME="?([^"\n]+)"?/m.exec(rel)?.[1] ?? 'Linux';
}

export async function freeDisk(dir = os.homedir()): Promise<number | null> {
  try {
    const s = await fs.statfs(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

let cached: Promise<Hardware> | null = null;
/** What this computer has. Probed once per run: hardware does not change while the app is open. */
export function detectHardware(): Promise<Hardware> {
  cached ??= (async () => {
    const platform = process.platform;
    const arch = os.arch();
    const [gpus, name, disk] = await Promise.all([detectGpus(platform, arch), osName(platform), freeDisk()]);
    const cpus = os.cpus();
    return {
      platform,
      arch,
      osName: name,
      cpu: (cpus[0]?.model ?? 'Unknown processor').replace(/\s+/g, ' ').trim(),
      cores: cpus.length,
      totalMemBytes: os.totalmem(),
      unifiedMemory: platform === 'darwin' && arch === 'arm64',
      gpus,
      freeDiskBytes: disk,
    };
  })();
  return cached;
}

/** Free disk changes as a download runs, so it is read fresh each time. */
export async function currentAdvice(): Promise<{ hardware: Hardware; advice: Advice }> {
  const hardware = { ...(await detectHardware()), freeDiskBytes: await freeDisk() };
  return { hardware, advice: recommendModels(hardware) };
}
