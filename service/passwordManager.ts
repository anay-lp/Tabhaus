import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { userDataDir } from './env';
import { LEGACY_FORMAT, OS_KEY_FORMAT, openLegacy, openWithKey, passwordKey, sealWithKey } from './secretStore';

export interface SavedCredential {
  id: string;
  name: string;
  url: string;
  username: string;
  password: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AutofillItem {
  name: string;
  value: string;
  count: number;
}

/**
 * Saved passwords are encrypted with a key kept in the OS credential store (see secretStore.ts). Files
 * from older versions are still read: plain JSON from the first versions, and Electron safeStorage from
 * 0.1.x. Either is rewritten in the current format the first time it is read.
 */
export async function encodeCredentialFile(credentials: SavedCredential[]): Promise<string> {
  const json = JSON.stringify(credentials, null, 2);
  const key = await passwordKey(true);
  return key ? sealWithKey(key, json) : json;
}

/** The credentials, and whether the file should be rewritten in the current format. */
export async function decodeCredentialFile(raw: string): Promise<{ list: SavedCredential[]; old: boolean }> {
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return { list: parsed as SavedCredential[], old: true };
  if (parsed?.format === OS_KEY_FORMAT) {
    const key = await passwordKey(false);
    if (!key) throw new Error('Saved passwords are locked: the key in this computer\'s credential store is missing or could not be read.');
    return { list: JSON.parse(openWithKey(key, parsed)) as SavedCredential[], old: false };
  }
  if (parsed?.format === LEGACY_FORMAT && typeof parsed.data === 'string') {
    return { list: JSON.parse(await openLegacy(Buffer.from(parsed.data, 'base64'))) as SavedCredential[], old: true };
  }
  return { list: [], old: false };
}

function extractHostname(urlOrHost: string): string {
  if (!urlOrHost) return '';
  const trimmed = urlOrHost.trim();
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    const withoutProto = trimmed.replace(/^[a-z]+:\/\//i, '').replace(/^\/\//, '');
    const hostWithPort = withoutProto.split('/')[0].split('?')[0].split('#')[0];
    return hostWithPort.split(':')[0].toLowerCase();
  }
}

function getBaseDomain(hostname: string): string {
  if (!hostname) return '';
  const clean = hostname.replace(/^www\./i, '').toLowerCase();
  const parts = clean.split('.');
  if (parts.length <= 2) return clean;
  const secondLast = parts[parts.length - 2];
  if (['co', 'com', 'org', 'net', 'edu', 'gov', 'mil', 'ac'].includes(secondLast) && parts.length > 2) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export class PasswordManager {
  private filePath: string;

  constructor(customPath?: string) {
    if (customPath) {
      this.filePath = customPath;
    } else {
      this.filePath = path.join(userDataDir(), 'agent-passwords.json');
    }
  }

  /** A custom data folder (tests) must never read or write the real one. */
  private getCandidatePaths(): string[] {
    if (process.env.AGENT_BROWSER_USER_DATA) return [this.filePath];
    return Array.from(new Set([this.filePath, path.join(os.homedir(), '.agent-browser', 'agent-passwords.json')]));
  }

  /** True when saved passwords are encrypted at rest on this computer. */
  public async isEncrypted(): Promise<boolean> {
    return Boolean(await passwordKey(true));
  }

  /** Why saved passwords cannot be read right now (a locked or unreadable file), or null. */
  public lastError: string | null = null;

  public async getCredentials(): Promise<SavedCredential[]> {
    this.lastError = null;
    for (const p of this.getCandidatePaths()) {
      let data: string;
      try {
        data = await fs.readFile(p, 'utf-8');
      } catch {
        continue;
      }
      try {
        const { list, old } = await decodeCredentialFile(data);
        if (list.length > 0) {
          // Re-encrypt a file left by an older version the first time it is read. An encrypted old file is
          // kept beside it, in case; a plain one is not, so no password is left on disk unencrypted.
          if (p === this.filePath && old) {
            if (!data.trimStart().startsWith('[')) await fs.copyFile(p, `${p}.before-0.2.bak`).catch(() => {});
            await this.saveCredentials(list).catch(() => {});
          }
          return list;
        }
      } catch (err) {
        // Never fall through to an empty list that the next save would write over the real file.
        this.lastError = err instanceof Error ? err.message : String(err);
        throw err;
      }
    }
    return [];
  }

  public async saveCredentials(credentials: SavedCredential[]): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, await encodeCredentialFile(credentials), { encoding: 'utf-8', mode: 0o600 });
  }

