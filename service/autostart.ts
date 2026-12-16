import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appRoot } from './env';
import { isMac, isWindows } from './platform';

/**
 * "Start Tabhaus when I log in", so scheduled tasks run even before the browser is opened. Off unless the
 * person turns it on in the panel. Per user, no administrator rights: a LaunchAgent on macOS, the Run key
 * on Windows, an XDG autostart entry on Linux.
 */

const LABEL = 'com.anaylp.tabhaus';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

/** The command that starts the service in the background. */
export function serviceCommand(): string[] {
  return [windowlessNode(), path.join(appRoot(), 'dist-service', 'main.js'), '--background'];
}

/**
 * The Node.js to start the service with. The Windows install has Tabhaus.exe beside node.exe: the same
 * program, marked to open no console window. Use it even when this copy was started with node.exe.
 */
export function windowlessNode(): string {
  if (!isWindows) return process.execPath;
  const gui = path.join(path.dirname(process.execPath), 'Tabhaus.exe');
  return fs.existsSync(gui) ? gui : process.execPath;
}

const plistPath = () => path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const desktopPath = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'tabhaus.desktop');
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function autostartEnabled(): boolean {
  if (isMac) return fs.existsSync(plistPath());
  if (isWindows) {
    try {
      execFileSync('reg', ['query', RUN_KEY, '/v', 'Tabhaus'], { stdio: 'ignore', windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }
  return fs.existsSync(desktopPath());
}

export function setAutostart(on: boolean): boolean {
  const cmd = serviceCommand();
  if (isMac) {
    if (!on) {
      fs.rmSync(plistPath(), { force: true });
      return false;
    }
    fs.mkdirSync(path.dirname(plistPath()), { recursive: true });
    fs.writeFileSync(
      plistPath(),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${cmd.map((c) => `<string>${xml(c)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict></plist>
`
    );
    return true;
  }
  if (isWindows) {
    if (on) {
      const value = cmd.map((c) => `"${c}"`).join(' ');
      execFileSync('reg', ['add', RUN_KEY, '/v', 'Tabhaus', '/t', 'REG_SZ', '/d', value, '/f'], { stdio: 'ignore', windowsHide: true });
    } else {
      try {
        execFileSync('reg', ['delete', RUN_KEY, '/v', 'Tabhaus', '/f'], { stdio: 'ignore', windowsHide: true });
      } catch {
        // was not set
      }
    }
    return on;
  }
  if (!on) {
    fs.rmSync(desktopPath(), { force: true });
    return false;
  }
  // Desktop entry Exec quoting: each argument in double quotes, with \ " ` $ escaped.
  const exec = cmd.map((c) => `"${c.replace(/[\\"`$]/g, (m) => `\\${m}`)}"`).join(' ');
  fs.mkdirSync(path.dirname(desktopPath()), { recursive: true });
  fs.writeFileSync(desktopPath(), `[Desktop Entry]\nType=Application\nName=Tabhaus\nComment=Runs Tabhaus scheduled tasks\nExec=${exec}\nNoDisplay=true\nX-GNOME-Autostart-enabled=true\n`);
  return true;
}
