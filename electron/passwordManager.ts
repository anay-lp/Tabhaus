import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { app, safeStorage } from 'electron';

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
 * Saved passwords are encrypted with the OS credential store (Keychain on macOS, DPAPI on Windows,
 * libsecret/kwallet on Linux) through Electron's safeStorage. Files written before this change are
 * plain JSON; they are still read, and are rewritten encrypted the first time they are read.
 */
const ENCRYPTED_FORMAT = 'tabhaus-safestorage-v1';

function canEncrypt(): boolean {
  try {
    return Boolean(safeStorage?.isEncryptionAvailable());
  } catch {
    return false;
  }
}

export function encodeCredentialFile(credentials: SavedCredential[]): string {
  const json = JSON.stringify(credentials, null, 2);
  if (!canEncrypt()) return json;
  return JSON.stringify({ format: ENCRYPTED_FORMAT, data: safeStorage.encryptString(json).toString('base64') });
}

export function decodeCredentialFile(raw: string): SavedCredential[] {
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed as SavedCredential[];
  if (parsed?.format === ENCRYPTED_FORMAT && typeof parsed.data === 'string') {
    return JSON.parse(safeStorage.decryptString(Buffer.from(parsed.data, 'base64'))) as SavedCredential[];
  }
  return [];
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
      const userData =
        app && typeof app.getPath === 'function'
          ? app.getPath('userData')
          : path.join(os.homedir(), '.agent-browser');
      this.filePath = path.join(userData, 'agent-passwords.json');
    }
  }

  /** A custom data folder (tests) must never read or write the real one. */
  private getCandidatePaths(): string[] {
    if (process.env.AGENT_BROWSER_USER_DATA) return [this.filePath];
    return Array.from(new Set([this.filePath, path.join(os.homedir(), '.agent-browser', 'agent-passwords.json')]));
  }

  /** True when saved passwords are encrypted at rest on this computer. */
  public isEncrypted(): boolean {
    return canEncrypt();
  }

  public async getCredentials(): Promise<SavedCredential[]> {
    for (const p of this.getCandidatePaths()) {
      try {
        const data = await fs.readFile(p, 'utf-8');
        const parsed = decodeCredentialFile(data);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Encrypt a plain file left by an older version the first time it is read.
          if (p === this.filePath && data.trimStart().startsWith('[') && canEncrypt()) {
            await this.saveCredentials(parsed).catch(() => {});
          }
          return parsed;
        }
      } catch {}
    }
    return [];
  }

  public async saveCredentials(credentials: SavedCredential[]): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, encodeCredentialFile(credentials), { encoding: 'utf-8', mode: 0o600 });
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
