#!/usr/bin/env node
// deploy/package-release.mjs - builds the Windows release (run on the build machine).
//
//   npm run build:exe                    # dist/PunchClockServer.exe + dist/SHA256SUMS.txt
//   npm run build:desktop                # dist/desktop/PunchClock-win32-x64/ (PunchClock.exe + Electron files)
//   node deploy/package-release.mjs      # dist/PunchClock-<version>-win-x64.zip (+ the same as a folder)
//
// Options: --server <file> (default dist/PunchClockServer.exe; --exe is an alias) -
//          --app <dir> (default dist/desktop/PunchClock-win32-x64) - --out <dir> (default dist) -
//          --winsw <WinSW.NET461.exe> (bundle the service wrapper for offline installs; must match the pin in common.ps1)
//
// Release layout (one top-level folder, so "Extract All" gives a clean folder):
//   PunchClock-<version>-win-x64/
//     PunchClockServer.exe  SHA256SUMS.txt  README.md
//     app/PunchClock.exe + Electron files     (the desktop app)
//     deploy/windows/*.ps1 *.cmd PunchClockService.xml   (CRLF, ASCII)   [+ bin/WinSW.NET461.exe with --winsw]
// SHA256SUMS.txt lists PunchClockServer.exe and every file under app/ ("<sha256>  app/<path>").
// The scripts find ..\..\PunchClockServer.exe and ..\..\app. Only Node built-ins; the zip is written
// by hand, one file at a time (deflate, no zip64: every size/offset is checked to fit 32 bits).

import { createHash } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync,
  utimesSync, writeFileSync, writeSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32, deflateRawSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt } = parseArgs({
  options: {
    server: { type: 'string' },
    exe: { type: 'string' },
    app: { type: 'string', default: path.join(root, 'dist', 'desktop', 'PunchClock-win32-x64') },
    out: { type: 'string', default: path.join(root, 'dist') },
    winsw: { type: 'string' },
  },
});

const fail = (msg) => { console.error(`package-release: ERROR: ${msg}`); process.exit(1); };
const log = (msg) => console.log(`package-release: ${msg}`);
const show = (p) => (p.startsWith(root + path.sep) ? path.relative(root, p) : p);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const SERVER = 'PunchClockServer.exe';
const APP_EXE = 'PunchClock.exe';
const U32 = 0xffffffff;

// --- inputs -----------------------------------------------------------------------------------
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(version ?? '')) fail(`bad version in package.json: ${version}`);

const serverPath = path.resolve(opt.server ?? opt.exe ?? path.join(root, 'dist', SERVER));
const appDir = path.resolve(opt.app);
const missing = [];
if (!existsSync(serverPath)) missing.push(`${show(serverPath)} not found. Build it first: npm run build:exe`);
if (!existsSync(path.join(appDir, APP_EXE))) missing.push(`${show(path.join(appDir, APP_EXE))} not found. Build it first: npm run build:desktop`);
if (missing.length) fail(missing.join('\n                         '));

function isMz(file) {
  const fd = openSync(file, 'r');
  try {
    const b = Buffer.alloc(2);
    return readSync(fd, b, 0, 2, 0) === 2 && b[0] === 0x4d && b[1] === 0x5a;
  } finally { closeSync(fd); }
}
if (!isMz(serverPath)) fail(`${show(serverPath)} is not a Windows executable (no MZ header). Build with: npm run build:exe`);
if (!isMz(path.join(appDir, APP_EXE))) fail(`${show(path.join(appDir, APP_EXE))} is not a Windows executable. Build with: npm run build:desktop (win32-x64 target)`);
const serverHash = sha256(readFileSync(serverPath));

// The build writes SHA256SUMS.txt next to the server exe: the exe must still match it.
const buildSums = path.join(path.dirname(serverPath), 'SHA256SUMS.txt');
if (existsSync(buildSums)) {
  const line = readFileSync(buildSums, 'utf8').split(/\r?\n/).map((l) => l.match(/^([0-9a-f]{64})\s+\*?(.+?)\s*$/i))
    .find((m) => m && m[2].toLowerCase() === path.basename(serverPath).toLowerCase());
  if (line && line[1].toLowerCase() !== serverHash) fail(`${show(serverPath)} does not match ${show(buildSums)} (changed after the build?). Rebuild: npm run build:exe`);
  if (line) log(`server exe matches ${show(buildSums)}`);
}

