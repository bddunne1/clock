// deploy/release-lib.mjs - shared by package-release.mjs (zip) and build-installer.mjs (Setup exe).
//
// collectRelease() checks the two builds and returns the list of files of the Windows release:
//   PunchClockServer.exe  SHA256SUMS.txt  README.md  README.txt (CRLF, for Notepad)
//   app/PunchClock.exe + Electron files     (the desktop app)
//   deploy/windows/*.ps1 *.cmd PunchClockService.xml   (CRLF, ASCII)   [+ bin/WinSW.NET461.exe]
// SHA256SUMS.txt lists PunchClockServer.exe and every file under app/ ("<sha256>  app/<path>").
// Errors are thrown as Error with a message meant for the person running the build.
// Only Node built-ins.

import { createHash } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync,
  statSync, utimesSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SERVER = 'PunchClockServer.exe';
export const APP_EXE = 'PunchClock.exe';
export const DEFAULT_SERVER = path.join(root, 'dist', SERVER);
export const DEFAULT_APP = path.join(root, 'dist', 'desktop', 'PunchClock-win32-x64');
export const SCRIPTS_DIR = path.join(root, 'deploy', 'windows');
// Build-time cache of the service wrapper; also where the scripts look for an offline copy.
export const WINSW_CACHE = path.join(SCRIPTS_DIR, 'bin', 'WinSW.NET461.exe');
export const CRLF_EXT = new Set(['.ps1', '.cmd', '.xml']);

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const show = (p) => (p.startsWith(root + path.sep) ? path.relative(root, p) : p);

export function readVersion() {
  const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(version ?? '')) throw new Error(`bad version in package.json: ${version}`);
  return version;
}

export function isMz(file) {
  const fd = openSync(file, 'r');
  try {
    const b = Buffer.alloc(2);
    return readSync(fd, b, 0, 2, 0) === 2 && b[0] === 0x4d && b[1] === 0x5a;
  } finally { closeSync(fd); }
}

// --- WinSW (pinned in common.ps1) -------------------------------------------------------------
export function winswPin() {
  const commonPs1 = readFileSync(path.join(SCRIPTS_DIR, 'common.ps1'), 'latin1');
  const pin = (commonPs1.match(/^\$WinSWSha256\s*=\s*'([0-9A-Fa-f]{64})'/m) ?? [])[1];
  const url = (commonPs1.match(/^\$WinSWUrl\s*=\s*'(https:[^']+)'/m) ?? [])[1];
  if (!pin) throw new Error('no $WinSWSha256 pin found in deploy/windows/common.ps1');
  if (!url) throw new Error('no $WinSWUrl found in deploy/windows/common.ps1');
  return { pin: pin.toUpperCase(), url };
}

export const matchesPin = (file, pin) => existsSync(file) && sha256(readFileSync(file)).toUpperCase() === pin;

// Returns the path of a verified WinSW.NET461.exe: `from` if given (must match the pin), else the
// cache deploy/windows/bin/WinSW.NET461.exe, downloading it there first if missing or different.
export async function ensureWinSW({ from, log = console.log } = {}) {
  const { pin, url } = winswPin();
  if (from) {
    const p = path.resolve(from);
    if (!existsSync(p)) throw new Error(`${from} not found`);
    if (!matchesPin(p, pin)) throw new Error(`${from} does not match the WinSW SHA256 pinned in common.ps1`);
    return p;
  }
  if (matchesPin(WINSW_CACHE, pin)) return WINSW_CACHE;
  log(`downloading WinSW from ${url}`);
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    const hint = process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY ? ' (behind a proxy? set NODE_USE_ENV_PROXY=1)' : '';
    throw new Error(`WinSW download failed: ${err.cause?.message ?? err.message}${hint}. Or pass --winsw <WinSW.NET461.exe>.`);
  }
  if (!res.ok) throw new Error(`WinSW download failed: HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf).toUpperCase();
  if (got !== pin) throw new Error(`downloaded WinSW has SHA256 ${got}, expected the pinned ${pin}. Nothing was saved.`);
  mkdirSync(path.dirname(WINSW_CACHE), { recursive: true });
  const tmp = `${WINSW_CACHE}.${process.pid}.tmp`;
  writeFileSync(tmp, buf);
  renameSync(tmp, WINSW_CACHE);
  log(`WinSW verified and cached in ${show(WINSW_CACHE)}`);
  return WINSW_CACHE;
}

// --- scripts ----------------------------------------------------------------------------------
// Scripts must be CRLF (cmd.exe needs it) and ASCII (PowerShell 5.1 reads BOM-less files as ANSI).
export function scriptBytes(file, log = console.log) {
  let buf = readFileSync(file);
  for (const b of buf) if (b > 0x7f) throw new Error(`${show(file)} contains non-ASCII bytes`);
  const text = buf.toString('latin1');
  const fixed = text.replace(/\r?\n/g, '\r\n');
  if (fixed !== text) {
    log(`note: converted LF to CRLF in ${show(file)} (check git's .gitattributes / autocrlf)`);
    buf = Buffer.from(fixed, 'latin1');
  }
  return buf;
}

// The plain-text quick start at the top of the zip (opens in Notepad: CRLF, ASCII).
export function readmeTxt(version) {
  return Buffer.from([
    `PunchClock ${version} - how to install (full guide: README.md)`,
    `1. Easiest: double-click PunchClock-Setup-${version}.exe (a separate file, from the same place as this zip) and follow the steps.`,
    '2. Using this zip instead: do NOT open or run files from inside the zip. Always use Setup or Extract All.',
    '3. Right-click the zip file > Extract All... > Extract.',
    '4. In the extracted folder open deploy\\windows and double-click install.cmd.',
    '',
  ].join('\r\n'), 'ascii');
}

