"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isInstalled = exports.appRoot = exports.userDataDir = void 0;
// Where Tabhaus keeps its data, and the environment it honours. Import this before anything that reads userData.
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
/**
 * The data folder. It is the same folder the Electron versions used ("agent-browser"), so settings,
 * memory, schedules and saved passwords stay where they were.
 */
function defaultUserData() {
    const home = node_os_1.default.homedir();
    if (process.platform === 'darwin')
        return node_path_1.default.join(home, 'Library', 'Application Support', 'agent-browser');
    if (process.platform === 'win32')
        return node_path_1.default.join(process.env.APPDATA || node_path_1.default.join(home, 'AppData', 'Roaming'), 'agent-browser');
    return node_path_1.default.join(process.env.XDG_CONFIG_HOME || node_path_1.default.join(home, '.config'), 'agent-browser');
}
const userData = process.env.AGENT_BROWSER_USER_DATA ? node_path_1.default.resolve(process.env.AGENT_BROWSER_USER_DATA) : defaultUserData();
const userDataDir = () => userData;
exports.userDataDir = userDataDir;
/** The folder that holds dist-service, chrome/ and assets/ (a checkout, or an installed copy). */
const appRoot = () => node_path_1.default.resolve(__dirname, '..');
exports.appRoot = appRoot;
/** An installed copy (from an installer) rather than a checkout. The packaging script leaves this marker. */
const isInstalled = () => {
    try {
        return require('node:fs').existsSync(node_path_1.default.join((0, exports.appRoot)(), '.installed'));
    }
    catch {
        return false;
    }
};
exports.isInstalled = isInstalled;
// Tabhaus was called Ingle: keep honouring the old INGLE_* variables.
for (const k of ['BASE_URL', 'API_KEY', 'MODEL', 'ALLOW_UNSANDBOXED_SCRIPTS']) {
    if (process.env[`TABHAUS_${k}`] === undefined && process.env[`INGLE_${k}`] !== undefined) {
        process.env[`TABHAUS_${k}`] = process.env[`INGLE_${k}`];
    }
}
