// Collect the files embedded in the executable as SEA assets.
//   web/<kiosk|admin|shared>/...   runtime web files (no tests, screenshots, notes, dotfiles)
//   migrations/NNN_*.sql           DB migrations
//   manifest.json                  { version, hash, web: [...], migrations: [...] }  (read by server/src/resources.js)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { webHash } from '../../server/src/resources.js';
import { isBlockedStaticPath } from '../../server/src/lib/staticGuard.js';

const WEB_DIRS = ['kiosk', 'admin', 'shared'];
const SKIP_DIRS = new Set(['test', 'tests', 'screenshots', 'node_modules']);
const URL_PREFIX = { kiosk: '', admin: '/admin', shared: '/shared' };

function walk(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name.toLowerCase())) out.push(...walk(path.join(dir, e.name), r));
    } else if (e.isFile() && !/\.md$/i.test(e.name)) {
      out.push(r);
    }
  }
  return out;
}

/** Returns { assets: { key: absPath }, manifest, files: number, bytes: number }. */
export function collectAssets(root) {
  const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const assets = {};
  const entries = [];
  for (const d of WEB_DIRS) {
    for (const rel of walk(path.join(root, d))) {
      // Never embed what the server would refuse to serve anyway (CLAUDE.md, *.db, test dirs, ...).
      if (isBlockedStaticPath(`${URL_PREFIX[d]}/${rel}`)) continue;
      const key = `${d}/${rel}`;
      const abs = path.join(root, d, rel);
      assets[`web/${key}`] = abs;
      entries.push([key, readFileSync(abs)]);
    }
  }
  const migDir = path.join(root, 'server/src/db/migrations');
  const migrations = readdirSync(migDir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  for (const f of migrations) assets[`migrations/${f}`] = path.join(migDir, f);
  const manifest = { version, hash: webHash(entries), web: entries.map(([k]) => k), migrations };
  const bytes = entries.reduce((n, [, b]) => n + b.length, 0);
  return { assets, manifest, files: entries.length, bytes };
}
