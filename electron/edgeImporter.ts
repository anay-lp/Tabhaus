import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import type { HistoryManager } from './historyManager';
import type { PasswordManager, SavedCredential } from './passwordManager';

const execFileAsync = promisify(execFile);

export interface EdgeBookmarkItem {
  id: string;
  title: string;
  url: string;
  folder?: string;
}

export interface AutofillItem {
  name: string;
  value: string;
  count: number;
}

export interface BrowserSourceInfo {
  id: string;
  name: string;
  icon: string;
  detected: boolean;
  profilePath?: string;
}

export interface DirectImportOptions {
  sourceBrowser: string;
  passwords: boolean;
  bookmarks: boolean;
  autofill: boolean;
  history: boolean;
}

export interface EdgeImportResult {
  ok: boolean;
  message: string;
  passwordsAdded: number;
  passwordsUpdated: number;
  bookmarksImported: number;
  historyImported?: number;
  autofillImported?: number;
  detectedProfiles: string[];
}

export class EdgeImporter {
  private passwordManager: PasswordManager;
  private historyManager?: HistoryManager;

  constructor(passwordManager: PasswordManager, historyManager?: HistoryManager) {
    this.passwordManager = passwordManager;
    this.historyManager = historyManager;
  }

  private getUserDataDir(): string {
    return app && typeof app.getPath === 'function'
      ? app.getPath('userData')
      : path.join(os.homedir(), '.agent-browser');
  }

  private getAppSupportBases(): string[] {
    const bases = new Set<string>();
    const home = os.homedir();
    if (process.platform === 'darwin') {
      bases.add(path.join(home, 'Library', 'Application Support'));
      try {
        if (app && typeof app.getPath === 'function') {
          bases.add(app.getPath('appData'));
        }
      } catch {}
    }
    return Array.from(bases);
  }

  public getEdgeUserDataPaths(): string[] {
    const home = os.homedir();
    const candidatePaths = new Set<string>();

    if (process.platform === 'darwin') {
      for (const appSupport of this.getAppSupportBases()) {
        candidatePaths.add(path.join(appSupport, 'Microsoft Edge'));
        candidatePaths.add(path.join(appSupport, 'Microsoft Edge Beta'));
        candidatePaths.add(path.join(appSupport, 'Microsoft Edge Canary'));
        candidatePaths.add(path.join(appSupport, 'Microsoft Edge Dev'));
        candidatePaths.add(path.join(appSupport, 'Microsoft', 'Edge'));
      }
      candidatePaths.add(
        path.join(
          home,
          'Library',
          'Containers',
          'com.microsoft.edgemac',
          'Data',
          'Library',
          'Application Support',
          'Microsoft Edge'
        )
      );
      candidatePaths.add(
        path.join(
          home,
          'Library',
          'Containers',
          'com.microsoft.edgemac.Beta',
          'Data',
          'Library',
          'Application Support',
          'Microsoft Edge Beta'
        )
      );
      candidatePaths.add(
        path.join(
          home,
          'Library',
          'Containers',
          'com.microsoft.edgemac.Dev',
          'Data',
          'Library',
          'Application Support',
          'Microsoft Edge Dev'
        )
      );
      candidatePaths.add(
        path.join(
          home,
          'Library',
          'Containers',
          'com.microsoft.edgemac.Canary',
          'Data',
          'Library',
          'Application Support',
          'Microsoft Edge Canary'
        )
      );
    } else if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
      candidatePaths.add(path.join(localAppData, 'Microsoft', 'Edge', 'User Data'));
      candidatePaths.add(path.join(localAppData, 'Microsoft', 'Edge Dev', 'User Data'));
      candidatePaths.add(path.join(localAppData, 'Microsoft', 'Edge Canary', 'User Data'));
    } else {
      candidatePaths.add(path.join(home, '.config', 'microsoft-edge'));
      candidatePaths.add(path.join(home, '.config', 'microsoft-edge-dev'));
    }

