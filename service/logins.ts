import type { SavedCredential } from './passwordManager';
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

/** The login to use when a site has several: the one with the person's own email, else the first. */
export function preferred(list: SavedCredential[]): SavedCredential | undefined {
  const own = (profileManager.getProfile().email || '').toLowerCase();
  return list.find((c) => c.username.toLowerCase() === own) ?? list[0];
}