/**
 * Checks the builds and returns { version, top, files, serverHash, appCount }.
 * files: [{ name ('/' separators, relative to the release folder), src?: file to copy, data?: Buffer, mtime }]
 */
export function collectRelease({ server = DEFAULT_SERVER, app = DEFAULT_APP, winsw, log = console.log } = {}) {
  const version = readVersion();
  const serverPath = path.resolve(server);
  const appDir = path.resolve(app);
  const missing = [];
  if (!existsSync(serverPath)) missing.push(`${show(serverPath)} not found. Build it first: npm run build:exe`);
  if (!existsSync(path.join(appDir, APP_EXE))) missing.push(`${show(path.join(appDir, APP_EXE))} not found. Build it first: npm run build:desktop`);
  if (missing.length) throw new Error(missing.join('\n  '));
  if (!isMz(serverPath)) throw new Error(`${show(serverPath)} is not a Windows executable (no MZ header). Build with: npm run build:exe`);
  if (!isMz(path.join(appDir, APP_EXE))) throw new Error(`${show(path.join(appDir, APP_EXE))} is not a Windows executable. Build with: npm run build:desktop (win32-x64 target)`);
  const serverHash = sha256(readFileSync(serverPath));

  // The build writes SHA256SUMS.txt next to the server exe: the exe must still match it.
  const buildSums = path.join(path.dirname(serverPath), 'SHA256SUMS.txt');
  if (existsSync(buildSums)) {
    const line = readFileSync(buildSums, 'utf8').split(/\r?\n/).map((l) => l.match(/^([0-9a-f]{64})\s+\*?(.+?)\s*$/i))
      .find((m) => m && m[2].toLowerCase() === path.basename(serverPath).toLowerCase());
    if (line && line[1].toLowerCase() !== serverHash) throw new Error(`${show(serverPath)} does not match ${show(buildSums)} (changed after the build?). Rebuild: npm run build:exe`);
    if (line) log(`server exe matches ${show(buildSums)}`);
  }

  const files = [];
  const addFile = (name, src) => files.push({ name, src, mtime: statSync(src).mtime });
  const addData = (name, data, mtime = new Date()) => files.push({ name, data, mtime });

  function walkScripts(dir, rel = '') {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name.startsWith('.') || ent.name === 'CLAUDE.md') continue;
      const full = path.join(dir, ent.name);
      const relName = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (relName === 'bin') continue; // WinSW only via `winsw` (verified below)
        walkScripts(full, relName);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (CRLF_EXT.has(ext)) addData(`deploy/windows/${relName}`, scriptBytes(full, log), statSync(full).mtime);
        else addFile(`deploy/windows/${relName}`, full);
      }
    }
  }

  // Every regular file of the app folder (Electron needs all of them: dlls, paks, resources/app.asar, locales).
  function walkApp(dir, rel = '') {
    const out = [];
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const full = path.join(dir, ent.name);
      const relName = rel ? `${rel}/${ent.name}` : ent.name;
      if (!/^[\x20-\x7e]+$/.test(relName)) throw new Error(`app file name is not plain ASCII: ${relName}`);
      if (ent.isDirectory()) out.push(...walkApp(full, relName));
      else if (ent.isFile()) out.push({ rel: relName, full });
      else throw new Error(`unexpected entry (link?) in the app folder: ${full}`);
    }
    return out;
  }

  const sumLines = [`${serverHash}  ${SERVER}`];
  addFile(SERVER, serverPath);
  const appFiles = walkApp(appDir);
  for (const f of appFiles) {
    addFile(`app/${f.rel}`, f.full);
    sumLines.push(`${sha256(readFileSync(f.full))}  app/${f.rel}`);
  }
  addData('SHA256SUMS.txt', Buffer.from(`${sumLines.join('\n')}\n`, 'ascii'));
  addFile('README.md', path.join(root, 'deploy', 'README.md'));
  addData('README.txt', readmeTxt(version));
  walkScripts(SCRIPTS_DIR);
  for (const need of ['install.cmd', 'install.ps1', 'update.cmd', 'update.ps1', 'uninstall.ps1', 'common.ps1', 'PunchClockService.xml', 'kiosk-autostart.ps1']) {
    if (!files.some((f) => f.name === `deploy/windows/${need}`)) throw new Error(`deploy/windows/${need} is missing`);
  }
  if (winsw) {
    const { pin } = winswPin();
    if (!matchesPin(path.resolve(winsw), pin)) throw new Error(`${winsw} does not match the WinSW SHA256 pinned in common.ps1`);
    addFile('deploy/windows/bin/WinSW.NET461.exe', path.resolve(winsw));
    log('bundled WinSW (offline install)');
  }
  log(`server ${show(serverPath)} - app ${show(appDir)} (${appFiles.length} files)`);
  return { version, top: `PunchClock-${version}-win-x64`, files, serverHash, appCount: appFiles.length };
}

// Writes the files into `folder` (deleted first), keeping their mtimes. Returns the total bytes.
export function writeFolder(files, folder) {
  rmSync(folder, { recursive: true, force: true });
  let bytes = 0;
  for (const f of files) {
    const dest = path.join(folder, ...f.name.split('/'));
    mkdirSync(path.dirname(dest), { recursive: true });
    if (f.src) copyFileSync(f.src, dest);
    else writeFileSync(dest, f.data);
    utimesSync(dest, f.mtime, f.mtime);
    bytes += f.data ? f.data.length : statSync(f.src).size;
  }
  return bytes;
}
