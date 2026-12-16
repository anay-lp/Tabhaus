// Builds the installers: Tabhaus is the compiled service plus the official Node.js runtime, nothing else.
//   node scripts/package.mjs                     this computer's platform and processor
//   node scripts/package.mjs --arch=arm64        a Mac build for Apple silicon (from an Intel Mac too)
// Output in release/: Tabhaus-<v>-mac-<arch>.dmg, Tabhaus-Setup-<v>.exe, Tabhaus-<v>-linux-amd64.deb and
// Tabhaus-<v>-linux-x64.tar.gz. Run `npm run build` first (`npm run dist` does both).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const meta = pkg.tabhaus;
const version = pkg.version;
const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch);
const OUT = path.join(ROOT, 'release');
const STAGE = path.join(OUT, 'stage');
const CACHE = path.join(OUT, 'cache');

const run = (cmd, args, opts = {}) => {
  console.log(`> ${cmd} ${args.join(' ')}`);
  return execFileSync(cmd, args, { stdio: 'inherit', ...opts });
};
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const mkdir = (p) => fs.mkdirSync(p, { recursive: true });

for (const need of ['dist-service/main.js', 'chrome/extension/panel/panel.html']) {
  if (!fs.existsSync(path.join(ROOT, need))) throw new Error(`${need} is missing: run npm run build first.`);
}

