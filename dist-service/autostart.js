"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.serviceCommand = serviceCommand;
exports.autostartEnabled = autostartEnabled;
exports.setAutostart = setAutostart;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const platform_1 = require("./platform");
/**
 * "Start Tabhaus when I log in", so scheduled tasks run even before the browser is opened. Off unless the
 * person turns it on in the panel. Per user, no administrator rights: a LaunchAgent on macOS, the Run key
 * on Windows, an XDG autostart entry on Linux.
 */
const LABEL = 'com.anaylp.tabhaus';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
/** The command that starts the service in the background. */
function serviceCommand() {
    return [process.execPath, node_path_1.default.join((0, env_1.appRoot)(), 'dist-service', 'main.js'), '--background'];
}
const plistPath = () => node_path_1.default.join(node_os_1.default.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const desktopPath = () => node_path_1.default.join(process.env.XDG_CONFIG_HOME || node_path_1.default.join(node_os_1.default.homedir(), '.config'), 'autostart', 'tabhaus.desktop');
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function autostartEnabled() {
    if (platform_1.isMac)
        return node_fs_1.default.existsSync(plistPath());
    if (platform_1.isWindows) {
        try {
            (0, node_child_process_1.execFileSync)('reg', ['query', RUN_KEY, '/v', 'Tabhaus'], { stdio: 'ignore', windowsHide: true });
            return true;
        }
        catch {
            return false;
        }
    }
    return node_fs_1.default.existsSync(desktopPath());
}
function setAutostart(on) {
    const cmd = serviceCommand();
    if (platform_1.isMac) {
        if (!on) {
            node_fs_1.default.rmSync(plistPath(), { force: true });
            return false;
        }
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(plistPath()), { recursive: true });
        node_fs_1.default.writeFileSync(plistPath(), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${cmd.map((c) => `<string>${xml(c)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict></plist>
`);
        return true;
    }
    if (platform_1.isWindows) {
        if (on) {
            const value = cmd.map((c) => `"${c}"`).join(' ');
            (0, node_child_process_1.execFileSync)('reg', ['add', RUN_KEY, '/v', 'Tabhaus', '/t', 'REG_SZ', '/d', value, '/f'], { stdio: 'ignore', windowsHide: true });
        }
        else {
            try {
                (0, node_child_process_1.execFileSync)('reg', ['delete', RUN_KEY, '/v', 'Tabhaus', '/f'], { stdio: 'ignore', windowsHide: true });
            }
            catch {
                // was not set
            }
        }
        return on;
    }
    if (!on) {
        node_fs_1.default.rmSync(desktopPath(), { force: true });
        return false;
    }
    // Desktop entry Exec quoting: each argument in double quotes, with \ " ` $ escaped.
    const exec = cmd.map((c) => `"${c.replace(/[\\"`$]/g, (m) => `\\${m}`)}"`).join(' ');
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(desktopPath()), { recursive: true });
    node_fs_1.default.writeFileSync(desktopPath(), `[Desktop Entry]\nType=Application\nName=Tabhaus\nComment=Runs Tabhaus scheduled tasks\nExec=${exec}\nNoDisplay=true\nX-GNOME-Autostart-enabled=true\n`);
    return true;
}
