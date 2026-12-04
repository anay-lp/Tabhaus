import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, session, type BrowserWindow, type CookiesSetDetails } from 'electron';
import { chromium } from 'playwright';
import { chromeBinary } from './platform';

const CHROME = () => chromeBinary() ?? '';
const profileDir = () => path.join(app.getPath('userData'), 'chrome-signin');
let busy = false;

/** example.com for login.example.com; keeps three labels for co.uk style domains. */
export function siteDomain(host: string): string {
  const p = host.split('.');
  return p.slice(/^(co|com|org|net|gov|ac)$/.test(p[p.length - 2] ?? '') && p[p.length - 1].length === 2 ? -3 : -2).join('.');
}

export function cookieBelongs(cookieDomain: string, site: string): boolean {
  const d = cookieDomain.replace(/^\./, '');
  return d === site || d.endsWith(`.${site}`);
}

const exited = (p: ChildProcess) => new Promise<void>((r) => (p.exitCode !== null ? r() : p.once('exit', () => r())));

/**
 * Google refuses sign-in inside embedded browsers. Rather than disguise the app, the user signs in to the
 * site in real Chrome (a separate profile, nothing automated), then that one site's session is copied here.
 * The Google account's own cookies are never copied.
 */
export async function signInWithChrome(win: BrowserWindow, siteUrl: string): Promise<boolean> {
  const host = new URL(siteUrl).hostname;
  const site = siteDomain(host);
  if (busy) return false;
  if (site === 'google.com') {
    await dialog.showMessageBox(win, { type: 'info', message: 'Google does not allow signing in to a Google account inside this app.', detail: 'Open this page in Chrome instead. Sites that offer “Sign in with Google” can be signed in to through Chrome and then used here.' });
    return false;
  }
  if (!chromeBinary()) {
    await dialog.showMessageBox(win, { type: 'info', message: 'Google does not allow signing in inside this app.', detail: 'Install Google Chrome, then sign in again: you sign in there once, and the session is brought back here.' });
    return false;
  }
  busy = true;
  try {
    const ask = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Sign in with Chrome', 'Cancel'],
      cancelId: 1,
      message: `Sign in to ${site} with Chrome?`,
      detail: `Google does not allow its sign-in inside this app. Chrome opens in a separate profile; sign in to ${site} there. Afterwards only ${site}'s session is copied here. Your Google account stays in Chrome.`,
    });
    if (ask.response !== 0) return false;
    const chrome = openChrome(profileDir(), siteUrl);
    const done = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['I have signed in', 'Cancel'],
      cancelId: 1,
      message: `Sign in to ${site} in the Chrome window`,
      detail: 'When you can see your account there, come back and press “I have signed in”.',
    });
    // SIGTERM lets Chrome save its cookies before it closes.
    chrome.kill('SIGTERM');
    await Promise.race([exited(chrome), new Promise((r) => setTimeout(r, 6000))]);
    if (done.response !== 0) return false;
    const n = await copySession(site);
    if (!n) await dialog.showMessageBox(win, { type: 'warning', message: `No ${site} sign-in was found in Chrome.`, detail: 'Make sure you could see your account there before pressing “I have signed in”.' });
    return n > 0;
  } finally {
    busy = false;
  }
}

export function openChrome(dir: string, url: string, extra: string[] = []): ChildProcess {
  const prefs = path.join(dir, 'Default', 'Preferences');
  if (!fs.existsSync(prefs)) {
    fs.mkdirSync(path.dirname(prefs), { recursive: true });
    // "Continue where you left off": without it Chrome forgets session cookies when it closes.
    fs.writeFileSync(prefs, JSON.stringify({ session: { restore_on_startup: 1 } }));
  }
  return spawn(CHROME(), [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', ...extra, url], { stdio: 'ignore' });
}

export async function readCookies(dir: string) {
  const ctx = await chromium.launchPersistentContext(dir, {
    executablePath: CHROME(),
    headless: true,
    args: ['--restore-last-session'],
    // Chrome must read cookies with the same key store it saved them with (Keychain, DPAPI or the Linux keyring).
    ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic'],
  });
  try {
    return await ctx.cookies();
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function copySession(site: string): Promise<number> {
    let n = 0;
    for (const c of await readCookies(profileDir())) {
      if (!cookieBelongs(c.domain, site)) continue;
      const details: CookiesSetDetails = {
        url: `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`,
        name: c.name,
        value: c.value,
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite === 'Strict' ? 'strict' : c.sameSite === 'None' ? 'no_restriction' : 'lax',
        ...(c.domain.startsWith('.') ? { domain: c.domain } : {}),
        ...(c.expires > 0 ? { expirationDate: c.expires } : {}),
      };
      await session.defaultSession.cookies.set(details).then(() => n++, () => {});
    }
    await session.defaultSession.cookies.flushStore();
    return n;
}

/** The site a refused Google sign-in was for. */
export function siteBehindGoogle(rejectedUrl: string, lastSite?: string): string | null {
  try {
    const u = new URL(rejectedUrl);
    for (const key of ['redirect_uri', 'origin', 'app_domain', 'continue']) {
      const v = u.searchParams.get(key);
      const inner = v && /^https:\/\//.test(v) ? new URL(v) : null;
      if (inner && siteDomain(inner.hostname) !== 'google.com') return inner.origin;
      const nested = inner?.searchParams.get('redirect_uri');
      if (nested && /^https:\/\//.test(nested) && siteDomain(new URL(nested).hostname) !== 'google.com') return new URL(nested).origin;
    }
  } catch {
    return lastSite ?? null;
  }
  return lastSite ?? null;
}
