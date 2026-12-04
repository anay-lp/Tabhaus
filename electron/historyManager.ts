import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface HistoryItem {
  id: string;
  title: string;
  url: string;
  timestamp: number;
  visitCount: number;
}

export class HistoryManager {
  private filePath: string;
  private cache: HistoryItem[] | null = null;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'browser-history.json');
  }

  async load(): Promise<HistoryItem[]> {
    if (this.cache) return this.cache;
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      this.cache = JSON.parse(raw);
      return this.cache || [];
    } catch {
      this.cache = [];
      return [];
    }
  }

  private async save(): Promise<void> {
    if (!this.cache) return;
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      await fs.writeFile(this.filePath, JSON.stringify(this.cache.slice(0, 2000), null, 2), 'utf-8');
    } catch {
      // Ignore write errors
    }
  }

  async addEntry(title: string, url: string): Promise<HistoryItem | null> {
    if (!url || url === 'agent://home' || url === 'about:blank' || url.startsWith('agent://')) {
      return null;
    }

    const items = await this.load();
    const cleanTitle = title || new URL(url).hostname || url;
    const existingIndex = items.findIndex((i) => i.url === url);

    let item: HistoryItem;
    if (existingIndex >= 0) {
      item = {
        ...items[existingIndex],
        title: cleanTitle || items[existingIndex].title,
        timestamp: Date.now(),
        visitCount: (items[existingIndex].visitCount || 1) + 1,
      };
      items.splice(existingIndex, 1);
      items.unshift(item);
    } else {
      item = {
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        url,
        timestamp: Date.now(),
        visitCount: 1,
      };
      items.unshift(item);
    }

    this.cache = items.slice(0, 2000);
    await this.save();
    return item;
  }

  async importEntries(
    entries: Array<{ title: string; url: string; timestamp?: number; visitCount?: number }>
  ): Promise<number> {
    const items = await this.load();
    const existingByUrl = new Map<string, number>();
    items.forEach((item, idx) => existingByUrl.set(item.url, idx));

    let importedCount = 0;
    for (const entry of entries) {
      if (!entry.url || !entry.url.startsWith('http')) continue;
      let fallbackTitle = entry.url;
      try {
        fallbackTitle = new URL(entry.url).hostname;
      } catch {}
      const cleanTitle = (entry.title || '').trim() || fallbackTitle;
      const ts = entry.timestamp && entry.timestamp > 0 ? entry.timestamp : Date.now();
      const visits = entry.visitCount && entry.visitCount > 0 ? entry.visitCount : 1;

      const idx = existingByUrl.get(entry.url);
      if (idx !== undefined) {
        if (ts > items[idx].timestamp) {
          items[idx].timestamp = ts;
        }
        items[idx].visitCount = Math.max(items[idx].visitCount || 1, visits);
        if (cleanTitle && !items[idx].title) {
          items[idx].title = cleanTitle;
        }
      } else {
        existingByUrl.set(entry.url, items.length);
        items.push({
          id: `hist-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: cleanTitle,
          url: entry.url,
          timestamp: ts,
          visitCount: visits,
        });
        importedCount++;
      }
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    this.cache = items.slice(0, 2000);
    await this.save();
    return importedCount;
  }

  async deleteEntry(id: string): Promise<boolean> {
    const items = await this.load();
    const initialLen = items.length;
    this.cache = items.filter((i) => i.id !== id);
    if (this.cache.length !== initialLen) {
      await this.save();
      return true;
    }
    return false;
  }

  async clear(): Promise<void> {
    this.cache = [];
    await this.save();
  }

  async search(query: string): Promise<HistoryItem[]> {
    const items = await this.load();
    const q = query.toLowerCase().trim();
    if (!q) return items;
    return items.filter(
      (i) => i.title.toLowerCase().includes(q) || i.url.toLowerCase().includes(q)
    );
  }
}
