// Must be imported before any module that resolves app.getPath('userData').
import path from 'node:path';
import { app } from 'electron';

if (app) {
  app.name = 'agent-browser';
  const override = process.env.AGENT_BROWSER_USER_DATA;
  if (override) app.setPath('userData', path.resolve(override));
}

export {};
