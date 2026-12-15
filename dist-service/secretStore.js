"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LEGACY_FORMAT = exports.OS_KEY_FORMAT = void 0;
exports.passwordKey = passwordKey;
exports.resetKeyCache = resetKeyCache;
exports.sealWithKey = sealWithKey;
exports.openWithKey = openWithKey;
exports.decryptCbc = decryptCbc;
exports.decryptGcm = decryptGcm;
exports.openLegacy = openLegacy;
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = __importDefault(require("node:crypto"));
const promises_1 = __importDefault(require("node:fs/promises"));
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const platform_1 = require("./platform");
/**
 * Encryption for saved passwords, with the key kept in the operating system's own credential store:
 * the Keychain on macOS, DPAPI on Windows, and the Secret Service (GNOME Keyring, KWallet) on Linux.
 * The data is AES-256-GCM; only the 32-byte key lives in the OS store.
 *
 * It also reads what the Electron versions wrote with safeStorage, so nobody loses saved passwords.
 */
exports.OS_KEY_FORMAT = 'tabhaus-oskey-v1';
exports.LEGACY_FORMAT = 'tabhaus-safestorage-v1';
const KEYCHAIN_SERVICE = 'tabhaus-passwords';
const KEYCHAIN_ACCOUNT = 'tabhaus';
function run(cmd, args, input, env) {
    return new Promise((resolve) => {
        const p = (0, node_child_process_1.execFile)(cmd, args, { windowsHide: true, timeout: 60_000, maxBuffer: 1 << 20, env: env ?? process.env }, (err, stdout) => resolve({ out: String(stdout ?? ''), ok: !err }));
        p.on('error', () => resolve({ out: '', ok: false }));
        if (input !== undefined)
            p.stdin?.end(input);
    });
}
/** Tests only: a key in a plain file, so encryption at rest can be checked without a keyring. */
const fileStore = () => {
    const file = node_path_1.default.join((0, env_1.userDataDir)(), 'test-passwords.key');
    return {
        name: 'test file',
        get: async () => {
            const hex = await promises_1.default.readFile(file, 'utf8').catch(() => '');
            return /^[0-9a-f]{64}$/.test(hex.trim()) ? Buffer.from(hex.trim(), 'hex') : null;
        },
        put: async (key) => {
            await promises_1.default.mkdir(node_path_1.default.dirname(file), { recursive: true });
            await promises_1.default.writeFile(file, key.toString('hex'), { mode: 0o600 });
            return true;
        },
    };
};
const keychainStore = () => ({
    name: 'Keychain',
    get: async () => {
        const r = await run('/usr/bin/security', ['find-generic-password', '-a', KEYCHAIN_ACCOUNT, '-s', KEYCHAIN_SERVICE, '-w']);
        const hex = r.out.trim();
        return r.ok && /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
    },
    // Through security's own prompt (stdin), so the key never appears in a process list.
    put: async (key) => (await run('/usr/bin/security', ['-i'], `add-generic-password -U -a ${KEYCHAIN_ACCOUNT} -s ${KEYCHAIN_SERVICE} -l Tabhaus -w ${key.toString('hex')}\n`)).ok,
});
const DPAPI = (verb) => `Add-Type -AssemblyName System.Security; $i=[Console]::In.ReadToEnd().Trim(); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}([Convert]::FromBase64String($i),$null,'CurrentUser'))`;
async function dpapi(verb, data) {
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', DPAPI(verb)], data.toString('base64'));
    const b64 = r.out.trim();
    return r.ok && b64 ? Buffer.from(b64, 'base64') : null;
}
const dpapiStore = () => {
    const file = node_path_1.default.join((0, env_1.userDataDir)(), 'passwords.key');
    return {
        name: 'DPAPI',
        get: async () => {
            const blob = await promises_1.default.readFile(file, 'utf8').catch(() => '');
            if (!blob.trim())
                return null;
            const key = await dpapi('Unprotect', Buffer.from(blob.trim(), 'base64'));
            return key?.length === 32 ? key : null;
        },
        put: async (key) => {
            const blob = await dpapi('Protect', key);
            if (!blob)
                return false;
            await promises_1.default.mkdir(node_path_1.default.dirname(file), { recursive: true });
            await promises_1.default.writeFile(file, blob.toString('base64'));
            return true;
        },
    };
};
const secretServiceStore = () => ({
    name: 'Secret Service',
    get: async () => {
        const r = await run('secret-tool', ['lookup', 'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT]);
        const hex = r.out.trim();
        return r.ok && /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
    },
    put: async (key) => (await run('secret-tool', ['store', '--label=Tabhaus passwords', 'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT], key.toString('hex'))).ok,
});
function keyStore() {
    if (process.env.TABHAUS_KEYSTORE === 'file')
        return fileStore();
    if (process.env.TABHAUS_KEYSTORE === 'none')
        return null;
    if (platform_1.isMac)
        return keychainStore();
    if (platform_1.isWindows)
        return dpapiStore();
    if (platform_1.isLinux && (0, platform_1.findOnPath)('secret-tool'))
        return secretServiceStore();
    return null;
}
let cached = null;
/** The key, made and stored the first time. Null when this computer has no credential store to keep it in. */
async function passwordKey(create) {
    if (cached)
        return cached;
    const store = keyStore();
    if (!store)
        return null;
    const found = await store.get();
    if (found)
        return (cached = found);
    if (!create)
        return null;
    const key = node_crypto_1.default.randomBytes(32);
    if (!(await store.put(key)))
        return null;
    // Read it back: a keyring that silently refused would otherwise lose every password saved with it.
    const back = await store.get();
    return back?.equals(key) ? (cached = key) : null;
}
/** Forgets the key held in memory (tests switch data folders). */
function resetKeyCache() {
    cached = null;
}
function sealWithKey(key, text) {
    const iv = node_crypto_1.default.randomBytes(12);
    const c = node_crypto_1.default.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return JSON.stringify({ format: exports.OS_KEY_FORMAT, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}
function openWithKey(key, sealed) {
    const d = node_crypto_1.default.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'));
    d.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(sealed.data, 'base64')), d.final()]).toString('utf8');
}
// ---------------------------------------------------------------------------
// What Electron's safeStorage wrote (Chromium's OSCrypt formats)
// ---------------------------------------------------------------------------
/** Names the Electron builds may have used for their Keychain or Secret Service entry. */
const LEGACY_NAMES = ['agent-browser', 'Tabhaus', 'tabhaus', 'Ingle', 'ingle', 'AgentBrowser', 'Electron'];
const cbcKey = (secret, iterations) => node_crypto_1.default.pbkdf2Sync(secret, 'saltysalt', iterations, 16, 'sha1');
/** AES-128-CBC with a fixed IV of spaces: macOS ("v10") and Linux ("v10"/"v11"). */
function decryptCbc(blob, key) {
    const d = node_crypto_1.default.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
    return Buffer.concat([d.update(blob.subarray(3)), d.final()]).toString('utf8');
}
/** AES-256-GCM: Windows ("v10"), nonce after the prefix and the tag at the end. */
function decryptGcm(blob, key) {
    const d = node_crypto_1.default.createDecipheriv('aes-256-gcm', key, blob.subarray(3, 15));
    d.setAuthTag(blob.subarray(blob.length - 16));
    return Buffer.concat([d.update(blob.subarray(15, blob.length - 16)), d.final()]).toString('utf8');
}
/** Only an answer that is the JSON the old app wrote counts; a wrong key mostly fails padding, and this catches the rest. */
function asJson(text) {
    try {
        JSON.parse(text);
        return text;
    }
    catch {
        return null;
    }
}
async function legacyKeys() {
    if (process.env.TABHAUS_KEYSTORE === 'file' || process.env.TABHAUS_KEYSTORE === 'none') {
        // Tests: the only legacy key is Chromium's fixed one for computers without a keyring.
        return [{ key: cbcKey('peanuts', 1), cipher: 'cbc' }];
    }
    if (platform_1.isMac) {
        const keys = [];
        for (const name of LEGACY_NAMES) {
            const r = await run('/usr/bin/security', ['find-generic-password', '-s', `${name} Safe Storage`, '-w']);
            if (r.ok && r.out.trim())
                keys.push({ key: cbcKey(r.out.replace(/\n$/, ''), 1003), cipher: 'cbc' });
        }
        return keys;
    }
    if (platform_1.isWindows) {
        const state = await promises_1.default.readFile(node_path_1.default.join((0, env_1.userDataDir)(), 'Local State'), 'utf8').catch(() => '');
        let wrapped = '';
        try {
            wrapped = JSON.parse(state).os_crypt?.encrypted_key ?? '';
        }
        catch {
            // no Local State
        }
        const raw = Buffer.from(wrapped, 'base64');
        if (raw.subarray(0, 5).toString() !== 'DPAPI')
            return [];
        const key = await dpapi('Unprotect', raw.subarray(5));
        return key?.length === 32 ? [{ key, cipher: 'gcm' }] : [];
    }
    const keys = [{ key: cbcKey('peanuts', 1), cipher: 'cbc' }];
    if ((0, platform_1.findOnPath)('secret-tool')) {
        for (const name of LEGACY_NAMES) {
            const r = await run('secret-tool', ['lookup', 'application', name]);
            if (r.ok && r.out.trim())
                keys.push({ key: cbcKey(r.out.replace(/\n$/, ''), 1), cipher: 'cbc' });
        }
    }
    return keys;
}
/**
 * Decrypts a safeStorage blob from the Electron versions. Throws when no key on this computer opens it,
 * so the caller can leave the file alone rather than overwrite saved passwords.
 */
async function openLegacy(blob) {
    const prefix = blob.subarray(0, 3).toString();
    if (prefix !== 'v10' && prefix !== 'v11')
        throw new Error('Saved passwords are in a format this version does not know.');
    for (const { key, cipher } of await legacyKeys()) {
        try {
            const text = asJson(cipher === 'gcm' ? decryptGcm(blob, key) : decryptCbc(blob, key));
            if (text !== null)
                return text;
        }
        catch {
            // wrong key; try the next
        }
    }
    throw new Error(platform_1.isMac
        ? 'Saved passwords from the previous version could not be unlocked. Allow access to the Keychain item when macOS asks, then try again.'
        : 'Saved passwords from the previous version could not be unlocked on this computer.');
}
