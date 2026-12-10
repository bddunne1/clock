#!/usr/bin/env node
// Build PunchClock as ONE executable (Node Single Executable Application). No Node.js needed on the PC.
//   npm run build:exe                         → dist/PunchClockServer.exe   (Windows x64, default)
//   npm run build:exe -- --target linux-x64   → dist/punchclock-server       (local testing)
//   options: --target <win-x64|linux-x64|...>  --out <dir> (default dist)
// Steps: esbuild bundle (server/src/main.js → one CJS file) · collect SEA assets (web files, migrations,
// manifest with version) · download + SHA256-verify Node (pinned) · generate the blob with a Node of the
// same version · copy the target node binary and inject the blob with postject · write SHA256SUMS.txt.
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { NODE_VERSION, hostNode, nodeBinary, sha256 } from './lib/node-dist.mjs';
import { collectAssets } from './lib/assets.mjs';
import { peSignature, stripPeSignature } from './lib/pe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'build/.cache');
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
export const exeName = (target) => (target.startsWith('win-') ? 'PunchClockServer.exe' : 'punchclock-server');

const log = (msg) => console.log(`[build-exe] ${msg}`);
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

async function bundle(outfile) {
  const esbuild = await import('esbuild');
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'server/src/main.js')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    // Sources use import.meta.url only on the dev path (guarded); inside the exe resources come from
    // SEA assets, so the bundle must not depend on it.
    define: { 'import.meta.url': 'undefined' },
    legalComments: 'eof',
    logLevel: 'silent',
    metafile: true,
  });
  for (const w of result.warnings) log(`esbuild warning: ${w.text}`);
  if (result.warnings.length) throw new Error('esbuild reported warnings; refusing to build');
  return Object.keys(result.metafile.inputs).length;
}

// Updates the server exe lines in SHA256SUMS.txt; lines for other files (e.g. the desktop app) are kept.
const SERVER_EXES = ['PunchClockServer.exe', 'punchclock-server'];
function writeSums(outDir) {
  const file = path.join(outDir, 'SHA256SUMS.txt');
  const keep = existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !SERVER_EXES.includes(l.replace(/^[0-9a-f]{64}\s+\*?/, '')))
    : [];
  const ours = SERVER_EXES.filter((f) => existsSync(path.join(outDir, f)))
    .map((f) => `${sha256(readFileSync(path.join(outDir, f)))}  ${f}`);
  const lines = [...keep, ...ours].sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1));
  writeFileSync(file, `${lines.join('\n')}\n`);
  return ours;
}

export async function buildExe({ target = 'win-x64', out = 'dist' } = {}) {
  const outDir = path.resolve(ROOT, out);
  const work = path.join(CACHE, `work-${target}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  log(`target ${target}, Node v${NODE_VERSION}`);
  const bundleFile = path.join(work, 'punchclock.cjs');
  const inputs = await bundle(bundleFile);
  log(`bundled ${inputs} modules → ${mb(statSync(bundleFile).size)}`);

  const { assets, manifest, files, bytes } = collectAssets(ROOT);
  const manifestFile = path.join(work, 'manifest.json');
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  log(`assets: ${files} web files (${mb(bytes)}), ${manifest.migrations.length} migrations, v${manifest.version}, web hash ${manifest.hash}`);

  const blob = path.join(work, 'sea-prep.blob');
  const seaConfig = path.join(work, 'sea-config.json');
  writeFileSync(seaConfig, JSON.stringify({
    main: bundleFile,
    output: blob,
    disableExperimentalSEAWarning: true,
    useSnapshot: false, // keep the blob portable (it is generated on the build host, not the target OS)
    useCodeCache: false,
    execArgv: ['--disable-warning=ExperimentalWarning'],
    execArgvExtension: 'none', // ignore NODE_OPTIONS on the PC: the exe always runs the same way
    assets: { 'manifest.json': manifestFile, ...assets },
  }, null, 2));

  const genNode = await hostNode(CACHE, log);
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  execFileSync(genNode, ['--experimental-sea-config', seaConfig], { stdio: 'inherit', env, cwd: work });
  log(`blob ${mb(statSync(blob).size)} (generated with ${genNode === process.execPath ? 'this node' : genNode})`);

  const targetNode = await nodeBinary(target, CACHE, log);
  const exe = path.join(outDir, exeName(target));
  rmSync(exe, { force: true });
  copyFileSync(targetNode, exe);
  // Injection invalidates node.exe's Authenticode signature: strip it first so the exe is cleanly unsigned.
  if (target.startsWith('win-') && stripPeSignature(exe)) log('stripped the Authenticode signature of node.exe (unsigned exe)');
  const { inject } = await import('postject');
  await inject(exe, 'NODE_SEA_BLOB', readFileSync(blob), {
    sentinelFuse: SENTINEL_FUSE,
    overwrite: true,
    ...(target.startsWith('darwin-') ? { machoSegmentName: 'NODE_SEA' } : {}),
  });
  if (!existsSync(exe)) throw new Error('injection produced no file');
  log(`wrote ${path.relative(ROOT, exe)} (${mb(statSync(exe).size)})`);
  if (target.startsWith('win-')) {
    const buf = readFileSync(exe);
    if (buf.toString('latin1', 0, 2) !== 'MZ' || peSignature(buf).size) throw new Error('unexpected PE output');
  }
  if (target.startsWith('darwin-')) log('note: re-sign on macOS before running (codesign --sign - <exe>)');
  for (const line of writeSums(outDir)) log(`sha256 ${line}`);
  return exe;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { target: { type: 'string', default: 'win-x64' }, out: { type: 'string', default: 'dist' } },
  });
  buildExe(values).catch((err) => {
    console.error(`[build-exe] FAILED: ${err.message}`);
    process.exit(1);
  });
}