/** The newest Node.js of the major version in package.json, checked against nodejs.org's published SHA-256. */
async function nodeRuntime() {
  const names = { darwin: 'darwin', win32: 'win', linux: 'linux' };
  const ext = platform === 'win32' ? 'zip' : platform === 'linux' ? 'tar.xz' : 'tar.gz';
  const base = `https://nodejs.org/dist/latest-v${meta.node}.x/`;
  const sums = await (await fetch(`${base}SHASUMS256.txt`)).text();
  const line = sums.split('\n').find((l) => l.endsWith(`-${names[platform]}-${arch}.${ext}`));
  if (!line) throw new Error(`No Node.js ${meta.node} download for ${platform}-${arch}.`);
  const [sha, file] = line.trim().split(/\s+/);
  mkdir(CACHE);
  const archive = path.join(CACHE, file);
  if (!fs.existsSync(archive) || crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex') !== sha) {
    console.log(`Downloading ${file}`);
    const res = await fetch(base + file);
    if (!res.ok) throw new Error(`Download failed: ${res.status} ${base + file}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (crypto.createHash('sha256').update(data).digest('hex') !== sha) throw new Error(`${file} does not match its published checksum.`);
    fs.writeFileSync(archive, data);
  }
  const dir = path.join(CACHE, file.replace(/\.(zip|tar\.xz|tar\.gz)$/, ''));
  if (!fs.existsSync(dir)) {
    if (ext === 'zip' && process.platform !== 'win32') run('unzip', ['-q', '-o', archive, '-d', CACHE]);
    // Windows' own tar (bsdtar) unpacks zip files; Git's tar earlier in PATH does not, and Expand-Archive
    // breaks when Windows PowerShell picks up PowerShell 7's module.
    else if (ext === 'zip') run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', CACHE]);
    else run('tar', ['-xf', archive, '-C', CACHE]);
  }
  const bin = platform === 'win32' ? path.join(dir, 'node.exe') : path.join(dir, 'bin', 'node');
  if (!fs.existsSync(bin)) throw new Error(`Unpacking ${file} did not produce ${bin}.`);
  return { bin, license: path.join(dir, 'LICENSE'), version: file.match(/node-(v[\d.]+)/)[1] };
}

/** Patterns of files the app never uses at run time, kept out to keep the download small. */
const SKIP = [
  /^node_modules\/@node-llama-cpp\/[^/]*cuda[^/]*\//,
  /^node_modules\/@node-llama-cpp\/linux-arm[^/]*\//,
  /^node_modules\/@node-llama-cpp\/win-arm[^/]*\//,
  /^node_modules\/node-llama-cpp\/llama\/llama\.cpp\//,
  /^node_modules\/@napi-rs\//,
  /^node_modules\/pdfjs-dist\/(web|image_decoders|types|build)\//,
  /\.map$/,
  /\.d\.ts$/,
  /\.d\.mts$/,
];

function prune(dir, rel = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (SKIP.some((re) => re.test(entry.isDirectory() ? `${r}/` : r))) rm(full);
    else if (entry.isDirectory()) prune(full, r);
  }
}

/** The app folder: compiled service, extension, connector, assets and production dependencies. */
function stageApp(appDir) {
  rm(appDir);
  mkdir(appDir);
  const copy = (from, filter) => fs.cpSync(path.join(ROOT, from), path.join(appDir, from), { recursive: true, filter });
  copy('dist-service', (src) => !src.endsWith('.map'));
  copy('chrome/extension');
  copy('chrome/host');
  copy('assets', (src) => !src.endsWith('demo.gif'));
  fs.copyFileSync(path.join(ROOT, 'package-lock.json'), path.join(appDir, 'package-lock.json'));
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(appDir, 'LICENSE'));
  const { devDependencies: _dev, scripts: _scripts, ...prod } = pkg;
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(prod, null, 2));
  // The marker tells the service it is installed (connect every browser, copy the extension to a stable folder).
  fs.writeFileSync(path.join(appDir, '.installed'), `${version}\n`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmOpts = { cwd: appDir, shell: process.platform === 'win32' };
  run(npm, ['ci', '--omit=dev', '--no-audit', '--no-fund'], npmOpts);
  // npm installs the model engine for the processor it runs on; an Apple-silicon build made on Intel needs its own.
  if (platform === 'darwin' && arch !== process.arch) {
    const llama = JSON.parse(fs.readFileSync(path.join(appDir, 'node_modules/node-llama-cpp/package.json'), 'utf8')).version;
    const engine = arch === 'arm64' ? 'mac-arm64-metal' : 'mac-x64';
    run(npm, ['install', '--no-save', '--force', '--no-audit', '--no-fund', `@node-llama-cpp/${engine}@${llama}`], npmOpts);
  }
  rm(path.join(appDir, 'package-lock.json'));
  prune(appDir);
}

/** A copy of node.exe that Windows starts without a console window (PE subsystem: GUI). */
function guiCopy(nodeExe, target) {
  const buf = fs.readFileSync(nodeExe);
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('node.exe is not a PE file.');
  // Optional header starts 24 bytes after the signature; Subsystem is at offset 68 for PE32 and PE32+.
  const sub = pe + 24 + 68;
  if (buf.readUInt16LE(sub) !== 3) throw new Error('node.exe is not a console program.');
  buf.writeUInt16LE(2, sub);
  fs.writeFileSync(target, buf);
}

async function mac() {
  const node = await nodeRuntime();
  const root = path.join(STAGE, `mac-${arch}`);
  rm(root);
  const app = path.join(root, 'Tabhaus.app', 'Contents');
  const res = path.join(app, 'Resources');
  mkdir(path.join(app, 'MacOS'));
  mkdir(res);
  stageApp(path.join(res, 'app'));
  fs.copyFileSync(node.bin, path.join(res, 'node'));
  fs.chmodSync(path.join(res, 'node'), 0o755);
  fs.copyFileSync(node.license, path.join(res, 'NODE-LICENSE'));
  // Opened from Finder: show the setup page (or, if it is already running, open it again).
  fs.writeFileSync(
    path.join(app, 'MacOS', 'Tabhaus'),
    '#!/bin/sh\nHERE="$(cd "$(dirname "$0")/../Resources" && pwd)"\nexec "$HERE/node" "$HERE/app/dist-service/main.js" "$@"\n'
  );
  fs.chmodSync(path.join(app, 'MacOS', 'Tabhaus'), 0o755);
  const iconset = path.join(STAGE, 'Tabhaus.iconset');
  rm(iconset);
  mkdir(iconset);
  for (const s of [16, 32, 128, 256, 512]) {
    run('sips', ['-z', String(s), String(s), path.join(ROOT, 'assets/icon.png'), '--out', path.join(iconset, `icon_${s}x${s}.png`)], { stdio: 'ignore' });
    run('sips', ['-z', String(s * 2), String(s * 2), path.join(ROOT, 'assets/icon.png'), '--out', path.join(iconset, `icon_${s}x${s}@2x.png`)], { stdio: 'ignore' });
  }
  run('iconutil', ['-c', 'icns', iconset, '-o', path.join(res, 'Tabhaus.icns')]);
  fs.writeFileSync(
    path.join(app, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${meta.appId}</string>
  <key>CFBundleName</key><string>${meta.productName}</string>
  <key>CFBundleDisplayName</key><string>${meta.productName}</string>
  <key>CFBundleExecutable</key><string>Tabhaus</string>
  <key>CFBundleIconFile</key><string>Tabhaus</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSUIElement</key><true/>
</dict></plist>
`
  );
  // Ad-hoc signature, as before: Apple silicon refuses to run unsigned code. Not notarized.
  run('codesign', ['--force', '--deep', '--sign', '-', path.join(root, 'Tabhaus.app')]);
  fs.symlinkSync('/Applications', path.join(root, 'Applications'));
  const dmg = path.join(OUT, `Tabhaus-${version}-mac-${arch}.dmg`);
  rm(dmg);
  // hdiutil on CI runners sometimes fails with "Resource busy" (Spotlight or a lingering mount): wait and retry.
  for (let attempt = 1; ; attempt++) {
    try {
      run('hdiutil', ['create', '-volname', 'Tabhaus', '-srcfolder', root, '-ov', '-format', 'UDZO', dmg]);
      break;
    } catch (err) {
      if (attempt >= 4) throw err;
      console.log(`hdiutil failed (attempt ${attempt}), retrying in ${attempt * 5}s`);
      execFileSync('sleep', [String(attempt * 5)]);
    }
  }
  return [dmg];
}

function makensis() {
  for (const c of ['makensis', 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe']) {
    try {
      execFileSync(c, ['-VERSION'], { stdio: 'ignore' });
      return c;
    } catch {}
  }
  throw new Error('NSIS (makensis) is needed to build the Windows installer: https://nsis.sourceforge.io');
}

async function windows() {
  const node = await nodeRuntime();
  const root = path.join(STAGE, 'win');
  rm(root);
  mkdir(root);
  stageApp(path.join(root, 'app'));
  fs.copyFileSync(node.bin, path.join(root, 'node.exe'));
  guiCopy(node.bin, path.join(root, 'Tabhaus.exe'));
  fs.copyFileSync(node.license, path.join(root, 'NODE-LICENSE.txt'));
  fs.copyFileSync(path.join(ROOT, 'assets/icon.ico'), path.join(root, 'Tabhaus.ico'));
  const exe = path.join(OUT, `Tabhaus-Setup-${version}.exe`);
  const nsi = path.join(STAGE, 'installer.nsi');
  const q = (p) => (process.platform === 'win32' ? p.replace(/\//g, '\\') : p);
  fs.writeFileSync(
    nsi,
    `Unicode true
!include "MUI2.nsh"
Name "Tabhaus"
OutFile "${q(exe)}"
InstallDir "$LOCALAPPDATA\\Programs\\Tabhaus"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "${q(path.join(root, 'Tabhaus.ico'))}"
!define MUI_UNICON "${q(path.join(root, 'Tabhaus.ico'))}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\\Tabhaus.exe"
!define MUI_FINISHPAGE_RUN_PARAMETERS "$\\"$INSTDIR\\app\\dist-service\\main.js$\\""
!define MUI_FINISHPAGE_RUN_TEXT "Open Tabhaus setup"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!define UNINST "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Tabhaus"

Section
  ; Stop a running copy so its files can be replaced.
  IfFileExists "$INSTDIR\\node.exe" 0 +2
    nsExec::Exec '"$INSTDIR\\node.exe" "$INSTDIR\\app\\dist-service\\main.js" --quit'
  ; Versions up to 0.1.5 were an Electron app in this same folder: remove it first (saved data stays).
  IfFileExists "$INSTDIR\\Uninstall Tabhaus.exe" 0 +4
    nsExec::Exec 'taskkill /f /im Tabhaus.exe'
    ExecWait '"$INSTDIR\\Uninstall Tabhaus.exe" /S _?=$INSTDIR'
    Delete "$INSTDIR\\Uninstall Tabhaus.exe"
  RMDir /r "$INSTDIR\\app"
  SetOutPath "$INSTDIR"
  File /r "${q(root)}\\*.*"
  WriteUninstaller "$INSTDIR\\Uninstall.exe"
  ; Tabhaus.exe is Node.js without a console window, so the shortcut names the service script.
  CreateShortcut "$SMPROGRAMS\\Tabhaus.lnk" "$INSTDIR\\Tabhaus.exe" '"$INSTDIR\\app\\dist-service\\main.js"' "$INSTDIR\\Tabhaus.ico"
  WriteRegStr HKCU "\${UNINST}" "DisplayName" "Tabhaus"
  WriteRegStr HKCU "\${UNINST}" "DisplayVersion" "${version}"
  WriteRegStr HKCU "\${UNINST}" "Publisher" "anay-lp"
  WriteRegStr HKCU "\${UNINST}" "DisplayIcon" "$INSTDIR\\Tabhaus.ico"
  WriteRegStr HKCU "\${UNINST}" "UninstallString" '"$INSTDIR\\Uninstall.exe"'
  WriteRegStr HKCU "\${UNINST}" "QuietUninstallString" '"$INSTDIR\\Uninstall.exe" /S'
  WriteRegDWORD HKCU "\${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "\${UNINST}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec '"$INSTDIR\\node.exe" "$INSTDIR\\app\\dist-service\\main.js" --quit'
  Sleep 1500
  ; The log-in item, if Tabhaus was set to start with Windows. Saved data in %APPDATA%\\agent-browser stays.
  DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "Tabhaus"
  Delete "$SMPROGRAMS\\Tabhaus.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "\${UNINST}"
SectionEnd
`
  );
  run(makensis(), ['-V2', nsi]);
  return [exe];
}

async function linux() {
  const node = await nodeRuntime();
  const debArch = { x64: 'amd64', arm64: 'arm64' }[arch];
  const launcher = '#!/bin/sh\nHERE="$(dirname "$(readlink -f "$0")")"\nexec "$HERE/node" "$HERE/app/dist-service/main.js" "$@"\n';
  // The program folder, shared by the .deb (in /opt/Tabhaus) and the .tar.gz.
  const prog = path.join(STAGE, 'linux', 'Tabhaus');
  rm(path.dirname(prog));
  mkdir(prog);
  stageApp(path.join(prog, 'app'));
  fs.copyFileSync(node.bin, path.join(prog, 'node'));
  fs.chmodSync(path.join(prog, 'node'), 0o755);
  fs.copyFileSync(node.license, path.join(prog, 'NODE-LICENSE'));
  fs.writeFileSync(path.join(prog, 'tabhaus'), launcher, { mode: 0o755 });
  const desktop = (exec) => `[Desktop Entry]\nName=Tabhaus\nComment=A private AI agent for your browser side panel\nExec=${exec}\nIcon=tabhaus\nTerminal=false\nType=Application\nCategories=Utility;\n`;

  const tgz = path.join(OUT, `Tabhaus-${version}-linux-${arch}.tar.gz`);
  rm(tgz);
  run('tar', ['-czf', tgz, '-C', path.dirname(prog), 'Tabhaus']);

  const deb = path.join(STAGE, 'deb');
  rm(deb);
  mkdir(path.join(deb, 'opt'));
  fs.cpSync(prog, path.join(deb, 'opt', 'Tabhaus'), { recursive: true, verbatimSymlinks: true });
  mkdir(path.join(deb, 'usr/bin'));
  fs.symlinkSync('/opt/Tabhaus/tabhaus', path.join(deb, 'usr/bin/tabhaus'));
  mkdir(path.join(deb, 'usr/share/applications'));
  fs.writeFileSync(path.join(deb, 'usr/share/applications/tabhaus.desktop'), desktop('/opt/Tabhaus/tabhaus'));
  mkdir(path.join(deb, 'usr/share/icons/hicolor/512x512/apps'));
  fs.copyFileSync(path.join(ROOT, 'assets/icon.png'), path.join(deb, 'usr/share/icons/hicolor/512x512/apps/tabhaus.png'));
  mkdir(path.join(deb, 'DEBIAN'));
  const size = Math.ceil(Number(execFileSync('du', ['-sk', deb], { encoding: 'utf8' }).split('\t')[0]));
  fs.writeFileSync(
    path.join(deb, 'DEBIAN/control'),
    `Package: tabhaus\nVersion: ${version}\nArchitecture: ${debArch}\nMaintainer: ${pkg.author.name} <${pkg.author.email}>\nDepends: bubblewrap\nInstalled-Size: ${size}\nSection: utils\nPriority: optional\nHomepage: ${pkg.homepage}\nDescription: ${pkg.description}\n Runs a local model and controls your own browser from a side panel.\n`
  );
  // Removing the package stops the service; saved data in ~/.config/agent-browser stays.
  fs.writeFileSync(path.join(deb, 'DEBIAN/prerm'), '#!/bin/sh\npkill -f /opt/Tabhaus/app/dist-service/main.js || true\nexit 0\n', { mode: 0o755 });
  const out = path.join(OUT, `Tabhaus-${version}-linux-${debArch}.deb`);
  run('dpkg-deb', ['--build', '--root-owner-group', '-Zxz', deb, out]);
  return [out, tgz];
}

mkdir(OUT);
const built = platform === 'darwin' ? await mac() : platform === 'win32' ? await windows() : await linux();
console.log(`\nBuilt:\n${built.map((f) => `  ${path.relative(ROOT, f)} (${Math.round(fs.statSync(f).size / 1e6)} MB)`).join('\n')}`);
if (!process.argv.includes('--keep-stage')) rm(STAGE);
