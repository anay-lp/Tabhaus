import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Small JSON file store: serialized atomic writes (tmp + rename) and corrupt-file quarantine,
 * so a crash mid-write or a bad edit never silently wipes user data.
 */
export class JsonStore<T> {
  private cache: T | null = null;
  private loading: Promise<T> | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly resolvePath: () => string,
    private readonly fallback: () => T,
    private readonly isValid: (v: unknown) => boolean
  ) {}

  public get filePath(): string {
    return this.resolvePath();
  }

  public async load(): Promise<T> {
    if (this.cache) return this.cache;
    if (!this.loading) {
      this.loading = this.read().then((v) => {
        this.cache = v;
        this.loading = null;
        return v;
      });
    }
    return this.loading;
  }

  public async replace(value: T): Promise<void> {
    this.cache = value;
    await this.save();
  }

  public save(): Promise<void> {
    const run = async () => {
      if (this.cache === null) return;
      const file = this.filePath;
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(this.cache, null, 2), { encoding: 'utf-8', mode: 0o600 });
      await fs.rename(tmp, file);
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
  }

  private async read(): Promise<T> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf-8');
    } catch {
      return this.fallback();
    }
    try {
      const parsed = JSON.parse(raw);
      if (this.isValid(parsed)) return parsed as T;
    } catch {
      // fall through to quarantine
    }
    await fs.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`).catch(() => {});
    return this.fallback();
  }
}
