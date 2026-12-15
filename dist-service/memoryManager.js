"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.memoryManager = exports.MemoryManager = exports.MEMORY_CATEGORIES = void 0;
exports.looksSecret = looksSecret;
exports.extractMemories = extractMemories;
exports.isRememberOnly = isRememberOnly;
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const jsonStore_1 = require("./jsonStore");
exports.MEMORY_CATEGORIES = ['profile', 'preference', 'workflow', 'project', 'fact'];
const STOPWORDS = new Set('the and for with that this from what when where who how are was were you your can could would should please into about have has had will just some any all out off get make find'.split(' '));
/** Secrets belong in the password manager, never in plain-text memory that is fed to a model. */
function looksSecret(text) {
    return (/\b(pass(word|code|phrase)?|pwd|secret|api[ _-]?key|access[ _-]?token|private[ _-]?key|cvv|cvc|ssn|social security|social insurance|pin (code|number)|one[- ]time code)\b/i.test(text) ||
        /\b(?:\d[ -]?){13,19}\b/.test(text) ||
        /\b\d{3}-\d{2}-\d{4}\b/.test(text) ||
        /\b(sk|ghp|gho|xox[bap])[-_][A-Za-z0-9_-]{16,}/.test(text));
}
/** Explicit, conservative memory extraction. Only stores what the user stated about themselves. */
function extractMemories(prompt) {
    const text = prompt.trim();
    const out = [];
    const add = (category, key, value) => {
        const v = value.trim().replace(/[.!\s]+$/, '');
        if (v && v.length <= 300)
            out.push({ category, key, value: v });
    };
    const remember = text.match(/^(?:please\s+)?remember\s+(?:that\s+)?([\s\S]+)$/i);
    if (remember) {
        const fact = remember[1].trim();
        const kv = fact.match(/^my\s+([a-z][a-z /_-]{1,40}?)\s+(?:is|are)\s+([\s\S]+)$/i);
        const pref = fact.match(/^i\s+(?:always\s+)?(prefer|like|love|hate|dislike)\s+([\s\S]+)$/i);
        if (kv)
            add('profile', kv[1].toLowerCase(), kv[2]);
        else if (pref)
            add('preference', pref[2].slice(0, 40).toLowerCase(), `${pref[1]}s ${pref[2]}`);
        else
            add('fact', fact.slice(0, 40).toLowerCase(), fact);
    }
    else {
        const prefer = text.match(/\bi\s+(?:always\s+)?prefer\s+([^.!?\n]{2,120})/i);
        if (prefer)
            add('preference', prefer[1].slice(0, 40).toLowerCase(), `prefers ${prefer[1]}`);
        const name = text.match(/\bmy name is\s+([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){0,2})/u);
        if (name)
            add('profile', 'name', name[1]);
    }
    return out.filter((m) => !looksSecret(`${m.key} ${m.value}`));
}
function isRememberOnly(prompt) {
    return /^(?:please\s+)?remember\s+(?:that\s+)?(?:my|i|that|we|our)\b/i.test(prompt.trim());
}
class MemoryManager {
    store;
    constructor(customPath) {
        this.store = new jsonStore_1.JsonStore(() => customPath || node_path_1.default.join((0, env_1.userDataDir)(), 'memory.json'), () => [], Array.isArray);
    }
    async getAll() {
        return [...(await this.store.load())];
    }
    async getByCategory(category) {
        return (await this.store.load()).filter((m) => m.category === category);
    }
    async save(item) {
        const key = String(item?.key ?? '').trim();
        const value = String(item?.value ?? '').trim();
        if (!exports.MEMORY_CATEGORIES.includes(item?.category))
            throw new Error('Unknown memory category.');
        if (!key || !value)
            throw new Error('A memory needs both a name and a value.');
        if (looksSecret(`${key} ${value}`)) {
            throw new Error('This looks like a secret. Store it in Passwords instead of memory.');
        }
        const list = await this.store.load();
        const now = Date.now();
        const existing = (item.id && list.find((m) => m.id === item.id)) ||
            list.find((m) => m.category === item.category && m.key.toLowerCase() === key.toLowerCase());
        if (existing) {
            Object.assign(existing, { category: item.category, key, value, updatedAt: now });
            await this.store.save();
            return { ...existing };
        }
        const created = {
            id: `mem-${now}-${Math.random().toString(36).slice(2, 7)}`,
            category: item.category,
            key,
            value,
            createdAt: now,
            updatedAt: now,
        };
        list.unshift(created);
        await this.store.save();
        return { ...created };
    }
    async delete(id) {
        const list = await this.store.load();
        const index = list.findIndex((m) => m.id === id);
        if (index === -1)
            return false;
        list.splice(index, 1);
        await this.store.save();
        return true;
    }
    async clear() {
        await this.store.load();
        await this.store.replace([]);
    }
    async learnFrom(prompt) {
        const saved = [];
        for (const m of extractMemories(prompt))
            saved.push(await this.save(m));
        return saved;
    }
    async getRelevantContext(query, maxItems = 6) {
        const list = await this.store.load();
        const tokens = new Set((query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((t) => !STOPWORDS.has(t)));
        const matches = list
            .map((item) => {
            const keyWords = new Set(item.key.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
            const valueWords = new Set(item.value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
            let score = 0;
            for (const t of tokens)
                score += (keyWords.has(t) ? 3 : 0) + (valueWords.has(t) ? 1 : 0);
            return { item, score };
        })
            .filter((s) => s.score > 0)
            .sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
            .slice(0, maxItems)
            .map((s) => s.item);
        // Standing preferences apply even when the wording does not overlap.
        for (const item of list) {
            if (matches.length >= Math.min(3, maxItems))
                break;
            if (item.category === 'preference' && !matches.includes(item))
                matches.push(item);
        }
        return matches.map((m) => `- [${m.category}] ${m.key}: ${m.value}`).join('\n');
    }
}
exports.MemoryManager = MemoryManager;
exports.memoryManager = new MemoryManager();
