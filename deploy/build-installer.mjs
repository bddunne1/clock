#!/usr/bin/env node
// deploy/build-installer.mjs - builds dist/PunchClock-Setup-<version>.exe, the one file users double-click.
//
//   npm run build:exe && npm run build:desktop
//   node deploy/build-installer.mjs          # (npm run installer)
//
// Needs NSIS 3 (`makensis` on PATH, or --makensis <path>; Linux: apt-get install nsis). It
//   1. gets WinSW.NET461.exe (deploy/windows/bin/ cache, else downloaded) and checks it against the SHA256
//      pinned in deploy/windows/common.ps1, so the installer works offline,
//   2. stages the same files as the release zip (release-lib.mjs) + WinSW + deploy/installer/setup.ps1
//      in <out>/installer-stage/release/,
//   3. runs makensis -WX on deploy/installer/PunchClock.nsi (warnings fail the build).
// Options: --server <file> --app <dir> --out <dir> (default dist) --winsw <file> --makensis <path> --keep-stage
// Behind an HTTPS proxy (WinSW download) set NODE_USE_ENV_PROXY=1, or pass --winsw.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  DEFAULT_APP, DEFAULT_SERVER, collectRelease, ensureWinSW, isMz, root, scriptBytes, sha256, show, writeFolder,
} from './release-lib.mjs';

const { values: opt } = parseArgs({
  options: {
    server: { type: 'string', default: DEFAULT_SERVER },
    app: { type: 'string', default: DEFAULT_APP },
    out: { type: 'string', default: path.join(root, 'dist') },
    winsw: { type: 'string' },
    makensis: { type: 'string', default: 'makensis' },
    'keep-stage': { type: 'boolean', default: false },
  },
});

const log = (msg) => console.log(`build-installer: ${msg}`);
const fail = (msg) => { console.error(`build-installer: ERROR: ${msg}`); process.exit(1); };

try {
  const nsis = spawnSync(opt.makensis, ['-VERSION'], { encoding: 'utf8' });
  if (nsis.error || nsis.status !== 0) fail(`makensis not found (${opt.makensis}). Install NSIS 3 (Linux: apt-get install nsis) or pass --makensis <path>.`);
  log(`NSIS ${nsis.stdout.trim()}`);

  const winsw = await ensureWinSW({ from: opt.winsw, log });
  const release = collectRelease({ server: opt.server, app: opt.app, winsw, log });
  const { version } = release;
  const setupPs1 = path.join(root, 'deploy', 'installer', 'setup.ps1');
  release.files.push({ name: 'deploy/installer/setup.ps1', data: scriptBytes(setupPs1, log), mtime: statSync(setupPs1).mtime });

  const outDir = path.resolve(opt.out);
  const stage = path.join(outDir, 'installer-stage');
  mkdirSync(outDir, { recursive: true });
  const bytes = writeFolder(release.files, path.join(stage, 'release'));
  log(`staged ${release.files.length} files (${(bytes / 1048576).toFixed(1)} MiB) in ${show(stage)}`);

  for (const ent of readdirSync(outDir)) {
    if (/^PunchClock-Setup-\d+\.\d+\.\d+([-+][\w.-]+)?\.exe$/.test(ent)) {
      rmSync(path.join(outDir, ent), { force: true });
      log(`removed old ${show(path.join(outDir, ent))}`);
    }
  }
  const outFile = path.join(outDir, `PunchClock-Setup-${version}.exe`);
  const viVersion = `${version.match(/^\d+\.\d+\.\d+/)[0]}.0`;
  const icon = path.join(root, 'desktop', 'assets', 'icon.ico');
  if (!existsSync(icon)) fail(`${show(icon)} not found`);
  const sizeKb = Math.ceil(bytes / 1024);

  const args = [
    '-WX', '-V2', '-INPUTCHARSET', 'UTF8',
    `-DVERSION=${version}`, `-DVIVERSION=${viVersion}`, `-DSTAGE=${stage}`, `-DICON=${icon}`,
    `-DOUTFILE=${outFile}`, `-DSIZE_KB=${sizeKb}`,
    path.join(root, 'deploy', 'installer', 'PunchClock.nsi'),
  ];
  log('running makensis (LZMA solid compression, about 5-10 minutes)...');
  const t0 = Date.now();
  const r = spawnSync(opt.makensis, args, { stdio: 'inherit' });
  if (r.error) fail(`makensis did not run: ${r.error.message}`);
  if (r.status !== 0) fail(`makensis failed (${r.signal ? `killed by ${r.signal}` : `exit code ${r.status}`})`);
  if (!existsSync(outFile) || !isMz(outFile)) fail(`${show(outFile)} was not created`);
  if (!opt['keep-stage']) rmSync(stage, { recursive: true, force: true });

  const size = statSync(outFile).size;
  log(`setup  ${show(outFile)} (${(size / 1048576).toFixed(1)} MiB, ${((Date.now() - t0) / 1000).toFixed(0)} s) sha256 ${sha256(readFileSync(outFile))}`);
  log('the Setup exe is unsigned: SmartScreen shows "Windows protected your PC" (More info > Run anyway; see README)');
} catch (err) {
  fail(err.message);
}
