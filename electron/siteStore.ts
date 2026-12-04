import path from 'node:path';
import { app } from 'electron';
import { JsonStore } from './jsonStore';

export interface ClientSite {
  id: string;
  url: string;
}

/** Accepts "acme.com", "https://acme.com/blog/wp-admin"; returns the site root, or null. */
export function normalizeSite(input: string): string | null {
  const raw = input.trim().replace(/^[-*•\d.)\s]+(?=\S+\.)/, '');
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
    if (!local && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
    return (u.origin + u.pathname.replace(/\/wp-(admin|login).*$/i, '')).replace(/\/+$/, '');
  } catch {
    return null;
  }
}

class SiteStore {
  private store = new JsonStore<ClientSite[]>(() => path.join(app.getPath('userData'), 'client-sites.json'), () => [], Array.isArray);

  public async getAll(): Promise<ClientSite[]> {
    return (await this.store.load()).map((s) => ({ ...s }));
  }

  public async add(input: string): Promise<ClientSite[]> {
    const url = normalizeSite(input);
    if (!url) throw new Error(`"${input.trim().slice(0, 60)}" is not a website address.`);
    const list = await this.store.load();
    if (!list.some((s) => s.url === url)) list.push({ id: `site-${Date.now()}-${list.length}`, url });
    await this.store.save();
    return this.getAll();
  }

  public async remove(id: string): Promise<ClientSite[]> {
    await this.store.replace((await this.store.load()).filter((s) => s.id !== id));
    return this.getAll();
  }
}

export const siteStore = new SiteStore();
