// Resources module (dev path) + the web-file extraction used inside the executable.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isSea, appRoot, appVersion, defaultDataDir, migrations, webRoots, extractWeb, webHash,
} from '../src/resources.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = () => mkdtempSync(path.join(tmpdir(), 'pc-res-'));

test('dev mode: not SEA, repo root, version from package.json', () => {
  assert.equal(isSea(), false);
  assert.equal(appRoot(), ROOT);
  assert.equal(appVersion(), JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
});

test('defaultDataDir: PUNCHCLOCK_DATA_DIR (resolved) else <repo>/data', () => {
  assert.equal(defaultDataDir({}), path.join(ROOT, 'data'));
  assert.equal(defaultDataDir({ PUNCHCLOCK_DATA_DIR: '' }), path.join(ROOT, 'data'));
  assert.equal(defaultDataDir({ PUNCHCLOCK_DATA_DIR: 'rel/dir' }), path.resolve('rel/dir'));
});

test('migrations: every NNN_*.sql file, sorted, with version and SQL text', () => {
  const dir = path.join(ROOT, 'server/src/db/migrations');
  const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const list = migrations();
  assert.deepEqual(list.map((m) => m.name), files);
  assert.deepEqual(list.map((m) => m.version), files.map((f) => Number(f.slice(0, 3))));
  for (const m of list) assert.equal(m.sql, readFileSync(path.join(dir, m.name), 'utf8'));
  assert.equal(list[0].version, 1);
});

test('webRoots in dev: the repo folders, nothing extracted', () => {
  const d = tmp();
  try {
    assert.deepEqual(webRoots(d), {
      kiosk: path.join(ROOT, 'kiosk'), admin: path.join(ROOT, 'admin'), shared: path.join(ROOT, 'shared'), base: null,
    });
    assert.deepEqual(readdirSync(d), []);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('createApp (dev) protects the repo web folders for backup_dir', async () => {
  const { createApp } = await import('../src/app.js');
  const d = tmp();
  const { ctx, close } = createApp({ dataDir: d });
  try {
    assert.equal(ctx.appRoot, ROOT);
    for (const sub of ['kiosk', 'admin', 'shared', 'server', 'node_modules']) {
      assert.ok(ctx.protectedDirs.includes(path.join(ROOT, sub)), sub);
    }
    assert.equal(ctx.version, appVersion());
  } finally {
    close();
    rmSync(d, { recursive: true, force: true });
  }
});

const files = {
  'kiosk/index.html': '<h1>kiosk</h1>',
  'admin/index.html': '<h1>admin</h1>',
  'admin/js/app.js': 'export {}',
  'shared/tokens.css': ':root{}',
};
const read = (key) => Buffer.from(files[key]);
const man = (version, hash) => ({ version, hash, web: Object.keys(files), migrations: [] });

test('webHash: stable, order-independent, changes with content or name', () => {
  const e = Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]);
  const h = webHash(e);
  assert.match(h, /^[0-9a-f]{12}$/);
  assert.equal(webHash([...e].reverse()), h);
  assert.notEqual(webHash([...e.slice(1), [e[0][0], Buffer.from('changed')]]), h);
  assert.notEqual(webHash([...e.slice(1), ['kiosk/other.html', e[0][1]]]), h);
});

test('extractWeb: writes <base>/<version>-<hash>/, repairs changed files, prunes old versions', () => {
  const base = path.join(tmp(), 'app');
  try {
    const dir = extractWeb(base, man('1.0.0', 'aaaaaaaaaaaa'), read);
    assert.equal(dir, path.join(base, '1.0.0-aaaaaaaaaaaa'));
    for (const [k, v] of Object.entries(files)) assert.equal(readFileSync(path.join(dir, k), 'utf8'), v);
    assert.ok(existsSync(path.join(dir, '.complete')));

    // Tampered / deleted files are restored on the next start.
    writeFileSync(path.join(dir, 'kiosk/index.html'), 'evil');
    rmSync(path.join(dir, 'admin/js/app.js'));
    assert.equal(extractWeb(base, man('1.0.0', 'aaaaaaaaaaaa'), read), dir);
    assert.equal(readFileSync(path.join(dir, 'kiosk/index.html'), 'utf8'), files['kiosk/index.html']);
    assert.equal(readFileSync(path.join(dir, 'admin/js/app.js'), 'utf8'), files['admin/js/app.js']);

    // A new version replaces the old folder (and stale temp folders); unrelated entries stay.
    mkdirSync(path.join(base, '0.9.0-bbbbbbbbbbbb.tmp-123'));
    mkdirSync(path.join(base, 'keep-me'));
    const dir2 = extractWeb(base, man('1.1.0', 'cccccccccccc'), read);
    assert.deepEqual(readdirSync(base).sort(), ['1.1.0-cccccccccccc', 'keep-me']);
    assert.equal(readFileSync(path.join(dir2, 'shared/tokens.css'), 'utf8'), ':root{}');
  } finally {
    rmSync(path.dirname(base), { recursive: true, force: true });
  }
});

test('extractWeb: refuses paths outside kiosk/admin/shared', () => {
  const base = path.join(tmp(), 'app');
  try {
    for (const bad of ['../evil.html', 'server/x.js', '/etc/passwd', 'kiosk/../../x']) {
      assert.throws(() => extractWeb(base, { version: '1', hash: 'dddddddddddd', web: [bad] }, () => Buffer.from('x')), /Bad embedded web path/, bad);
    }
  } finally {
    rmSync(path.dirname(base), { recursive: true, force: true });
  }
});
