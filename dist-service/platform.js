"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isLinux = exports.isWindows = exports.isMac = void 0;
exports.findOnPath = findOnPath;
exports.ollamaBinary = ollamaBinary;
exports.chromeBinary = chromeBinary;
exports.browserDataDir = browserDataDir;
exports.registryKey = registryKey;
exports.readRegistryDefault = readRegistryDefault;
exports.writeRegistryDefault = writeRegistryDefault;
exports.bridgeAddress = bridgeAddress;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
/** Where macOS, Windows and Linux keep the things Tabhaus looks for. One place, so nothing else guesses. */
exports.isMac = process.platform === 'darwin';
exports.isWindows = process.platform === 'win32';
exports.isLinux = process.platform === 'linux';
/** The first executable called `name` on PATH, or null. Adds .exe/.cmd on Windows. */
function findOnPath(name, envPath = process.env.PATH || process.env.Path || '') {
    const exts = exports.isWindows ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
    for (const dir of envPath.split(node_path_1.default.delimiter)) {
        if (!dir)
            continue;
        for (const ext of exts) {
            const file = node_path_1.default.join(dir, name + ext);
            try {
                if (node_fs_1.default.statSync(file).isFile())
                    return file;
            }
            catch {
                // not here
            }
        }
    }
    return null;
}
const firstExisting = (list) => list.find((f) => Boolean(f) && node_fs_1.default.existsSync(f)) ?? null;
const winDir = (v) => process.env[v] || '';
/** The Ollama program, if installed. Tabhaus only starts it when nothing is already serving on port 11434. */
function ollamaBinary() {
    if (exports.isWindows) {
        return firstExisting([
            node_path_1.default.join(winDir('LOCALAPPDATA'), 'Programs', 'Ollama', 'ollama.exe'),
            node_path_1.default.join(winDir('ProgramFiles'), 'Ollama', 'ollama.exe'),
            findOnPath('ollama'),
        ]);
    }
    if (exports.isMac) {
        return firstExisting(['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama', findOnPath('ollama')]);
    }
    return firstExisting(['/usr/local/bin/ollama', '/usr/bin/ollama', node_path_1.default.join(node_os_1.default.homedir(), '.local', 'bin', 'ollama'), findOnPath('ollama')]);
}
/** Google Chrome itself (not Edge or Chromium), used for the separate sign-in profile. */
function chromeBinary() {
    if (exports.isMac)
        return firstExisting(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']);
    if (exports.isWindows) {
        const rel = node_path_1.default.join('Google', 'Chrome', 'Application', 'chrome.exe');
        return firstExisting([winDir('ProgramFiles'), winDir('ProgramFiles(x86)'), winDir('LOCALAPPDATA')].filter(Boolean).map((d) => node_path_1.default.join(d, rel)));
    }
    return firstExisting(['google-chrome', 'google-chrome-stable'].map((n) => findOnPath(n)));
}
/**
 * The browser's own data folder on macOS and Linux, where it looks for NativeMessagingHosts.
 * Windows browsers find connectors through the registry instead (see registryKey).
 */
function browserDataDir(browser) {
    const home = node_os_1.default.homedir();
    if (exports.isMac) {
        const support = node_path_1.default.join(home, 'Library', 'Application Support');
        return node_path_1.default.join(support, browser === 'edge' ? 'Microsoft Edge' : browser === 'chrome' ? node_path_1.default.join('Google', 'Chrome') : 'Chromium');
    }
    const config = process.env.XDG_CONFIG_HOME || node_path_1.default.join(home, '.config');
    if (exports.isLinux)
        return node_path_1.default.join(config, browser === 'edge' ? 'microsoft-edge' : browser === 'chrome' ? 'google-chrome' : 'chromium');
    const local = winDir('LOCALAPPDATA') || node_path_1.default.join(home, 'AppData', 'Local');
    return node_path_1.default.join(local, browser === 'edge' ? node_path_1.default.join('Microsoft', 'Edge', 'User Data') : browser === 'chrome' ? node_path_1.default.join('Google', 'Chrome', 'User Data') : node_path_1.default.join('Chromium', 'User Data'));
}
/** HKCU key under which a Windows browser looks up a native messaging host by name. */
function registryKey(browser, host) {
    const vendor = browser === 'edge' ? 'Microsoft\\Edge' : browser === 'chrome' ? 'Google\\Chrome' : 'Chromium';
    return `HKCU\\Software\\${vendor}\\NativeMessagingHosts\\${host}`;
}
/** The manifest path a Windows registry key points at, or null when it is not set. */
function readRegistryDefault(key) {
    if (!exports.isWindows)
        return null;
    try {
        const out = (0, node_child_process_1.execFileSync)('reg', ['query', key, '/ve'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const m = /REG_SZ\s+(.+)\s*$/m.exec(out);
        return m ? m[1].trim() : null;
    }
    catch {
        return null;
    }
}
function writeRegistryDefault(key, value) {
    (0, node_child_process_1.execFileSync)('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true, stdio: 'ignore' });
}
/**
 * The private channel between the extension's connector and the service: a socket file only this user
 * can open on macOS and Linux, a named pipe on Windows (where a socket file path does not work).
 */
function bridgeAddress(userData) {
    if (!exports.isWindows)
        return node_path_1.default.join(userData, 'chrome.sock');
    // Each data folder (the app, or a test copy) gets its own pipe.
    let h = 0;
    for (const c of userData.toLowerCase())
        h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
    return `\\\\.\\pipe\\ingle-${node_os_1.default.userInfo().username.replace(/[^\w.-]/g, '_')}-${h.toString(16)}`;
}
