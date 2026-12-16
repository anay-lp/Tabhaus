// Where Tabhaus keeps its data, and the environment it honours. Import this before anything that reads userData.
import os from 'node:os';
import path from 'node:path';

/**
 * The data folder. It is the same folder the Electron versions used ("agent-browser"), so settings,
 * memory, schedules and saved passwords stay where they were.
 */
function defaultUserData(): string {
  const home = os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'agent-browser');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'agent-browser');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'agent-browser');
}

const userData = process.env.AGENT_BROWSER_USER_DATA ? path.resolve(process.env.AGENT_BROWSER_USER_DATA) : defaultUserData();

export const userDataDir = (): string => userData;

/** The folder that holds dist-service, chrome/ and assets/ (a checkout, or an installed copy). */
export const appRoot = (): string => path.resolve(__dirname, '..');

/** An installed copy (from an installer) rather than a checkout. The packaging script leaves this marker. */
export const isInstalled = (): boolean => {
  try {
    return require('node:fs').existsSync(path.join(appRoot(), '.installed'));
  } catch {
    return false;
  }
};

// Tabhaus was called Ingle: keep honouring the old INGLE_* variables.
for (const k of ['BASE_URL', 'API_KEY', 'MODEL', 'ALLOW_UNSANDBOXED_SCRIPTS']) {
  if (process.env[`TABHAUS_${k}`] === undefined && process.env[`INGLE_${k}`] !== undefined) {
    process.env[`TABHAUS_${k}`] = process.env[`INGLE_${k}`];
  }
}
