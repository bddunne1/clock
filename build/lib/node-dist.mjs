// Download + verify official Node.js binaries from nodejs.org/dist (cached under build/.cache/).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Pinned runtime for PunchClockServer.exe (latest Node 24 LTS "Krypton" at the time of pinning).
export const NODE_VERSION = '24.23.0';
const DIST = `https://nodejs.org/dist/v${NODE_VERSION}`;

// What to download per platform: the file (as named in SHASUMS256.txt) and how to get the binary out.
const ARTIFACTS = {
  'win-x64': { file: 'win-x64/node.exe', bin: 'node.exe' },
  'linux-x64': { file: `node-v${NODE_VERSION}-linux-x64.tar.gz`, member: `node-v${NODE_VERSION}-linux-x64/bin/node`, bin: 'node' },
  'linux-arm64': { file: `node-v${NODE_VERSION}-linux-arm64.tar.gz`, member: `node-v${NODE_VERSION}-linux-arm64/bin/node`, bin: 'node' },
  'darwin-x64': { file: `node-v${NODE_VERSION}-darwin-x64.tar.gz`, member: `node-v${NODE_VERSION}-darwin-x64/bin/node`, bin: 'node' },
  'darwin-arm64': { file: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`, member: `node-v${NODE_VERSION}-darwin-arm64/bin/node`, bin: 'node' },
};

export const hostPlatform = () => `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function download(url) {
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    const hint = process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY ? ' (behind a proxy? set NODE_USE_ENV_PROXY=1)' : '';
    throw new Error(`download failed: ${url}: ${err.cause?.message ?? err.message}${hint}`);
  }
  if (!res.ok) throw new Error(`download failed: ${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function shasums(cacheDir) {
  const file = path.join(cacheDir, `SHASUMS256-v${NODE_VERSION}.txt`);
  if (!existsSync(file)) writeFileSync(file, await download(`${DIST}/SHASUMS256.txt`));
  const map = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([0-9a-f]{64})\s+(\S+)$/);
    if (m) map.set(m[2], m[1]);
  }
  return map;
}

/**
 * Path of the Node binary for `platform` (e.g. 'win-x64', 'linux-x64'), downloading and verifying it
 * against the release's SHASUMS256.txt on first use. Cached as <cacheDir>/node-v<ver>-<platform>/<bin>.
 */
export async function nodeBinary(platform, cacheDir, log = console.log) {
  const art = ARTIFACTS[platform];
  if (!art) throw new Error(`unsupported platform: ${platform} (supported: ${Object.keys(ARTIFACTS).join(', ')})`);
  mkdirSync(cacheDir, { recursive: true });
  const dir = path.join(cacheDir, `node-v${NODE_VERSION}-${platform}`);
  const bin = path.join(dir, art.bin);
  const stamp = `${bin}.sha256`;
  const sums = await shasums(cacheDir);
  const expected = sums.get(art.file);
  if (!expected) throw new Error(`${art.file} not listed in SHASUMS256.txt for v${NODE_VERSION}`);
  if (existsSync(bin) && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === expected) return bin;

  log(`  downloading ${DIST}/${art.file}`);
  const buf = await download(`${DIST}/${art.file}`);
  const got = sha256(buf);
  if (got !== expected) throw new Error(`SHA256 mismatch for ${art.file}: expected ${expected}, got ${got}`);
  log(`  sha256 ok ${got}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (art.member) {
    const archive = path.join(dir, path.basename(art.file));
    writeFileSync(archive, buf);
    execFileSync('tar', ['-xzf', archive, '-C', dir, art.member], { stdio: 'inherit' });
    renameSync(path.join(dir, art.member), bin);
    rmSync(path.join(dir, art.member.split('/')[0]), { recursive: true, force: true });
    rmSync(archive, { force: true });
    chmodSync(bin, 0o755);
  } else {
    writeFileSync(bin, buf);
  }
  // The stamp records the verified archive/file hash, so a cached binary is only reused for this release.
  writeFileSync(stamp, `${expected}\n`);
  return bin;
}

/** A Node binary of exactly NODE_VERSION that runs on this machine (to generate the SEA blob). */
export async function hostNode(cacheDir, log) {
  if (process.version === `v${NODE_VERSION}`) return process.execPath;
  return nodeBinary(hostPlatform(), cacheDir, log);
}
