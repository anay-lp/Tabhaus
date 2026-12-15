import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Where macOS, Windows and Linux keep the things Tabhaus looks for. One place, so nothing else guesses. */

export const isMac = process.platform === 'darwin';
export const isWindows = process.platform === 'win32';
export const isLinux = process.platform === 'linux';

/** The first executable called `name` on PATH, or null. Adds .exe/.cmd on Windows. */
export function findOnPath(name: string, envPath = process.env.PATH || process.env.Path || ''): string | null {
  const exts = isWindows ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, name + ext);
      try {
        if (fs.statSync(file).isFile()) return file;
      } catch {
        // not here
      }
    }
  }
  return null;
}

const firstExisting = (list: (string | undefined | null)[]) => list.find((f): f is string => Boolean(f) && fs.existsSync(f!)) ?? null;
const winDir = (v: string) => process.env[v] || '';

/** The Ollama program, if installed. Tabhaus only starts it when nothing is already serving on port 11434. */
export function ollamaBinary(): string | null {
  if (isWindows) {
    return firstExisting([
      path.join(winDir('LOCALAPPDATA'), 'Programs', 'Ollama', 'ollama.exe'),
      path.join(winDir('ProgramFiles'), 'Ollama', 'ollama.exe'),
      findOnPath('ollama'),
    ]);
  }
  if (isMac) {
    return firstExisting(['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama', findOnPath('ollama')]);
  }
  return firstExisting(['/usr/local/bin/ollama', '/usr/bin/ollama', path.join(os.homedir(), '.local', 'bin', 'ollama'), findOnPath('ollama')]);
}

/** Google Chrome itself (not Edge or Chromium), used for the separate sign-in profile. */
export function chromeBinary(): string | null {
  if (isMac) return firstExisting(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']);
  if (isWindows) {
    const rel = path.join('Google', 'Chrome', 'Application', 'chrome.exe');
    return firstExisting([winDir('ProgramFiles'), winDir('ProgramFiles(x86)'), winDir('LOCALAPPDATA')].filter(Boolean).map((d) => path.join(d, rel)));
  }
  return firstExisting(['google-chrome', 'google-chrome-stable'].map((n) => findOnPath(n)));
}

export type HostBrowser = 'edge' | 'chrome' | 'chromium';

/**
 * The browser's own data folder on macOS and Linux, where it looks for NativeMessagingHosts.
 * Windows browsers find connectors through the registry instead (see registryKey).
 */
export function browserDataDir(browser: HostBrowser): string {
  const home = os.homedir();
  if (isMac) {
    const support = path.join(home, 'Library', 'Application Support');
    return path.join(support, browser === 'edge' ? 'Microsoft Edge' : browser === 'chrome' ? path.join('Google', 'Chrome') : 'Chromium');
  }
  const config = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  if (isLinux) return path.join(config, browser === 'edge' ? 'microsoft-edge' : browser === 'chrome' ? 'google-chrome' : 'chromium');
  const local = winDir('LOCALAPPDATA') || path.join(home, 'AppData', 'Local');
  return path.join(local, browser === 'edge' ? path.join('Microsoft', 'Edge', 'User Data') : browser === 'chrome' ? path.join('Google', 'Chrome', 'User Data') : path.join('Chromium', 'User Data'));
}

/** HKCU key under which a Windows browser looks up a native messaging host by name. */
export function registryKey(browser: HostBrowser, host: string): string {
  const vendor = browser === 'edge' ? 'Microsoft\\Edge' : browser === 'chrome' ? 'Google\\Chrome' : 'Chromium';
  return `HKCU\\Software\\${vendor}\\NativeMessagingHosts\\${host}`;
}

/** The manifest path a Windows registry key points at, or null when it is not set. */
export function readRegistryDefault(key: string): string | null {
  if (!isWindows) return null;
  try {
    const out = execFileSync('reg', ['query', key, '/ve'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /REG_SZ\s+(.+)\s*$/m.exec(out);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

export function writeRegistryDefault(key: string, value: string): void {
  execFileSync('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true, stdio: 'ignore' });
}

/**
 * The private channel between the extension's connector and the service: a socket file only this user
 * can open on macOS and Linux, a named pipe on Windows (where a socket file path does not work).
 */
export function bridgeAddress(userData: string): string {
  if (!isWindows) return path.join(userData, 'chrome.sock');
  // Each data folder (the app, or a test copy) gets its own pipe.
  let h = 0;
  for (const c of userData.toLowerCase()) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  return `\\\\.\\pipe\\ingle-${os.userInfo().username.replace(/[^\w.-]/g, '_')}-${h.toString(16)}`;
}
