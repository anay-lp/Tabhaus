import { ipcMain, type WebContents, type WebFrameMain } from 'electron';
import type { PasswordManager, SavedCredential } from './passwordManager';
import { profileManager } from './profileManager';

/** Sign-in hosts that belong to another site's accounts. */
const RELATED: Array<[RegExp, string[]]> = [
  [/(^|\.)registerdisney\.go\.com$/, ['espn.com', 'disneyplus.com', 'go.com', 'disney.com']],
  [/(^|\.)login\.yahoo\.com$/, ['yahoo.com']],
  [/(^|\.)login\.live\.com$|(^|\.)login\.microsoftonline\.com$/, ['live.com', 'outlook.com', 'microsoft.com', 'office.com']],
  [/(^|\.)accounts\.google\.com$/, ['google.com', 'gmail.com', 'youtube.com']],
];

const bare = (h: string) => h.toLowerCase().replace(/^(www|m|login|accounts|auth|signin|id|secure)\./, '');
const within = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

function hostOf(url: string): string {
  try {
    return new URL(/:\/\//.test(url) ? url : `https://${url}`).hostname;
  } catch {
    return '';
  }
}

/** Credentials may only be used on HTTPS (or this computer), and only on the site they were saved for. */
export function credentialsFor(pageUrl: string, all: SavedCredential[]): SavedCredential[] {
  let u: URL;
  try {
    u = new URL(pageUrl);
  } catch {
    return [];
  }
  const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return [];
  const here = bare(u.hostname);
  const related = RELATED.find(([re]) => re.test(u.hostname))?.[1] ?? [];
  const seen = new Set<string>();
  return all.filter((c) => {
    const saved = bare(hostOf(c.url) || hostOf(c.name));
    if (!saved || !c.username || !c.password || !(saved.includes('.') || saved === 'localhost')) return false;
    // A bare suffix such as "co.uk" must never match every site under it.
    if (saved.split('.').length === 2 && /^(co|com|org|net|gov|ac)\.[a-z]{2}$/.test(saved)) return false;
    if (!within(saved, here) && !related.some((r) => within(saved, r))) return false;
    const key = c.username.toLowerCase();
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

export function preferred(list: SavedCredential[]): SavedCredential | undefined {
  const own = profileManager.getProfile().email.toLowerCase();
  return list.find((c) => c.username.toLowerCase() === own) ?? list[0];
}

const formFrames = new WeakMap<WebContents, Map<number, { url: string; count: number; hasPassword: boolean }>>();

const alive = (f: WebFrameMain | null | undefined): f is WebFrameMain => {
  try {
    return Boolean(f && !f.isDestroyed());
  } catch {
    return false;
  }
};

/** Frames that currently show a sign-in form, the top document included. */
export function loginForms(wc: WebContents): Array<{ frame: WebFrameMain; count: number; hasPassword: boolean }> {
  const map = formFrames.get(wc);
  if (!map || wc.isDestroyed()) return [];
  return wc.mainFrame.framesInSubtree
    .filter(alive)
    .map((frame) => ({ frame, state: map.get(frame.frameTreeNodeId) }))
    .filter((x) => x.state && x.state.url === x.frame.url)
    .map((x) => ({ frame: x.frame, count: x.state!.count, hasPassword: x.state!.hasPassword }));
}

export class Autofill {
  constructor(
    private readonly passwords: PasswordManager,
    private readonly onForms: (wc: WebContents, accounts: SavedCredential[], present: boolean) => void
  ) {}

  private async matches(url: string): Promise<SavedCredential[]> {
    return credentialsFor(url, await this.passwords.getCredentials());
  }

  /** Every request is answered for the frame that really sent it; the page cannot name another site. */
  public register(): void {
    ipcMain.handle('autofill:form', async (event, present: boolean, hasPassword: boolean) => {
      const frame = event.senderFrame;
      if (!alive(frame)) return null;
      const list = await this.matches(frame.url);
      if (!alive(frame)) return null;
      const map = formFrames.get(event.sender) ?? new Map();
      if (present) map.set(frame.frameTreeNodeId, { url: frame.url, count: list.length, hasPassword: Boolean(hasPassword) });
      else map.delete(frame.frameTreeNodeId);
      formFrames.set(event.sender, map);
      if (present || frame === event.sender.mainFrame) this.onForms(event.sender, list, present);
      // Usernames only. A password is handed over when one account is actually filled.
      const best = preferred(list);
      return { accounts: list.map((c) => ({ id: c.id, username: c.username })), preferred: best?.id ?? null };
    });
    ipcMain.handle('autofill:secret', async (event, id: string) => {
      const frame = event.senderFrame;
      if (!alive(frame)) return null;
      const c = (await this.matches(frame.url)).find((x) => x.id === id);
      return c ? { username: c.username, password: c.password } : null;
    });
    ipcMain.handle('autofill:profile', (event) => {
      const frame = event.senderFrame;
      // Contact details are offered on the page itself, not inside third-party frames.
      if (!alive(frame) || frame !== event.sender.mainFrame || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(frame.url)) return null;
      const p = profileManager.getProfile();
      return {
        email: p.email, tel: p.phone, name: p.fullName, 'given-name': p.firstName, 'family-name': p.lastName,
        'street-address': p.address, 'address-line1': p.address, 'postal-code': p.postalCode, 'address-level2': p.city, 'country-name': p.country,
      };
    });
  }

  /** Fills (and optionally submits) the sign-in form wherever it is on the page. */
  public async fill(wc: WebContents, username?: string, submit = false): Promise<string | null> {
    for (const { frame } of loginForms(wc)) {
      const list = await this.matches(frame.url);
      const c = username ? list.find((x) => x.username === username) : preferred(list);
      if (!c || !alive(frame)) continue;
      frame.send('autofill:now', { id: c.id, submit });
      return c.username;
    }
    return null;
  }

  public async accountFor(wc: WebContents): Promise<string | null> {
    for (const { frame } of loginForms(wc)) {
      const best = preferred(await this.matches(frame.url));
      if (best) return best.username;
    }
    return null;
  }
}
