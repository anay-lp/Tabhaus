import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const electronSrcDir = path.join(rootDir, 'electron');

let electronProc = null;
let restartTimer = null;
let isShuttingDown = false;

function compileMain() {
  const tscBin = path.join(rootDir, 'node_modules', '.bin', 'tsc');
  const res = spawnSync(tscBin, ['-p', 'tsconfig.main.json'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  return res.status === 0;
}

function startElectron() {
  if (isShuttingDown) return;
  const electronBin = path.join(rootDir, 'node_modules', '.bin', 'electron');
  electronProc = spawn(electronBin, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  electronProc.on('exit', () => {
    electronProc = null;
  });
}

function restartElectron() {
  if (isShuttingDown) return;
  console.log('\n[dev-electron] Change detected in electron/, recompiling...');
  const ok = compileMain();
  if (!ok) {
    console.error('[dev-electron] TypeScript compilation failed. Waiting for next edit...');
    return;
  }

  if (electronProc) {
    const procToKill = electronProc;
    electronProc = null;
    procToKill.once('exit', () => {
      startElectron();
    });
    procToKill.kill('SIGTERM');
    setTimeout(() => {
      if (procToKill.exitCode === null && procToKill.signalCode === null) {
        procToKill.kill('SIGKILL');
      }
    }, 5000);
  } else {
    startElectron();
  }
}

function scheduleRestart() {
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    restartElectron();
  }, 300);
}

// Initial compile & launch
if (compileMain()) {
  startElectron();
}

// Watch electron/ directory for changes
fs.watch(electronSrcDir, { recursive: true }, (_eventType, filename) => {
  if (filename && filename.endsWith('.ts')) {
    scheduleRestart();
  }
});

function cleanup() {
  isShuttingDown = true;
  if (electronProc) {
    electronProc.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
