// QA (independent): backups — missing folder, unwritable target, retention only touches our files,
// failure surfaced on the dashboard, backup is a usable SQLite copy.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { maybeRunScheduledBackup } from '../src/jobs/backup.js';
import { startServer, setupAdmin, local } from './helpers/server.js';

let srv, admin, scratch;
before(async () => {
  srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
  admin = await setupAdmin(srv);
  scratch = mkdtempSync(path.join(tmpdir(), 'punchclock-qa-bak-'));
});
after(async () => { await srv.stop(); rmSync(scratch, { recursive: true, force: true }); });

test('missing folder is refused on save (R2 rule); backup is a readable DB copy', async () => {
  const dir = path.join(scratch, 'a', 'b', 'c');
  assert.equal((await admin.patch('/api/admin/settings', { backup_dir: dir })).status, 400, 'R2 rule: backup_dir must exist');
  mkdirSync(dir, { recursive: true });
  assert.equal((await admin.patch('/api/admin/settings', { backup_dir: dir })).status, 200);
  await admin.post('/api/admin/employees', { first_name: 'Bk', last_name: 'Up' });
  const r = await admin.post('/api/admin/backup/run');
  assert.equal(r.status, 200);
  assert.equal(r.data.last_backup.ok, true);
  assert.equal(path.basename(r.data.last_backup.path), 'punchclock-20261130-0900.db');
  const db = new DatabaseSync(r.data.last_backup.path, { readOnly: true });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM employees WHERE last_name = 'Up'").get().n, 1);
  db.close();
  // same minute again → suffixed, not overwritten
  const r2 = await admin.post('/api/admin/backup/run');
  assert.equal(path.basename(r2.data.last_backup.path), 'punchclock-20261130-0900-2.db');
});

test('unwritable target (path under a regular file) → 500 BACKUP_FAILED, shown on dashboard, audited', async () => {
  const file = path.join(scratch, 'not-a-dir');
  writeFileSync(file, 'x');
  // R2 rule: refused on save; the run-time failure is reached when a saved folder later turns into a file.
  assert.equal((await admin.patch('/api/admin/settings', { backup_dir: path.join(file, 'sub') })).status, 400);
  const gone = path.join(scratch, 'was-a-dir');
  mkdirSync(gone);
  assert.equal((await admin.patch('/api/admin/settings', { backup_dir: gone })).status, 200);
  rmSync(gone, { recursive: true });
  writeFileSync(gone, 'x');
  const r = await admin.post('/api/admin/backup/run');
  assert.equal(r.status, 500);
  assert.equal(r.data.error, 'BACKUP_FAILED');
  assert.equal(r.data.last_backup.ok, false);
  assert.ok(r.data.last_backup.error);
  const d = (await admin.get('/api/admin/dashboard')).data;
  assert.equal(d.last_backup.ok, false);
  const a = (await admin.get('/api/admin/audit?entity=backup')).data.items[0];
  assert.equal(a.action, 'backup.fail');
});

test('retention keeps newest N of OUR files and never touches other files', async () => {
  const dir = path.join(scratch, 'ret');
  mkdirSync(dir);
  const ours = ['punchclock-20261101-0200.db', 'punchclock-20261102-0200.db', 'punchclock-20261103-0200.db', 'punchclock-20261103-0200-2.db'];
  const foreign = ['punchclock.db', 'punchclock-notes.db', 'punchclock-20261101-0200.db.bak', 'Punchclock-20261101-0200.db',
    'other-20261101-0200.db', 'punchclock-2026110-0200.db', 'readme.txt', 'punchclock-20261101-0200.db-wal'];
  for (const f of [...ours, ...foreign]) writeFileSync(path.join(dir, f), 'x');
  mkdirSync(path.join(dir, 'punchclock-20261001-0200.db.d'));
  await admin.patch('/api/admin/settings', { backup_dir: dir, backup_keep: 2 });
  srv.setTime(local(2026, 11, 30, 10, 0));
  const r = await admin.post('/api/admin/backup/run');
  assert.equal(r.status, 200);
  const left = readdirSync(dir).sort();
  for (const f of foreign) assert.ok(left.includes(f), `foreign file ${f} was deleted`);
  assert.ok(left.includes('punchclock-20261130-1000.db'));
  assert.ok(left.includes('punchclock-20261103-0200-2.db'));
  assert.ok(!left.includes('punchclock-20261103-0200.db'));
  assert.ok(!left.includes('punchclock-20261101-0200.db'));
  assert.ok(existsSync(path.join(dir, 'punchclock-20261001-0200.db.d')));
});

test('scheduled backup runs once per day at backup_time', async () => {
  await admin.patch('/api/admin/settings', { backup_dir: path.join(scratch, 'sched'), backup_keep: 30, backup_time: '02:00' });
  srv.setTime(local(2026, 12, 1, 1, 59));
  assert.equal(maybeRunScheduledBackup(srv.ctx), null);
  srv.setTime(local(2026, 12, 1, 2, 0));
  assert.equal(maybeRunScheduledBackup(srv.ctx).ok, true);
  srv.setTime(local(2026, 12, 1, 2, 1));
  assert.equal(maybeRunScheduledBackup(srv.ctx), null);
  srv.setTime(local(2026, 12, 2, 2, 0));
  assert.equal(maybeRunScheduledBackup(srv.ctx).ok, true);
});
