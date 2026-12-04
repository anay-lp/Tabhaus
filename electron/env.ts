// Must be imported before any module that resolves app.getPath('userData').
import path from 'node:path';
import { app } from 'electron';

if (app) {
  app.name = 'agent-browser';
  const override = process.env.AGENT_BROWSER_USER_DATA;
  if (override) app.setPath('userData', path.resolve(override));
}

// Tabhaus was called Ingle: keep honouring the old INGLE_* variables.
for (const k of ['BASE_URL', 'API_KEY', 'MODEL', 'ALLOW_UNSANDBOXED_SCRIPTS']) {
  if (process.env[`TABHAUS_${k}`] === undefined && process.env[`INGLE_${k}`] !== undefined) {
    process.env[`TABHAUS_${k}`] = process.env[`INGLE_${k}`];
  }
}

export {};
