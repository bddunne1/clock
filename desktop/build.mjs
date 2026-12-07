// Packages the PunchClock desktop app (Electron shell around the local server).
//   node desktop/build.mjs [--target win-x64|linux-x64] [--out <dir>]
// -> <out>/PunchClock-win32-x64/PunchClock.exe (+ Electron runtime files, resources/app.asar)
//    <out>/PunchClock-linux-x64/PunchClock     (for the Playwright tests)
// Electron is downloaded once from GitHub releases, checked against the pinned SHA-256 below and
// cached in desktop/.cache/. Behind an HTTPS proxy set NODE_USE_ENV_PROXY=1.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as asar from '@electron/asar';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
import * as ResEdit from 'resedit';

export const ELECTRON_VERSION = '45.6.1';
// From https://github.com/electron/electron/releases/download/v45.6.1/SHASUMS256.txt
const ARTIFACTS = {
  'win-x64': { zip: 'win32-x64', sha256: 'e7677a96d51a3c6f4eb6b3d9fc68600f50720e31b9d9ce2f5afab1bbe091348d', bin: 'electron.exe', out: 'PunchClock.exe' },
  'linux-x64': { zip: 'linux-x64', sha256: 'c0970f342bf3d1483195437015f1bb0d319478f6c3d210d538ed21e4222f6a3c', bin: 'electron', out: 'PunchClock' },
};
const KEEP_LOCALES = new Set(['en-US.pak', 'es.pak', 'es-419.pak']); // Chromium UI strings (dialogs); others dropped

const DESKTOP = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(DESKTOP, '..');
const CACHE = path.join(DESKTOP, '.cache');
const log = (...a) => console.log('[build:desktop]', ...a);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function parseCli(argv) {
  const opts = { target: 'win-x64', out: path.join(REPO, 'dist', 'desktop') };
  for (let i = 0; i < argv.length; i++) {
    const [k, inline] = argv[i].split('=', 2);
    const val = () => inline ?? argv[++i];
    if (k === '--target') opts.target = val();
    else if (k === '--out') opts.out = path.resolve(val());
    else throw new Error(`unknown option ${argv[i]} (use --target win-x64|linux-x64, --out <dir>)`);
  }
  if (!ARTIFACTS[opts.target]) throw new Error(`unsupported target ${opts.target} (supported: ${Object.keys(ARTIFACTS).join(', ')})`);
  return opts;
}

async function electronZip(art) {
  mkdirSync(CACHE, { recursive: true });
  const name = `electron-v${ELECTRON_VERSION}-${art.zip}.zip`;
  const file = path.join(CACHE, name);
  if (existsSync(file) && sha256(readFileSync(file)) === art.sha256) return file;
  const url = `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${name}`;
  log(`downloading ${url}`);
  let res;
  try { res = await fetch(url); } catch (err) {
    const hint = process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY ? ' (behind a proxy? set NODE_USE_ENV_PROXY=1)' : '';
    throw new Error(`download failed: ${url}: ${err.cause?.message ?? err.message}${hint}`);
  }
  if (!res.ok) throw new Error(`download failed: ${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (got !== art.sha256) throw new Error(`SHA256 mismatch for ${name}: expected ${art.sha256}, got ${got}`);
  log(`sha256 ok ${got}`);
  writeFileSync(`${file}.tmp`, buf);
  renameSync(`${file}.tmp`, file);
  return file;
}

function unzip(zip, dir) {
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync('unzip', ['-q', '-o', zip, '-d', dir], { stdio: 'inherit' });
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    execFileSync('tar', ['-xf', zip, '-C', dir], { stdio: 'inherit' }); // Windows 10+/macOS bsdtar reads zip
  }
}

/** resources/app.asar: desktop/app/* + icon + a generated package.json (name, version, main). */
async function packApp(resourcesDir, version) {
  const stage = mkdtempSync(path.join(os.tmpdir(), 'punchclock-desktop-'));
  try {
    for (const f of readdirSync(path.join(DESKTOP, 'app'))) cpSync(path.join(DESKTOP, 'app', f), path.join(stage, f), { recursive: true });
    cpSync(path.join(DESKTOP, 'assets', 'icon.png'), path.join(stage, 'icon.png'));
    writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify({
      name: 'punchclock', productName: 'PunchClock', version, description: 'PunchClock time clock', main: 'main.cjs', private: true,
    }, null, 2)}\n`);
    await asar.createPackage(stage, path.join(resourcesDir, 'app.asar'));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** Icon + version resources of PunchClock.exe (pure JS; strips Electron's Authenticode signature). */
function brandWindowsExe(exe, version) {
  const bin = ResEdit.NtExecutable.from(readFileSync(exe), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(bin);
  const ico = ResEdit.Data.IconFile.from(readFileSync(path.join(DESKTOP, 'assets', 'icon.ico')));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  if (!groups.length) throw new Error('no icon group in electron.exe');
  for (const g of groups) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, ico.icons.map((i) => i.data));
  }
  const [vi] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  const [maj, min, pat] = version.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const langs = vi.getAllLanguagesForStringValues();
  const lang = langs[0] || { lang: 1033, codepage: 1200 };
  vi.setFileVersion(maj, min, pat, 0, lang.lang);
  vi.setProductVersion(maj, min, pat, 0, lang.lang);
  vi.setStringValues(lang, {
    ProductName: 'PunchClock', FileDescription: 'PunchClock', CompanyName: 'PunchClock',
    InternalName: 'PunchClock', OriginalFilename: 'PunchClock.exe', LegalCopyright: '',
    FileVersion: version, ProductVersion: version,
  });
  vi.removeStringValue(lang, 'SquirrelAwareVersion'); // no Squirrel installer: don't get --squirrel-* calls
  vi.outputToResourceEntries(res.entries);
  res.outputResource(bin);
  writeFileSync(exe, Buffer.from(bin.generate()));
}

const dirSize = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((s, f) => s + dirSize(path.join(p, f)), 0) : statSync(p).size);

export async function build(opts) {
  const art = ARTIFACTS[opts.target];
  const version = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
  const outDir = path.join(opts.out, `PunchClock-${art.zip}`);
  log(`PunchClock ${version} for ${opts.target} with Electron ${ELECTRON_VERSION}`);
  const zip = await electronZip(art);
  rmSync(outDir, { recursive: true, force: true });
  unzip(zip, outDir);

  const resources = path.join(outDir, 'resources');
  rmSync(path.join(resources, 'default_app.asar'), { force: true });
  const locales = path.join(outDir, 'locales');
  for (const f of readdirSync(locales)) if (!KEEP_LOCALES.has(f)) rmSync(path.join(locales, f));
  await packApp(resources, version);

  const exe = path.join(outDir, art.out);
  renameSync(path.join(outDir, art.bin), exe);
  if (opts.target.startsWith('win')) brandWindowsExe(exe, version);
  await flipFuses(exe, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false, // no ELECTRON_RUN_AS_NODE: the exe is never a general Node runtime
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    // Node inspector stays enabled on linux only: Playwright's _electron needs it for the tests.
    [FuseV1Options.EnableNodeCliInspectArguments]: !opts.target.startsWith('win'),
  });
  writeFileSync(path.join(outDir, 'version.txt'), `PunchClock ${version}\nElectron ${ELECTRON_VERSION}\n`);
  log(`-> ${path.relative(REPO, exe)} (${(dirSize(outDir) / 1048576).toFixed(1)} MB folder)`);
  return { outDir, exe, version };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  build(parseCli(process.argv.slice(2))).catch((err) => { console.error('[build:desktop] FAILED:', err.message); process.exit(1); });
}
