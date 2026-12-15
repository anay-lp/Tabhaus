"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PasswordManager = void 0;
exports.encodeCredentialFile = encodeCredentialFile;
exports.decodeCredentialFile = decodeCredentialFile;
const promises_1 = __importDefault(require("node:fs/promises"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const secretStore_1 = require("./secretStore");
/**
 * Saved passwords are encrypted with a key kept in the OS credential store (see secretStore.ts). Files
 * from older versions are still read: plain JSON from the first versions, and Electron safeStorage from
 * 0.1.x. Either is rewritten in the current format the first time it is read.
 */
async function encodeCredentialFile(credentials) {
    const json = JSON.stringify(credentials, null, 2);
    const key = await (0, secretStore_1.passwordKey)(true);
    return key ? (0, secretStore_1.sealWithKey)(key, json) : json;
}
/** The credentials, and whether the file should be rewritten in the current format. */
async function decodeCredentialFile(raw) {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed))
        return { list: parsed, old: true };
    if (parsed?.format === secretStore_1.OS_KEY_FORMAT) {
        const key = await (0, secretStore_1.passwordKey)(false);
        if (!key)
            throw new Error('Saved passwords are locked: the key in this computer\'s credential store is missing or could not be read.');
        return { list: JSON.parse((0, secretStore_1.openWithKey)(key, parsed)), old: false };
    }
    if (parsed?.format === secretStore_1.LEGACY_FORMAT && typeof parsed.data === 'string') {
        return { list: JSON.parse(await (0, secretStore_1.openLegacy)(Buffer.from(parsed.data, 'base64'))), old: true };
    }
    return { list: [], old: false };
}
function extractHostname(urlOrHost) {
    if (!urlOrHost)
        return '';
    const trimmed = urlOrHost.trim();
    try {
        return new URL(trimmed).hostname.toLowerCase();
    }
    catch {
        const withoutProto = trimmed.replace(/^[a-z]+:\/\//i, '').replace(/^\/\//, '');
        const hostWithPort = withoutProto.split('/')[0].split('?')[0].split('#')[0];
        return hostWithPort.split(':')[0].toLowerCase();
    }
}
function getBaseDomain(hostname) {
    if (!hostname)
        return '';
    const clean = hostname.replace(/^www\./i, '').toLowerCase();
    const parts = clean.split('.');
    if (parts.length <= 2)
        return clean;
    const secondLast = parts[parts.length - 2];
    if (['co', 'com', 'org', 'net', 'edu', 'gov', 'mil', 'ac'].includes(secondLast) && parts.length > 2) {
        return parts.slice(-3).join('.');
    }
    return parts.slice(-2).join('.');
}
class PasswordManager {
    filePath;
    constructor(customPath) {
        if (customPath) {
            this.filePath = customPath;
        }
        else {
            this.filePath = node_path_1.default.join((0, env_1.userDataDir)(), 'agent-passwords.json');
        }
    }
    /** A custom data folder (tests) must never read or write the real one. */
    getCandidatePaths() {
        if (process.env.AGENT_BROWSER_USER_DATA)
            return [this.filePath];
        return Array.from(new Set([this.filePath, node_path_1.default.join(node_os_1.default.homedir(), '.agent-browser', 'agent-passwords.json')]));
    }
    /** True when saved passwords are encrypted at rest on this computer. */
    async isEncrypted() {
        return Boolean(await (0, secretStore_1.passwordKey)(true));
    }
    /** Why saved passwords cannot be read right now (a locked or unreadable file), or null. */
    lastError = null;
    async getCredentials() {
        this.lastError = null;
        for (const p of this.getCandidatePaths()) {
            let data;
            try {
                data = await promises_1.default.readFile(p, 'utf-8');
            }
            catch {
                continue;
            }
            try {
                const { list, old } = await decodeCredentialFile(data);
                if (list.length > 0) {
                    // Re-encrypt a file left by an older version the first time it is read. An encrypted old file is
                    // kept beside it, in case; a plain one is not, so no password is left on disk unencrypted.
                    if (p === this.filePath && old) {
                        if (!data.trimStart().startsWith('['))
                            await promises_1.default.copyFile(p, `${p}.before-0.2.bak`).catch(() => { });
                        await this.saveCredentials(list).catch(() => { });
                    }
                    return list;
                }
            }
            catch (err) {
                // Never fall through to an empty list that the next save would write over the real file.
                this.lastError = err instanceof Error ? err.message : String(err);
                throw err;
            }
        }
        return [];
    }
    async saveCredentials(credentials) {
        await promises_1.default.mkdir(node_path_1.default.dirname(this.filePath), { recursive: true });
        await promises_1.default.writeFile(this.filePath, await encodeCredentialFile(credentials), { encoding: 'utf-8', mode: 0o600 });
    }
    async addCredential(cred) {
        const list = await this.getCredentials();
        const newEntry = {
            ...cred,
            id: `cred-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            createdAt: new Date().toISOString(),
        };
        list.push(newEntry);
        await this.saveCredentials(list);
        return newEntry;
    }
    async deleteCredential(id) {
        const list = await this.getCredentials();
        const filtered = list.filter((c) => c.id !== id);
        if (filtered.length !== list.length) {
            await this.saveCredentials(filtered);
            return true;
        }
        return false;
    }
    async importCredentials(newCreds) {
        const list = await this.getCredentials();
        let added = 0;
        let updated = 0;
        for (const cred of newCreds) {
            if (!cred.url || !cred.username)
                continue;
            const existingIdx = list.findIndex((c) => c.username.toLowerCase() === cred.username.toLowerCase() &&
                this.matchDomains(c.url, cred.url));
            if (existingIdx !== -1) {
                list[existingIdx] = {
                    ...list[existingIdx],
                    password: cred.password,
                    name: cred.name || list[existingIdx].name,
                    updatedAt: new Date().toISOString(),
                };
                updated++;
            }
            else {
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
    async getAutofillItems() {
        const candidatePaths = this.getCandidatePaths().map((p) => node_path_1.default.join(node_path_1.default.dirname(p), 'imported-autofill.json'));
        for (const p of Array.from(new Set(candidatePaths))) {
            try {
                const raw = await promises_1.default.readFile(p, 'utf-8');
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0)
                    return parsed;
            }
            catch { }
        }
        return [];
    }
    async findCredentialsForUrl(targetUrl) {
        const list = await this.getCredentials();
        if (!targetUrl || targetUrl.startsWith('agent://'))
            return [];
        const targetHost = extractHostname(targetUrl);
        if (!targetHost)
            return [];
        const targetBase = getBaseDomain(targetHost);
        return list.filter((c) => {
            const credHost = extractHostname(c.url) || extractHostname(c.name);
            if (!credHost) {
                return (c.url || '').toLowerCase().includes(targetHost) || (c.name || '').toLowerCase().includes(targetHost);
            }
            const credBase = getBaseDomain(credHost);
            // Exact host match (e.g. accounts.google.com === accounts.google.com)
            if (targetHost === credHost)
                return true;
            // Subdomain matches (e.g. accounts.google.com ends with .google.com)
            if (targetHost.endsWith(`.${credHost}`) || credHost.endsWith(`.${targetHost}`))
                return true;
            // Base domain matches (e.g. accounts.google.com -> google.com and mail.google.com -> google.com)
            if (targetBase && credBase && targetBase === credBase)
                return true;
            // Domain aliases
            if ((targetBase === 'x.com' && credBase === 'twitter.com') ||
                (targetBase === 'twitter.com' && credBase === 'x.com')) {
                return true;
            }
            return false;
        });
    }
    matchDomains(url1, url2) {
        const h1 = extractHostname(url1);
        const h2 = extractHostname(url2);
        if (!h1 || !h2)
            return url1.toLowerCase() === url2.toLowerCase();
        const b1 = getBaseDomain(h1);
        const b2 = getBaseDomain(h2);
        return h1 === h2 || b1 === b2;
    }
}
exports.PasswordManager = PasswordManager;