    return Array.from(candidatePaths);
  }

  public getChromeUserDataPaths(): string[] {
    const home = os.homedir();
    const candidatePaths = new Set<string>();

    if (process.platform === 'darwin') {
      for (const appSupport of this.getAppSupportBases()) {
        candidatePaths.add(path.join(appSupport, 'Google', 'Chrome'));
        candidatePaths.add(path.join(appSupport, 'Google', 'Chrome Beta'));
        candidatePaths.add(path.join(appSupport, 'Google', 'Chrome Dev'));
        candidatePaths.add(path.join(appSupport, 'Google', 'Chrome Canary'));
        candidatePaths.add(path.join(appSupport, 'Chromium'));
      }
    } else if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
      candidatePaths.add(path.join(localAppData, 'Google', 'Chrome', 'User Data'));
      candidatePaths.add(path.join(localAppData, 'Chromium', 'User Data'));
    } else {
      candidatePaths.add(path.join(home, '.config', 'google-chrome'));
      candidatePaths.add(path.join(home, '.config', 'chromium'));
    }

    return Array.from(candidatePaths);
  }

  private async hasProfileFiles(dirPath: string): Promise<boolean> {
    for (const marker of ['Bookmarks', 'History', 'Login Data', 'Preferences']) {
      try {
        await fs.access(path.join(dirPath, marker));
        return true;
      } catch {}
    }
    return false;
  }

  private async detectChromiumProfiles(basePaths: string[]): Promise<string[]> {
    const detected = new Set<string>();
    for (const base of basePaths) {
      try {
        if (await this.hasProfileFiles(base)) {
          detected.add(base);
        }
        const entries = await fs.readdir(base);
        for (const name of entries) {
          if (name.startsWith('.')) continue;
          const fullPath = path.join(base, name);
          try {
            const st = await fs.stat(fullPath);
            if (!st.isDirectory()) continue;
            if (
              name === 'Default' ||
              name.startsWith('Profile ') ||
              (await this.hasProfileFiles(fullPath))
            ) {
              detected.add(fullPath);
            }
          } catch {}
        }
      } catch {
        // Directory does not exist or permission restricted
      }
    }
    return Array.from(detected);
  }

  public async detectAvailableProfiles(): Promise<string[]> {
    return this.detectChromiumProfiles(this.getEdgeUserDataPaths());
  }

  public async getAvailableBrowserSources(): Promise<BrowserSourceInfo[]> {
    const sources: BrowserSourceInfo[] = [];

    const edgeProfiles = await this.detectChromiumProfiles(this.getEdgeUserDataPaths());
    sources.push({
      id: 'edge',
      name: 'Microsoft Edge',
      icon: 'edge',
      detected: edgeProfiles.length > 0,
      profilePath: edgeProfiles[0],
    });

    const chromeProfiles = await this.detectChromiumProfiles(this.getChromeUserDataPaths());
    sources.push({
      id: 'chrome',
      name: 'Google Chrome',
      icon: 'chrome',
      detected: chromeProfiles.length > 0,
      profilePath: chromeProfiles[0],
    });

    if (process.platform === 'darwin') {
      const safariDir = path.join(os.homedir(), 'Library', 'Safari');
      let safariDetected = false;
      try {
        await fs.access(safariDir);
        safariDetected = true;
      } catch {}
      sources.push({
        id: 'safari',
        name: 'Apple Safari',
        icon: 'safari',
        detected: safariDetected,
        profilePath: safariDetected ? safariDir : undefined,
      });
    }

    return sources;
  }

  private async copySqliteToTemp(dbPath: string): Promise<{ tempDir: string; tempDbPath: string }> {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-import-'));
    const tempDbPath = path.join(tempDir, path.basename(dbPath));
    await fs.copyFile(dbPath, tempDbPath);
    for (const suffix of ['-wal', '-shm']) {
      try {
        await fs.copyFile(`${dbPath}${suffix}`, `${tempDbPath}${suffix}`);
      } catch {}
    }
    return { tempDir, tempDbPath };
  }

  private async querySqliteJson<T = Record<string, unknown>>(dbPath: string, sql: string): Promise<T[]> {
    let tempDir = '';
    try {
      const copied = await this.copySqliteToTemp(dbPath);
      tempDir = copied.tempDir;
      const { stdout } = await execFileAsync(process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3', ['-readonly', '-json', copied.tempDbPath, sql], {
        maxBuffer: 10 * 1024 * 1024,
      });
      if (!stdout || !stdout.trim()) return [];
      return JSON.parse(stdout) as T[];
    } finally {
      if (tempDir) {
        await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  public async extractChromiumBookmarks(profileDir: string): Promise<EdgeBookmarkItem[]> {
    const bookmarksPath = path.join(profileDir, 'Bookmarks');
    const items: EdgeBookmarkItem[] = [];

    try {
      const raw = await fs.readFile(bookmarksPath, 'utf-8');
      const data = JSON.parse(raw);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const traverse = (node: any, folderName?: string) => {
        if (!node) return;
        if (node.type === 'url' && node.url) {
          items.push({
            id: node.id || String(items.length + 1),
            title: node.name || node.url,
            url: node.url,
            folder: folderName,
          });
        }
        if (node.children && Array.isArray(node.children)) {
          const currentFolder = node.name || folderName;
          for (const child of node.children) {
            traverse(child, currentFolder);
          }
        }
      };

      if (data.roots) {
        if (data.roots.bookmark_bar) traverse(data.roots.bookmark_bar, 'Bookmarks Bar');
        if (data.roots.other) traverse(data.roots.other, 'Other Bookmarks');
        if (data.roots.synced) traverse(data.roots.synced, 'Mobile Bookmarks');
      }
    } catch {
      // Bookmarks file not accessible or unparseable
    }

    return items;
  }

  private async extractSafariBookmarks(): Promise<EdgeBookmarkItem[]> {
    const plistPath = path.join(os.homedir(), 'Library', 'Safari', 'Bookmarks.plist');
    const items: EdgeBookmarkItem[] = [];
    try {
      const { stdout } = await execFileAsync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], {
        maxBuffer: 10 * 1024 * 1024,
      });
      const data = JSON.parse(stdout);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const traverse = (node: any, folderName?: string) => {
        if (!node) return;
        if (node.WebBookmarkType === 'WebBookmarkTypeLeaf' && node.URLString) {
          items.push({
            id: node.WebBookmarkUUID || String(items.length + 1),
            title: node.URIDictionary?.title || node.URLString,
            url: node.URLString,
            folder: folderName,
          });
        }
        if (Array.isArray(node.Children)) {
          const nextFolder = node.Title || folderName;
          for (const child of node.Children) {
            traverse(child, nextFolder);
          }
        }
      };
      traverse(data, 'Safari');
    } catch {
      // Permission denied (Full Disk Access) or file missing
    }
    return items;
  }

  public async getSavedBookmarks(): Promise<EdgeBookmarkItem[]> {
    const filePath = path.join(this.getUserDataDir(), 'imported-bookmarks.json');
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(raw) as EdgeBookmarkItem[];
    } catch {
      return [];
    }
  }

  private async saveBookmarks(newBookmarks: EdgeBookmarkItem[]): Promise<number> {
    if (newBookmarks.length === 0) return 0;
    const filePath = path.join(this.getUserDataDir(), 'imported-bookmarks.json');
    const existing = await this.getSavedBookmarks();
    const seen = new Set(existing.map((b) => b.url));
    let added = 0;
    for (const b of newBookmarks) {
      if (!b.url || seen.has(b.url)) continue;
      seen.add(b.url);
      existing.push(b);
      added++;
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(existing, null, 2), 'utf-8');
    return added;
  }

  private async extractChromiumHistory(
    profileDir: string
  ): Promise<Array<{ title: string; url: string; timestamp: number; visitCount: number }>> {
    const historyDb = path.join(profileDir, 'History');
    try {
      await fs.access(historyDb);
    } catch {
      return [];
    }
    try {
      const rows = await this.querySqliteJson<{
        url: string;
        title: string;
        visit_count: number;
        last_visit_time: number;
      }>(
        historyDb,
        "SELECT url, title, visit_count, last_visit_time FROM urls WHERE url LIKE 'http%' ORDER BY last_visit_time DESC LIMIT 500;"
      );
      return rows.map((r) => {
        // Chromium stores microseconds since 1601-01-01
        const unixMs =
          r.last_visit_time && r.last_visit_time > 11644473600000000
            ? Math.round(r.last_visit_time / 1000 - 11644473600000)
            : Date.now();
        return {
          title: r.title || r.url,
          url: r.url,
          timestamp: unixMs,
          visitCount: r.visit_count || 1,
        };
      });
    } catch {
      return [];
    }
  }

  private async extractSafariHistory(): Promise<
    Array<{ title: string; url: string; timestamp: number; visitCount: number }>
  > {
    const historyDb = path.join(os.homedir(), 'Library', 'Safari', 'History.db');
    try {
      await fs.access(historyDb);
    } catch {
      return [];
    }
    try {
      const rows = await this.querySqliteJson<{
        url: string;
        title: string;
        visit_count: number;
        visit_time: number;
      }>(
        historyDb,
        "SELECT hi.url, hv.title, hi.visit_count, hv.visit_time FROM history_items hi LEFT JOIN history_visits hv ON hv.history_item = hi.id WHERE hi.url LIKE 'http%' ORDER BY hv.visit_time DESC LIMIT 500;"
      );
      // Safari stores seconds since 2001-01-01 (CFAbsoluteTime)
      return rows.map((r) => ({
        title: r.title || r.url,
        url: r.url,
        timestamp: r.visit_time ? Math.round((r.visit_time + 978307200) * 1000) : Date.now(),
        visitCount: r.visit_count || 1,
      }));
    } catch {
      return [];
    }
  }

  private async extractChromiumAutofill(profileDir: string): Promise<AutofillItem[]> {
    const webDataDb = path.join(profileDir, 'Web Data');
    try {
      await fs.access(webDataDb);
    } catch {
      return [];
    }
    try {
      const rows = await this.querySqliteJson<{ name: string; value: string; count: number }>(
        webDataDb,
        'SELECT name, value, count FROM autofill ORDER BY count DESC LIMIT 200;'
      );
      return rows.filter((r) => r.name && r.value);
    } catch {
      return [];
    }
  }

  private async saveAutofill(items: AutofillItem[]): Promise<number> {
    if (items.length === 0) return 0;
    const filePath = path.join(this.getUserDataDir(), 'imported-autofill.json');
    let existing: AutofillItem[] = [];
    try {
      existing = JSON.parse(await fs.readFile(filePath, 'utf-8')) as AutofillItem[];
    } catch {}
    const seen = new Set(existing.map((a) => `${a.name}::${a.value}`));
    let added = 0;
    for (const item of items) {
      const key = `${item.name}::${item.value}`;
      if (!seen.has(key)) {
        seen.add(key);
        existing.push(item);
        added++;
      }
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(existing, null, 2), 'utf-8');
    return added;
  }

  private async getMacKeychainSecret(serviceName: string): Promise<string | null> {
    if (process.platform !== 'darwin') return null;
    try {
      const { stdout } = await execFileAsync(
        '/usr/bin/security',
        ['find-generic-password', '-w', '-s', serviceName],
        { timeout: 30000 }
      );
      return stdout.trim() || null;
    } catch {
      return null;
    }
  }

  private decryptMacChromiumPassword(encryptedHex: string, derivedKey: Buffer): string | null {
    if (!encryptedHex) return null;
    const buf = Buffer.from(encryptedHex, 'hex');
    if (buf.length < 4) return null;

    const prefix = buf.subarray(0, 3).toString('utf8');
    if (prefix !== 'v10' && prefix !== 'v11') {
      return null;
    }

    const ciphertext = buf.subarray(3);
    if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
      return null;
    }

    try {
      const iv = Buffer.alloc(16, 0x20); // 16 spaces
      const decipher = crypto.createDecipheriv('aes-128-cbc', derivedKey, iv);
      let decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

      // Chromium 127+ prepends a 32-byte SHA-256 host hash before the password on macOS
      if (decrypted.length > 32) {
        const first32HasControl = decrypted
          .subarray(0, 32)
          .some((b) => b < 0x20 || b === 0x7f);
        const after32Text = decrypted.subarray(32).toString('utf8');
        if (first32HasControl && /^[\x20-\x7E\u00A0-\uFFFF]+$/.test(after32Text)) {
          return after32Text;
        }
      }

      const text = decrypted.toString('utf8');
      if (!text || text.includes('\uFFFD')) return null;
      return text;
    } catch {
      return null;
    }
  }

  private async extractChromiumPasswords(
    profileDir: string,
    browser: 'edge' | 'chrome'
  ): Promise<{
    credentials: Array<Omit<SavedCredential, 'id' | 'createdAt'>>;
    keychainBlocked: boolean;
  }> {
    const loginDb = path.join(profileDir, 'Login Data');
    try {
      await fs.access(loginDb);
    } catch {
      return { credentials: [], keychainBlocked: false };
    }

    const rows = await this.querySqliteJson<{
      origin_url: string;
      username_value: string;
      password_hex: string;
    }>(
      loginDb,
      "SELECT origin_url, username_value, hex(password_value) AS password_hex FROM logins WHERE blacklisted_by_user = 0 AND username_value != '';"
    ).catch(() => []);

    if (rows.length === 0) {
      return { credentials: [], keychainBlocked: false };
    }

    if (process.platform !== 'darwin') {
      return { credentials: [], keychainBlocked: true };
    }

    const serviceCandidates =
      browser === 'edge'
        ? ['Microsoft Edge Safe Storage', 'Edge Safe Storage']
        : ['Chrome Safe Storage', 'Chromium Safe Storage'];

    let secret: string | null = null;
    for (const svc of serviceCandidates) {
      secret = await this.getMacKeychainSecret(svc);
      if (secret) break;
    }

    if (!secret) {
      return { credentials: [], keychainBlocked: true };
    }

    const derivedKey = crypto.pbkdf2Sync(secret, 'saltysalt', 1003, 16, 'sha1');
    const credentials: Array<Omit<SavedCredential, 'id' | 'createdAt'>> = [];

    for (const row of rows) {
      if (!row.origin_url || !row.username_value || !row.password_hex) continue;
      const password = this.decryptMacChromiumPassword(row.password_hex, derivedKey);
      if (!password) continue;

      let name = row.origin_url;
      try {
        name = new URL(row.origin_url).hostname.replace(/^www\./, '');
      } catch {}

      credentials.push({
        name,
        url: row.origin_url,
        username: row.username_value,
        password,
      });
    }

    return { credentials, keychainBlocked: false };
  }

  public async importBrowserDataDirect(
    options: DirectImportOptions
  ): Promise<EdgeImportResult> {
    const browser = (options.sourceBrowser || 'edge').toLowerCase();
    const browserDisplayName =
      browser === 'chrome'
        ? 'Google Chrome'
        : browser === 'safari'
        ? 'Apple Safari'
        : 'Microsoft Edge';

    let passwordsAdded = 0;
    let passwordsUpdated = 0;
    let bookmarksImported = 0;
    let historyImported = 0;
    let autofillImported = 0;
    const detectedProfiles: string[] = [];
    const warnings: string[] = [];

    if (browser === 'edge' || browser === 'chrome') {
      const basePaths =
        browser === 'edge' ? this.getEdgeUserDataPaths() : this.getChromeUserDataPaths();
      const profiles = await this.detectChromiumProfiles(basePaths);
      detectedProfiles.push(...profiles);

      if (profiles.length === 0) {
        return {
          ok: false,
          message: `No ${browserDisplayName} profile directory found on this Mac.`,
          passwordsAdded: 0,
          passwordsUpdated: 0,
          bookmarksImported: 0,
          historyImported: 0,
          autofillImported: 0,
          detectedProfiles: [],
        };
      }

      const allBookmarks: EdgeBookmarkItem[] = [];
      const allHistory: Array<{
        title: string;
        url: string;
        timestamp: number;
        visitCount: number;
      }> = [];
      const allAutofill: AutofillItem[] = [];
      const allCredentials: Array<Omit<SavedCredential, 'id' | 'createdAt'>> = [];
      let keychainBlocked = false;

      for (const profileDir of profiles) {
        if (options.bookmarks) {
          allBookmarks.push(...(await this.extractChromiumBookmarks(profileDir)));
        }
        if (options.history) {
          allHistory.push(...(await this.extractChromiumHistory(profileDir)));
        }
        if (options.autofill) {
          allAutofill.push(...(await this.extractChromiumAutofill(profileDir)));
        }
        if (options.passwords) {
          const pwRes = await this.extractChromiumPasswords(profileDir, browser);
          allCredentials.push(...pwRes.credentials);
          if (pwRes.keychainBlocked) keychainBlocked = true;
        }
      }

      if (options.bookmarks) {
        bookmarksImported = await this.saveBookmarks(allBookmarks);
      }
      if (options.history && this.historyManager && allHistory.length > 0) {
        historyImported = await this.historyManager.importEntries(allHistory);
      }
      if (options.autofill) {
        autofillImported = await this.saveAutofill(allAutofill);
      }
      if (options.passwords && allCredentials.length > 0) {
        const pwResult = await this.passwordManager.importCredentials(allCredentials);
        passwordsAdded = pwResult.added;
        passwordsUpdated = pwResult.updated;
      } else if (options.passwords && keychainBlocked) {
        warnings.push(
          'macOS Keychain access was denied or unavailable for decrypting passwords (use CSV export as an alternative)'
        );
      }
    } else if (browser === 'safari') {
      const safariDir = path.join(os.homedir(), 'Library', 'Safari');
      detectedProfiles.push(safariDir);

      if (options.bookmarks) {
        const safariBookmarks = await this.extractSafariBookmarks();
        bookmarksImported = await this.saveBookmarks(safariBookmarks);
      }
      if (options.history && this.historyManager) {
        const safariHistory = await this.extractSafariHistory();
        if (safariHistory.length > 0) {
          historyImported = await this.historyManager.importEntries(safariHistory);
        }
      }
      if (options.passwords) {
        warnings.push(
          'Safari passwords require exporting a CSV from Safari Settings → Passwords → Export All Passwords'
        );
      }
      if (
        (options.bookmarks && bookmarksImported === 0) ||
        (options.history && historyImported === 0)
      ) {
        warnings.push(
          'macOS may require Full Disk Access for this app to read Safari files'
        );
      }
    }

    const parts: string[] = [];
    if (options.passwords) parts.push(`${passwordsAdded + passwordsUpdated} passwords`);
    if (options.bookmarks) parts.push(`${bookmarksImported} new bookmarks`);
    if (options.history) parts.push(`${historyImported} history items`);
    if (options.autofill) parts.push(`${autofillImported} autofill entries`);

    const summary = parts.length > 0 ? parts.join(', ') : '0 items';
    const warningSuffix = warnings.length > 0 ? ` (${warnings.join('; ')})` : '';

    return {
      ok: true,
      message: `Imported from ${browserDisplayName}: ${summary}.${warningSuffix}`,
      passwordsAdded,
      passwordsUpdated,
      bookmarksImported,
      historyImported,
      autofillImported,
      detectedProfiles,
    };
  }

  public parseCsvPasswords(
    csvContent: string
  ): Array<Omit<SavedCredential, 'id' | 'createdAt'>> {
    const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];

    const headers = this.parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
    const nameIdx = headers.findIndex((h) => h.includes('name') || h.includes('title'));
    const urlIdx = headers.findIndex((h) => h.includes('url') || h.includes('site'));
    const userIdx = headers.findIndex(
      (h) => h.includes('user') || h.includes('login') || h.includes('email')
    );
    const passIdx = headers.findIndex((h) => h.includes('pass'));

    if (urlIdx === -1 || userIdx === -1 || passIdx === -1) {
      return [];
    }

    const credentials: Array<Omit<SavedCredential, 'id' | 'createdAt'>> = [];

    for (let i = 1; i < lines.length; i++) {
      const cols = this.parseCsvLine(lines[i]);
      if (cols.length < 3) continue;

      const rawUrl = (cols[urlIdx] || '').trim();
      const username = (cols[userIdx] || '').trim();
      const password = (cols[passIdx] || '').trim();
      let name = (nameIdx !== -1 ? cols[nameIdx] : '') || '';

      if (!rawUrl || !username) continue;

      if (!name) {
        try {
          name = new URL(rawUrl).hostname.replace(/^www\./, '');
        } catch {
          name = rawUrl;
        }
      }

      credentials.push({
        name,
        url: rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`,
        username,
        password,
      });
    }

    return credentials;
  }

  private parseCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  }

  public async importFromCsvContent(csvContent: string): Promise<EdgeImportResult> {
    const creds = this.parseCsvPasswords(csvContent);
    if (creds.length === 0) {
      return {
        ok: false,
        message: 'No valid passwords found in the selected CSV file.',
        passwordsAdded: 0,
        passwordsUpdated: 0,
        bookmarksImported: 0,
        detectedProfiles: [],
      };
    }

    const { added, updated } = await this.passwordManager.importCredentials(creds);
    return {
      ok: true,
      message: `Successfully imported ${added} new password(s) and updated ${updated} existing from CSV.`,
      passwordsAdded: added,
      passwordsUpdated: updated,
      bookmarksImported: 0,
      detectedProfiles: [],
    };
  }

  public async importFromCustomFolder(
    selectedDir: string,
    options: DirectImportOptions
  ): Promise<EdgeImportResult> {
    const browser: 'edge' | 'chrome' =
      (options.sourceBrowser || '').toLowerCase() === 'chrome' ? 'chrome' : 'edge';
    const browserDisplayName = browser === 'chrome' ? 'Google Chrome' : 'Microsoft Edge';

    const profiles = await this.detectChromiumProfiles([selectedDir]);
    if (profiles.length === 0) {
      return {
        ok: false,
        message: `No ${browserDisplayName} profile files (Bookmarks, History, or Login Data) found in "${selectedDir}".`,
        passwordsAdded: 0,
        passwordsUpdated: 0,
        bookmarksImported: 0,
        historyImported: 0,
        autofillImported: 0,
        detectedProfiles: [],
      };
    }

    const allBookmarks: EdgeBookmarkItem[] = [];
    const allHistory: Array<{
      title: string;
      url: string;
      timestamp: number;
      visitCount: number;
    }> = [];
    const allAutofill: AutofillItem[] = [];
    const allCredentials: Array<Omit<SavedCredential, 'id' | 'createdAt'>> = [];
    let keychainBlocked = false;

    for (const profileDir of profiles) {
      if (options.bookmarks) {
        allBookmarks.push(...(await this.extractChromiumBookmarks(profileDir)));
      }
      if (options.history) {
        allHistory.push(...(await this.extractChromiumHistory(profileDir)));
      }
      if (options.autofill) {
        allAutofill.push(...(await this.extractChromiumAutofill(profileDir)));
      }
      if (options.passwords) {
        const pwRes = await this.extractChromiumPasswords(profileDir, browser);
        allCredentials.push(...pwRes.credentials);
        if (pwRes.keychainBlocked) keychainBlocked = true;
      }
    }

    let passwordsAdded = 0;
    let passwordsUpdated = 0;
    let bookmarksImported = 0;
    let historyImported = 0;
    let autofillImported = 0;
    const warnings: string[] = [];

    if (options.bookmarks) {
      bookmarksImported = await this.saveBookmarks(allBookmarks);
    }
    if (options.history && this.historyManager && allHistory.length > 0) {
      historyImported = await this.historyManager.importEntries(allHistory);
    }
    if (options.autofill) {
      autofillImported = await this.saveAutofill(allAutofill);
    }
    if (options.passwords && allCredentials.length > 0) {
      const pwResult = await this.passwordManager.importCredentials(allCredentials);
      passwordsAdded = pwResult.added;
      passwordsUpdated = pwResult.updated;
    } else if (options.passwords && keychainBlocked) {
      warnings.push(
        'macOS Keychain access was denied or unavailable for decrypting passwords (use CSV export as an alternative)'
      );
    }

    const parts: string[] = [];
    if (options.passwords) parts.push(`${passwordsAdded + passwordsUpdated} passwords`);
    if (options.bookmarks) parts.push(`${bookmarksImported} new bookmarks`);
    if (options.history) parts.push(`${historyImported} history items`);
    if (options.autofill) parts.push(`${autofillImported} autofill entries`);

    const summary = parts.length > 0 ? parts.join(', ') : '0 items';
    const warningSuffix = warnings.length > 0 ? ` (${warnings.join('; ')})` : '';

    return {
      ok: true,
      message: `Imported from ${browserDisplayName}: ${summary}.${warningSuffix}`,
      passwordsAdded,
      passwordsUpdated,
      bookmarksImported,
      historyImported,
      autofillImported,
      detectedProfiles: profiles,
    };
  }

  public async importSampleEdgeData(): Promise<EdgeImportResult> {
    return this.importBrowserDataDirect({
      sourceBrowser: 'edge',
      passwords: true,
      bookmarks: true,
      autofill: true,
      history: true,
    });
  }
}
