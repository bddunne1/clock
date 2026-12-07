// Command dispatcher shared by `node server/src/main.js` and PunchClockServer.exe (no exe needed).
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { main } from '../src/cli/dispatch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

async function run(argv, env = {}, extra = {}) {
  let out = '';
  let err = '';
  const code = await main(argv, {
    stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) }, env, ...extra,
  });
  return { code, out, err };
}

function withData(fn) {
  return async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pc-cli-'));
    try {
      await fn(dir, path.join(dir, 'punchclock.db'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test('--version / -v print the package version; --help prints usage', async () => {
  assert.deepEqual(await run(['--version']), { code: 0, out: `${VERSION}\n`, err: '' });
  assert.equal((await run(['-v'])).out, `${VERSION}\n`);
  const h = await run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /reset-admin <username> <newpassword>/);
  assert.match(h.out, /db quick-check <file>/);
});

test('unknown command / bad arguments → exit 2 with usage on stderr', async () => {
  for (const argv of [['bogus'], ['serve', 'extra'], ['reset-admin'], ['reset-admin', 'u'], ['reset-admin', 'u', 'p', 'x'],
    ['db'], ['db', 'quick-check'], ['db', 'nope', 'f.db'], ['db', 'toString', 'f.db'], ['db', 'admins', 'a', 'b']]) {
    const r = await run(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(r.out, '');
    assert.match(r.err, /Usage/);
  }
});

test('no command and `serve` start the server with the given env', async () => {
  const calls = [];
  const serve = (opts) => calls.push(opts);
  const env = { PORT: '1' };
  assert.equal((await run([], env, { serve })).code, undefined);
  assert.equal((await run(['serve'], env, { serve })).code, undefined);
  assert.deepEqual(calls, [{ env }, { env }]);
});

test('reset-admin uses PUNCHCLOCK_DATA_DIR, creates then resets; bad password → exit 1', withData(async (dir, db) => {
  const env = { PUNCHCLOCK_DATA_DIR: dir };
  const a = await run(['reset-admin', 'zed', 'password-one'], env);
  assert.deepEqual([a.code, a.out], [0, `Admin "zed" created (data: ${dir}).\n`]);
  const b = await run(['reset-admin', 'zed', 'password-two'], env);
  assert.deepEqual([b.code, b.out], [0, `Admin "zed" password reset (data: ${dir}).\n`]);
  const bad = await run(['reset-admin', 'zed', 'short'], env);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /^Error: /);
  await run(['reset-admin', 'amy', 'password-amy'], env);
  assert.deepEqual(await run(['db', 'admins', db]), { code: 0, out: 'amy\nzed\n', err: '' });
}));

test('db quick-check / backup-dir on a PunchClock DB', withData(async (dir, db) => {
  await run(['reset-admin', 'zed', 'password-one'], { PUNCHCLOCK_DATA_DIR: dir });
  assert.deepEqual(await run(['db', 'quick-check', db]), { code: 0, out: 'ok|3\n', err: '' });
  assert.deepEqual(await run(['db', 'backup-dir', db]), { code: 0, out: '', err: '' });
  const w = new DatabaseSync(db);
  w.prepare(`UPDATE settings SET value = ? WHERE key = 'backup_dir'`).run(JSON.stringify('D:\\Backups\\Punch "Clock"'));
  w.close();
  assert.deepEqual(await run(['db', 'backup-dir', db]), { code: 0, out: 'D:\\Backups\\Punch "Clock"\n', err: '' });
}));

test('db helpers: foreign DB, non-DB file, missing file; read-only', withData(async (dir) => {
  const other = path.join(dir, 'other.db');
  const o = new DatabaseSync(other);
  o.exec('CREATE TABLE employees (id INTEGER); CREATE TABLE misc (x)');
  o.close();
  assert.deepEqual(await run(['db', 'quick-check', other]), { code: 0, out: 'ok|1\n', err: '' });
  const be = await run(['db', 'backup-dir', other]);
  assert.equal(be.code, 1);
  assert.match(be.err, /no such table: settings/);

  const junk = path.join(dir, 'junk.db');
  writeFileSync(junk, 'this is not a database, just text '.repeat(40));
  const j = await run(['db', 'quick-check', junk]);
  assert.equal(j.code, 1);
  assert.match(j.err, /^Error: /);
  const m = await run(['db', 'admins', path.join(dir, 'missing.db')]);
  assert.deepEqual([m.code, m.out], [1, '']);
  assert.match(m.err, /database file not found/);
  assert.equal((await run(['db', 'admins', dir])).code, 1); // a folder

  const before = readFileSync(other);
  await run(['db', 'quick-check', other]);
  assert.deepEqual(readFileSync(other), before);
}));

test('dev entry points: main.js and cli/reset-admin.js run as processes without warnings', withData(async (dir, db) => {
  const node = (args) => spawnSync(process.execPath, args, {
    encoding: 'utf8', env: { ...process.env, PUNCHCLOCK_DATA_DIR: dir }, timeout: 30_000,
  });
  const v = node([path.join(ROOT, 'server/src/main.js'), '--version']);
  assert.deepEqual([v.status, v.stdout, v.stderr], [0, `${VERSION}\n`, '']);
  const r = node([path.join(ROOT, 'server/src/cli/reset-admin.js'), 'deploy', 'deploy-pass-1']);
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.match(r.stdout, /Admin "deploy" created/);
  const q = node([path.join(ROOT, 'server/src/main.js'), 'db', 'quick-check', db]);
  assert.deepEqual([q.status, q.stdout, q.stderr], [0, 'ok|3\n', '']);
  const u = node([path.join(ROOT, 'server/src/cli/reset-admin.js')]);
  assert.equal(u.status, 2);
}));
