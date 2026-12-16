// Development: recompiles the service when service/ changes and restarts it in the background.
// The panel is rebuilt by vite --watch alongside; reload the extension to pick up panel changes.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
let child = null;
let timer = null;

function compile() {
  const r = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.main.json'], { cwd: root, stdio: 'inherit' });
  return r.status === 0;
}

function stop() {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
}

async function restart() {
  if (!compile()) {
    console.log('[dev] The service did not compile; waiting for the next change.');
    return;
  }
  await stop();
  child = spawn(process.execPath, [path.join(root, 'dist-service', 'main.js'), '--background', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
  console.log('[dev] Tabhaus service running. Open the side panel in your browser.');
}

fs.watch(path.join(root, 'service'), { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(restart, 300);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => stop().then(() => process.exit(0)));
restart();
