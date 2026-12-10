// App resources: version, migration SQL, web roots, default data dir.
// Dev (ESM sources): read from the repo. Single executable (PunchClockServer.exe, Node SEA): read from the
// embedded SEA assets (see build/build-exe.mjs); web files are extracted once per version+content hash
// to <dataDir>/app/<version>-<hash>/ and then served by the normal express.static + staticGuard path.
import { isSea as nodeIsSea, getAsset } from 'node:sea';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The build replaces import.meta.url with undefined: inside the bundle only the SEA path is valid.
const SOURCE_URL = import.meta.url;
const WEB_DIRS = ['kiosk', 'admin', 'shared'];
const MIGRATION_RE = /^\d{3}_.+\.sql$/;

let seaFlag;
/** True when running as the single executable (guarded: false on any error / outside SEA). */
export function isSea() {
  if (seaFlag === undefined) {
    try {
      seaFlag = nodeIsSea();
    } catch {
      seaFlag = false;
    }
  }
  return seaFlag;
}

function devRoot() {
  if (typeof SOURCE_URL !== 'string') throw new Error('This bundle only runs inside the PunchClockServer executable');
  return path.resolve(path.dirname(fileURLToPath(SOURCE_URL)), '../..');
}

let manifestCache;
/** Embedded manifest: { version, hash, web: ['kiosk/index.html', ...], migrations: ['001_init.sql', ...] }. */
export function manifest() {
  manifestCache ??= JSON.parse(getAsset('manifest.json', 'utf8'));
  return manifestCache;
}

/** Folder the app lives in: the repo root in dev, the exe's folder in the executable. */
export function appRoot() {
  return isSea() ? path.dirname(process.execPath) : devRoot();
}

let versionCache;
export function appVersion() {
  versionCache ??= isSea()
    ? manifest().version
    : JSON.parse(readFileSync(path.join(devRoot(), 'package.json'), 'utf8')).version;
  return versionCache;
}

/** PUNCHCLOCK_DATA_DIR, else ./data next to the code (repo root in dev, exe folder in the executable). */
export function defaultDataDir(env = process.env) {
  return path.resolve(env.PUNCHCLOCK_DATA_DIR || path.join(appRoot(), 'data'));
}

/** Migration files sorted by name: [{ name, version, sql }]. */
export function migrations() {
  let list;
  if (isSea()) {
    list = manifest().migrations.map((name) => ({ name, sql: getAsset(`migrations/${name}`, 'utf8') }));
  } else {
    const dir = path.join(devRoot(), 'server/src/db/migrations');
    list = readdirSync(dir).map((name) => ({ name, sql: null, file: path.join(dir, name) }));
  }
  return list
    .filter((m) => MIGRATION_RE.test(m.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((m) => ({ name: m.name, version: Number(m.name.slice(0, 3)), sql: m.sql ?? readFileSync(m.file, 'utf8') }));
}

/**
 * Static web roots { kiosk, admin, shared, base }. Dev: the repo folders (base = null). Executable: the
 * folder the embedded files were extracted to (base = <dataDir>/app, protected from backup_dir).
 */
export function webRoots(dataDir) {
  if (!isSea()) {
    const root = devRoot();
    return { kiosk: path.join(root, 'kiosk'), admin: path.join(root, 'admin'), shared: path.join(root, 'shared'), base: null };
  }
  const base = path.join(dataDir, 'app');
  const dir = extractWeb(base, manifest(), (key) => getAsset(`web/${key}`));
  return { kiosk: path.join(dir, 'kiosk'), admin: path.join(dir, 'admin'), shared: path.join(dir, 'shared'), base };
}

const sameBytes = (file, buf) => {
  try {
    return readFileSync(file).equals(buf);
  } catch {
    return false;
  }
};

/**
 * Write the manifest's web files under <base>/<version>-<hash>/ (exported for tests; `read(key)` returns
 * the file bytes). An existing complete folder is verified file by file and repaired; a new one is
 * written to a temp folder and renamed into place. Older extracted versions are removed (best effort).
 */
export function extractWeb(base, { version, hash, web }, read) {
  const name = `${version}-${hash}`;
  const dir = path.join(base, name);
  const files = web.map((key) => {
    const rel = path.normalize(key);
    if (path.isAbsolute(rel) || rel.startsWith('..') || !WEB_DIRS.includes(rel.split(path.sep)[0])) {
      throw new Error(`Bad embedded web path: ${key}`);
    }
    return { rel, buf: Buffer.from(read(key)) };
  });
  mkdirSync(base, { recursive: true });
  if (existsSync(path.join(dir, '.complete'))) {
    for (const f of files) {
      const target = path.join(dir, f.rel);
      if (sameBytes(target, f.buf)) continue;
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, f.buf);
    }
  } else {
    const tmp = path.join(base, `${name}.tmp-${process.pid}`);
    rmSync(tmp, { recursive: true, force: true });
    for (const f of files) {
      const target = path.join(tmp, f.rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, f.buf);
    }
    for (const d of WEB_DIRS) mkdirSync(path.join(tmp, d), { recursive: true });
    writeFileSync(path.join(tmp, '.complete'), `${name}\n`);
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  }
  for (const entry of readdirSync(base)) {
    if (entry === name || !/^[\w.+-]+-[0-9a-f]{12}(\.tmp-\d+)?$/.test(entry)) continue;
    try {
      rmSync(path.join(base, entry), { recursive: true, force: true });
    } catch {
      /* in use or locked: try again next start */
    }
  }
  return dir;
}

/** Content hash used in the extract folder name (shared with the build script). */
export function webHash(entries) {
  const h = createHash('sha256');
  for (const [key, buf] of [...entries].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    h.update(`${key}\0${buf.length}\0`);
    h.update(buf);
  }
  return h.digest('hex').slice(0, 12);
}