  public async addCredential(
    cred: Omit<SavedCredential, 'id' | 'createdAt'>
  ): Promise<SavedCredential> {
    const list = await this.getCredentials();
    const newEntry: SavedCredential = {
      ...cred,
      id: `cred-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    list.push(newEntry);
    await this.saveCredentials(list);
    return newEntry;
  }

  public async deleteCredential(id: string): Promise<boolean> {
    const list = await this.getCredentials();
    const filtered = list.filter((c) => c.id !== id);
    if (filtered.length !== list.length) {
      await this.saveCredentials(filtered);
      return true;
    }
    return false;
  }

  public async importCredentials(
    newCreds: Array<Omit<SavedCredential, 'id' | 'createdAt'>>
  ): Promise<{ added: number; updated: number }> {
    const list = await this.getCredentials();
    let added = 0;
    let updated = 0;

    for (const cred of newCreds) {
      if (!cred.url || !cred.username) continue;
      const existingIdx = list.findIndex(
        (c) =>
          c.username.toLowerCase() === cred.username.toLowerCase() &&
          this.matchDomains(c.url, cred.url)
      );

      if (existingIdx !== -1) {
        list[existingIdx] = {
          ...list[existingIdx],
          password: cred.password,
          name: cred.name || list[existingIdx].name,
          updatedAt: new Date().toISOString(),
        };
        updated++;
      } else {
        list.push({
          ...cred,
          id: `cred-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          createdAt: new Date().toISOString(),
        });
        added++;
      }
    }

    await this.saveCredentials(list);
    return { added, updated };
  }

  public async getAutofillItems(): Promise<AutofillItem[]> {
    const candidatePaths = this.getCandidatePaths().map((p) => path.join(path.dirname(p), 'imported-autofill.json'));
    for (const p of Array.from(new Set(candidatePaths))) {
      try {
        const raw = await fs.readFile(p, 'utf-8');
        const parsed = JSON.parse(raw) as AutofillItem[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {}
    }
    return [];
  }

  public async findCredentialsForUrl(targetUrl: string): Promise<SavedCredential[]> {
    const list = await this.getCredentials();
    if (!targetUrl || targetUrl.startsWith('agent://')) return [];

    const targetHost = extractHostname(targetUrl);
    if (!targetHost) return [];
    const targetBase = getBaseDomain(targetHost);

    return list.filter((c) => {
      const credHost = extractHostname(c.url) || extractHostname(c.name);
      if (!credHost) {
        return (c.url || '').toLowerCase().includes(targetHost) || (c.name || '').toLowerCase().includes(targetHost);
      }
      const credBase = getBaseDomain(credHost);

      // Exact host match (e.g. accounts.google.com === accounts.google.com)
      if (targetHost === credHost) return true;

      // Subdomain matches (e.g. accounts.google.com ends with .google.com)
      if (targetHost.endsWith(`.${credHost}`) || credHost.endsWith(`.${targetHost}`)) return true;

      // Base domain matches (e.g. accounts.google.com -> google.com and mail.google.com -> google.com)
      if (targetBase && credBase && targetBase === credBase) return true;

      // Domain aliases
      if (
        (targetBase === 'x.com' && credBase === 'twitter.com') ||
        (targetBase === 'twitter.com' && credBase === 'x.com')
      ) {
        return true;
      }

      return false;
    });
  }

  public matchDomains(url1: string, url2: string): boolean {
    const h1 = extractHostname(url1);
    const h2 = extractHostname(url2);
    if (!h1 || !h2) return url1.toLowerCase() === url2.toLowerCase();
    const b1 = getBaseDomain(h1);
    const b2 = getBaseDomain(h2);
    return h1 === h2 || b1 === b2;
  }

}
