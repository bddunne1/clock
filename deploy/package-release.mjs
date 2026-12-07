#!/usr/bin/env node
// deploy/package-release.mjs - builds the Windows release from dist/PunchClock.exe (run on the build machine).
//
//   npm run build:exe                    # first: dist/PunchClock.exe + dist/SHA256SUMS.txt
//   node deploy/package-release.mjs      # then:  dist/PunchClock-<version>-win-x64.zip (+ the same as a folder)
//
// Options: --exe <file> (default dist/PunchClock.exe) - --out <dir> (default dist) -
//          --winsw <WinSW.NET461.exe> (bundle the service wrapper for offline installs; must match the pin in common.ps1)
//
// Release layout (one top-level folder, so "Extract All" gives a clean folder):
//   PunchClock-<version>-win-x64/
//     PunchClock.exe  SHA256SUMS.txt  README.md
//     deploy/windows/*.ps1 *.cmd PunchClock.xml   (CRLF, ASCII)   [+ bin/WinSW.NET461.exe with --winsw]
// The scripts find the exe at ..\..\PunchClock.exe. Only Node built-ins; the zip is written by hand
// (deflate, no zip64: every file and the whole zip must stay under 4 GiB).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32, deflateRawSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt } = parseArgs({
  options: {
    exe: { type: 'string', default: path.join(root, 'dist', 'PunchClock.exe') },
    out: { type: 'string', default: path.join(root, 'dist') },
    winsw: { type: 'string' },
  },
});

const fail = (msg) => { console.error(`package-release: ERROR: ${msg}`); process.exit(1); };
const log = (msg) => console.log(`package-release: ${msg}`);
const show = (p) => (p.startsWith(root + path.sep) ? path.relative(root, p) : p);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// --- inputs -----------------------------------------------------------------------------------
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(version ?? '')) fail(`bad version in package.json: ${version}`);

const exePath = path.resolve(opt.exe);
if (!existsSync(exePath)) fail(`${exePath} not found. Build it first: npm run build:exe`);
const exe = readFileSync(exePath);
if (exe.length < 2 || exe[0] !== 0x4d || exe[1] !== 0x5a) fail(`${exePath} is not a Windows executable (no MZ header). Build with: npm run build:exe`);
const exeHash = sha256(exe);

// The build writes SHA256SUMS.txt next to the exe: the exe must still match it.
const buildSums = path.join(path.dirname(exePath), 'SHA256SUMS.txt');
if (existsSync(buildSums)) {
  const line = readFileSync(buildSums, 'utf8').split(/\r?\n/).map((l) => l.match(/^([0-9a-f]{64})\s+\*?(.+?)\s*$/i))
    .find((m) => m && m[2].toLowerCase() === path.basename(exePath).toLowerCase());
  if (line && line[1].toLowerCase() !== exeHash) fail(`${exePath} does not match ${buildSums} (changed after the build?). Rebuild: npm run build:exe`);
  if (line) log(`exe matches ${path.relative(root, buildSums)}`);
}

const scriptsDir = path.join(root, 'deploy', 'windows');
const commonPs1 = readFileSync(path.join(scriptsDir, 'common.ps1'), 'latin1');
const winswPin = (commonPs1.match(/^\$WinSWSha256\s*=\s*'([0-9A-Fa-f]{64})'/m) ?? [])[1];

// --- collect files ----------------------------------------------------------------------------
const CRLF_EXT = new Set(['.ps1', '.cmd', '.xml']);
const top = `PunchClock-${version}-win-x64`;
const files = []; // { name: zip path, data: Buffer, mtime: Date }
const add = (name, data, mtime = new Date()) => files.push({ name: `${top}/${name}`, data, mtime });

