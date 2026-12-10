#!/usr/bin/env node
// deploy/package-release.mjs - builds the Windows release zip (run on the build machine).
// The zip is the "advanced / manual" artifact; most users get PunchClock-Setup-<v>.exe (build-installer.mjs).
//
//   npm run build:exe                    # dist/PunchClockServer.exe + dist/SHA256SUMS.txt
//   npm run build:desktop                # dist/desktop/PunchClock-win32-x64/ (PunchClock.exe + Electron files)
//   node deploy/package-release.mjs      # dist/PunchClock-<version>-win-x64.zip (+ the same as a folder)
//
// Options: --server <file> (default dist/PunchClockServer.exe; --exe is an alias) -
//          --app <dir> (default dist/desktop/PunchClock-win32-x64) - --out <dir> (default dist) -
//          --winsw <WinSW.NET461.exe> (bundle the service wrapper for offline installs; must match the pin in common.ps1).
//          Without --winsw the build cache deploy/windows/bin/WinSW.NET461.exe is bundled if it matches the pin
//          (build-installer.mjs downloads it there).
//
// Release layout (one top-level folder, so "Extract All" gives a clean folder): see release-lib.mjs.
// The scripts find ..\..\PunchClockServer.exe and ..\..\app. Only Node built-ins; the zip is written
// by hand, one file at a time (deflate, no zip64: every size/offset is checked to fit 32 bits).

import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { crc32, deflateRawSync } from 'node:zlib';
import { DEFAULT_APP, DEFAULT_SERVER, WINSW_CACHE, collectRelease, matchesPin, root, sha256, show, winswPin, writeFolder } from './release-lib.mjs';

const { values: opt } = parseArgs({
  options: {
    server: { type: 'string' },
    exe: { type: 'string' },
    app: { type: 'string', default: DEFAULT_APP },
    out: { type: 'string', default: path.join(root, 'dist') },
    winsw: { type: 'string' },
  },
});

const fail = (msg) => { console.error(`package-release: ERROR: ${msg}`); process.exit(1); };
const log = (msg) => console.log(`package-release: ${msg}`);
const U32 = 0xffffffff;

let release;
try {
  let winsw = opt.winsw;
  if (!winsw && matchesPin(WINSW_CACHE, winswPin().pin)) winsw = WINSW_CACHE;
  release = collectRelease({ server: opt.server ?? opt.exe ?? DEFAULT_SERVER, app: opt.app, winsw, log });
} catch (err) {
  fail(err.message);
}
const { top, files, serverHash } = release;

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
writeFolder(files, folder);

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