const scriptsDir = path.join(root, 'deploy', 'windows');
const commonPs1 = readFileSync(path.join(scriptsDir, 'common.ps1'), 'latin1');
const winswPin = (commonPs1.match(/^\$WinSWSha256\s*=\s*'([0-9A-Fa-f]{64})'/m) ?? [])[1];

// --- collect files ----------------------------------------------------------------------------
// Entries: { name: path inside the release folder ('/' separators), src?: file to copy, data?: Buffer, mtime }
const CRLF_EXT = new Set(['.ps1', '.cmd', '.xml']);
const top = `PunchClock-${version}-win-x64`;
const files = [];
const addFile = (name, src) => files.push({ name, src, mtime: statSync(src).mtime });
const addData = (name, data, mtime = new Date()) => files.push({ name, data, mtime });

// Scripts must be CRLF (cmd.exe needs it) and ASCII (PowerShell 5.1 reads BOM-less files as ANSI).
function scriptBytes(file) {
  let buf = readFileSync(file);
  for (const b of buf) if (b > 0x7f) fail(`${show(file)} contains non-ASCII bytes`);
  const text = buf.toString('latin1');
  const fixed = text.replace(/\r?\n/g, '\r\n');
  if (fixed !== text) {
    log(`note: converted LF to CRLF in ${show(file)} (check git's .gitattributes / autocrlf)`);
    buf = Buffer.from(fixed, 'latin1');
  }
  return buf;
}

function walkScripts(dir, rel = '') {
  for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.name.startsWith('.') || ent.name === 'CLAUDE.md') continue;
    const full = path.join(dir, ent.name);
    const relName = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      if (relName === 'bin') continue; // WinSW only via --winsw (verified below)
      walkScripts(full, relName);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (CRLF_EXT.has(ext)) addData(`deploy/windows/${relName}`, scriptBytes(full), statSync(full).mtime);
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
    if (!/^[\x20-\x7e]+$/.test(relName)) fail(`app file name is not plain ASCII: ${relName}`);
    if (ent.isDirectory()) out.push(...walkApp(full, relName));
    else if (ent.isFile()) out.push({ rel: relName, full });
    else fail(`unexpected entry (link?) in the app folder: ${full}`);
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
walkScripts(scriptsDir);
for (const need of ['install.cmd', 'install.ps1', 'update.cmd', 'update.ps1', 'common.ps1', 'PunchClockService.xml', 'kiosk-autostart.ps1']) {
  if (!files.some((f) => f.name === `deploy/windows/${need}`)) fail(`deploy/windows/${need} is missing`);
}
if (opt.winsw) {
  const wPath = path.resolve(opt.winsw);
  if (!winswPin) fail('no $WinSWSha256 pin found in common.ps1');
  if (sha256(readFileSync(wPath)).toUpperCase() !== winswPin.toUpperCase()) fail(`${opt.winsw} does not match the WinSW SHA256 pinned in common.ps1`);
  addFile('deploy/windows/bin/WinSW.NET461.exe', wPath);
  log('bundled WinSW (offline install)');
}
log(`server ${show(serverPath)} - app ${show(appDir)} (${appFiles.length} files)`);

// --- remove stale releases --------------------------------------------------------------------
const outDir = path.resolve(opt.out);
mkdirSync(outDir, { recursive: true });
for (const ent of readdirSync(outDir, { withFileTypes: true })) {
  if (/^PunchClock-\d+\.\d+\.\d+([-+][\w.-]+)?-win-x64(\.zip)?$/.test(ent.name)) {
    rmSync(path.join(outDir, ent.name), { recursive: true, force: true });
    log(`removed old ${show(path.join(outDir, ent.name))}`);
  }
}

