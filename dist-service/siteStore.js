"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.siteStore = void 0;
exports.normalizeSite = normalizeSite;
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const jsonStore_1 = require("./jsonStore");
/** Accepts "acme.com", "https://acme.com/blog/wp-admin"; returns the site root, or null. */
function normalizeSite(input) {
    const raw = input.trim().replace(/^[-*•\d.)\s]+(?=\S+\.)/, '');
    if (!raw)
        return null;
    try {
        const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
        if (!local && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname))
            return null;
        return (u.origin + u.pathname.replace(/\/wp-(admin|login).*$/i, '')).replace(/\/+$/, '');
    }
    catch {
        return null;
    }
}
class SiteStore {
    store = new jsonStore_1.JsonStore(() => node_path_1.default.join((0, env_1.userDataDir)(), 'client-sites.json'), () => [], Array.isArray);
    async getAll() {
        return (await this.store.load()).map((s) => ({ ...s }));
    }
    async add(input) {
        const url = normalizeSite(input);
        if (!url)
            throw new Error(`"${input.trim().slice(0, 60)}" is not a website address.`);
        const list = await this.store.load();
        if (!list.some((s) => s.url === url))
            list.push({ id: `site-${Date.now()}-${list.length}`, url });
        await this.store.save();
        return this.getAll();
    }
    async remove(id) {
        await this.store.replace((await this.store.load()).filter((s) => s.id !== id));
        return this.getAll();
    }
}
exports.siteStore = new SiteStore();