// Scripts must be CRLF (cmd.exe needs it) and ASCII (PowerShell 5.1 reads BOM-less files as ANSI).
function scriptBytes(file) {
  let buf = readFileSync(file);
  for (const b of buf) if (b > 0x7f) fail(`${path.relative(root, file)} contains non-ASCII bytes`);
  const text = buf.toString('latin1');
  const fixed = text.replace(/\r?\n/g, '\r\n');
  if (fixed !== text) {
    log(`note: converted LF to CRLF in ${path.relative(root, file)} (check git's .gitattributes / autocrlf)`);
    buf = Buffer.from(fixed, 'latin1');
  }
  return buf;
}

function walk(dir, rel = '') {
  for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.name.startsWith('.') || ent.name === 'CLAUDE.md') continue;
    const full = path.join(dir, ent.name);
    const relName = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      if (relName === 'bin') continue; // WinSW only via --winsw (verified below)
      walk(full, relName);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      const data = CRLF_EXT.has(ext) ? scriptBytes(full) : readFileSync(full);
      add(`deploy/windows/${relName}`, data, statSync(full).mtime);
    }
  }
}

add('PunchClock.exe', exe, statSync(exePath).mtime);
add('SHA256SUMS.txt', Buffer.from(`${exeHash}  PunchClock.exe\n`));
add('README.md', readFileSync(path.join(root, 'deploy', 'README.md')), statSync(path.join(root, 'deploy', 'README.md')).mtime);
walk(scriptsDir);
for (const need of ['install.cmd', 'install.ps1', 'update.cmd', 'update.ps1', 'common.ps1', 'PunchClock.xml']) {
  if (!files.some((f) => f.name === `${top}/deploy/windows/${need}`)) fail(`deploy/windows/${need} is missing`);
}
if (opt.winsw) {
  const w = readFileSync(path.resolve(opt.winsw));
  if (!winswPin) fail('no $WinSWSha256 pin found in common.ps1');
  if (sha256(w).toUpperCase() !== winswPin.toUpperCase()) fail(`${opt.winsw} does not match the WinSW SHA256 pinned in common.ps1`);
  add('deploy/windows/bin/WinSW.NET461.exe', w, statSync(path.resolve(opt.winsw)).mtime);
  log('bundled WinSW (offline install)');
}

// --- write the folder -------------------------------------------------------------------------
const outDir = path.resolve(opt.out);
const folder = path.join(outDir, top);
rmSync(folder, { recursive: true, force: true });
for (const f of files) {
  const dest = path.join(outDir, ...f.name.split('/'));
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, f.data);
}

// --- write the zip ----------------------------------------------------------------------------
function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function buildZip(entries) {
  const dirs = new Set();
  for (const e of entries) {
    const parts = e.name.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(`${parts.slice(0, i).join('/')}/`);
  }
  const all = [...[...dirs].sort().map((name) => ({ name, data: Buffer.alloc(0), mtime: new Date(), dir: true })), ...entries];
  if (all.length > 0xffff) fail('too many files for a zip without zip64');

  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of all) {
    const name = Buffer.from(e.name, 'ascii');
    const raw = e.data;
    let method = 0;
    let body = raw;
    if (!e.dir && raw.length > 0) {
      const deflated = deflateRawSync(raw, { level: 9 });
      if (deflated.length < raw.length) { method = 8; body = deflated; }
    }
    if (raw.length > 0xfffffffe || body.length > 0xfffffffe) fail(`${e.name} is too big for a zip without zip64`);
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

    chunks.push(local, name, body);
    offset += local.length + name.length + body.length;
    if (offset > 0xfffffffe) fail('zip is too big without zip64');
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(all.length, 8);
  end.writeUInt16LE(all.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, ...central, end]);
}

const zipPath = path.join(outDir, `${top}.zip`);
const zip = buildZip(files);
writeFileSync(zipPath, zip);

log(`folder ${show(folder)}${path.sep} (${files.length} files)`);
log(`zip    ${show(zipPath)} (${(zip.length / 1048576).toFixed(1)} MiB) sha256 ${sha256(zip)}`);
log(`exe    sha256 ${exeHash}  (unsigned: SmartScreen may show "Windows protected your PC")`);