// --- write the folder -------------------------------------------------------------------------
const folder = path.join(outDir, top);
for (const f of files) {
  const dest = path.join(folder, ...f.name.split('/'));
  mkdirSync(path.dirname(dest), { recursive: true });
  if (f.src) copyFileSync(f.src, dest);
  else writeFileSync(dest, f.data);
  utimesSync(dest, f.mtime, f.mtime);
}

// --- write the zip (streamed: one file in memory at a time) -----------------------------------
function dosDateTime(d) {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function writeZip(zipPath, entries) {
  const dirs = new Set();
  for (const e of entries) {
    const parts = `${top}/${e.name}`.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(`${parts.slice(0, i).join('/')}/`);
  }
  const all = [
    ...[...dirs].sort().map((name) => ({ zipName: name, dir: true, mtime: new Date() })),
    ...entries.map((e) => ({ ...e, zipName: `${top}/${e.name}` })),
  ];
  if (all.length > 0xffff) fail('too many files for a zip without zip64');

  const fd = openSync(zipPath, 'w');
  const central = [];
  let offset = 0;
  const write = (buf) => { writeSync(fd, buf); offset += buf.length; };
  try {
    for (const e of all) {
      const name = Buffer.from(e.zipName, 'ascii');
      const raw = e.dir ? Buffer.alloc(0) : (e.data ?? readFileSync(e.src));
      let method = 0;
      let body = raw;
      if (raw.length > 0) {
        const deflated = deflateRawSync(raw, { level: 6 });
        if (deflated.length < raw.length) { method = 8; body = deflated; }
      }
      if (raw.length >= U32 || body.length >= U32) fail(`${e.zipName} is too big for a zip without zip64`);
      if (offset >= U32) fail('zip is too big without zip64 (local header offset over 4 GiB)');
      const crc = raw.length ? crc32(raw) >>> 0 : 0;
      const { time, date } = dosDateTime(e.mtime);

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);          // version needed: 2.0
      local.writeUInt16LE(0, 6);           // flags
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(raw.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);          // extra length

      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0);
      cen.writeUInt16LE(20, 4);            // made by: MS-DOS, 2.0
      cen.writeUInt16LE(20, 6);
      cen.writeUInt16LE(0, 8);
      cen.writeUInt16LE(method, 10);
      cen.writeUInt16LE(time, 12);
      cen.writeUInt16LE(date, 14);
      cen.writeUInt32LE(crc, 16);
      cen.writeUInt32LE(body.length, 20);
      cen.writeUInt32LE(raw.length, 24);
      cen.writeUInt16LE(name.length, 28);
      cen.writeUInt16LE(0, 30);            // extra
      cen.writeUInt16LE(0, 32);            // comment
      cen.writeUInt16LE(0, 34);            // disk
      cen.writeUInt16LE(0, 36);            // internal attributes
      cen.writeUInt32LE(e.dir ? 0x10 : 0x20, 38); // DOS attributes: directory / archive
      cen.writeUInt32LE(offset, 42);
      central.push(cen, name);

      write(local);
      write(name);
      write(body);
    }
    const cdStart = offset;
    if (cdStart >= U32) fail('zip is too big without zip64 (central directory offset over 4 GiB)');
    for (const b of central) write(b);
    const cdSize = offset - cdStart;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(all.length, 8);
    end.writeUInt16LE(all.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdStart, 16);
    end.writeUInt16LE(0, 20);
    write(end);
  } finally {
    closeSync(fd);
  }
  return { size: offset, count: all.length };
}

const zipPath = path.join(outDir, `${top}.zip`);
const z = writeZip(zipPath, files);
const inputBytes = files.reduce((n, f) => n + (f.data ? f.data.length : statSync(f.src).size), 0);

log(`folder ${show(folder)}${path.sep} (${files.length} files, ${(inputBytes / 1048576).toFixed(1)} MiB)`);
log(`zip    ${show(zipPath)} (${(z.size / 1048576).toFixed(1)} MiB, ${z.count} entries) sha256 ${sha256(readFileSync(zipPath))}`);
log(`server sha256 ${serverHash}`);
log('both exes are unsigned: SmartScreen may show "Windows protected your PC" (see README)');
