import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { runAutoClockout, cutoffFor, AUTO_REASON } from '../src/jobs/autoClockout.js';
import { runBackup, maybeRunScheduledBackup, pruneBackups, backupFileName } from '../src/jobs/backup.js';
import { tick } from '../src/jobs/scheduler.js';
import { resetAdmin } from '../src/cli/reset-admin.js';

let srv, c, kiosk, emp;
before(async () => {
  srv = await startServer({ at: local(2026, 11, 30, 8, 0) });
  c = await setupAdmin(srv);
  kiosk = srv.client();
  emp = (await c.post('/api/admin/employees', { first_name: 'Max', last_name: 'Miss', badge_id: 'M1' })).data.employee;
});
after(() => srv.stop());

/** Move the clock and log in again (admin sessions expire after 12 h). */
async function go(d) {
  srv.setTime(d);
  await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
}

test('cutoffFor: same day, or next day if clocked in after cutoff; DST-safe', () => {
  assert.equal(cutoffFor(local(2026, 11, 30, 8), '23:59').getTime(), local(2026, 11, 30, 23, 59).getTime());
  assert.equal(cutoffFor(local(2026, 11, 30, 23, 59, 30), '23:59').getTime(), local(2026, 12, 1, 23, 59).getTime());
  assert.equal(cutoffFor(local(2026, 3, 8, 1, 0), '23:59').toISOString(), '2026-03-09T04:59:00.000Z');
  assert.equal(cutoffFor(local(2026, 11, 1, 1, 0), '23:59').toISOString(), '2026-11-02T05:59:00.000Z');
});

test('auto clock-out closes open entries at the cutoff, flags + audits them', async () => {
  await go(local(2026, 11, 30, 8, 0));
  await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'M1' });
  await go(local(2026, 11, 30, 23, 58));
  assert.equal(runAutoClockout(srv.ctx), 0);
  await go(local(2026, 11, 30, 23, 59, 20));
  assert.equal(runAutoClockout(srv.ctx), 1);
  assert.equal(runAutoClockout(srv.ctx), 0); // idempotent
  const [e] = (await c.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${emp.id}`)).data.entries;
  assert.equal(e.clock_out, iso(2026, 11, 30, 23, 59));
  assert.equal(e.out_source, 'auto');
  assert.equal(e.auto_closed, true);
  assert.equal(e.flagged, true);
  assert.equal(e.flag_reason, AUTO_REASON);
  assert.equal(e.hours, 15.98);
  const a = (await c.get(`/api/admin/audit?entity=entry&entity_id=${e.id}`)).data.items[0];
  assert.equal(a.action, 'entry.auto_close');
  assert.equal(a.admin_id, null);
  assert.equal((await c.get('/api/admin/dashboard')).data.flagged_count, 1);
  // Auto-close does not trigger the debounce: employee can punch right after
  const r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'M1' });
  assert.equal(r.data.action, 'IN');
  await c.post(`/api/admin/entries/${e.id}/resolve`, { reason: 'ok' });
});

test('auto clock-out at startup catches entries left open while server was down', async () => {
  // Max clocked in at 23:59:20 on Nov 30 (above). Server "comes back" on Dec 3.
  await go(local(2026, 12, 3, 7, 0));
  tick(srv.ctx);
  const list = (await c.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${emp.id}&flagged=1`)).data.entries;
  assert.equal(list.length, 1);
  assert.equal(list[0].clock_out, iso(2026, 12, 1, 23, 59));
  assert.equal((await c.get('/api/admin/dashboard')).data.clocked_in.length, 0);
});

test('auto clock-out honours the configured time', async () => {
  await c.patch('/api/admin/settings', { auto_clockout_time: '19:00' });
  await go(local(2026, 12, 3, 9, 0));
  await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'M1' });
  await go(local(2026, 12, 3, 18, 59));
  assert.equal(runAutoClockout(srv.ctx), 0);
  await go(local(2026, 12, 3, 19, 0));
  assert.equal(runAutoClockout(srv.ctx), 1);
  await c.patch('/api/admin/settings', { auto_clockout_time: '23:59' });
});

test('backup: VACUUM INTO file named punchclock-YYYYMMDD-HHmm.db, valid DB, status endpoint', async () => {
  await go(local(2026, 12, 3, 14, 5));
  const r = await c.post('/api/admin/backup/run');
  assert.equal(r.status, 200);
  assert.equal(r.data.last_backup.ok, true);
  assert.equal(path.basename(r.data.last_backup.path), 'punchclock-20261203-1405.db');
  const copy = new DatabaseSync(r.data.last_backup.path, { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM employees').get().n, 1);
  copy.close();
  // same minute → distinct file, still .db
  const again = runBackup(srv.ctx);
  assert.match(path.basename(again.path), /^punchclock-20261203-1405-2\.db$/);
  const st = (await c.get('/api/admin/backup/status')).data;
  assert.equal(st.backup_dir, path.join(srv.dataDir, 'backups'));
  assert.equal(st.next_run, local(2026, 12, 4, 2, 0).toISOString());
  assert.equal((await c.get('/api/admin/dashboard')).data.last_backup.ok, true);
});

test('backup: scheduled once per day at backup_time', () => {
  srv.setTime(local(2026, 12, 4, 1, 59));
  assert.equal(maybeRunScheduledBackup(srv.ctx), null);
  srv.setTime(local(2026, 12, 4, 2, 0));
  assert.equal(maybeRunScheduledBackup(srv.ctx)?.ok, true);
  srv.setTime(local(2026, 12, 4, 2, 1));
  assert.equal(maybeRunScheduledBackup(srv.ctx), null);
  srv.setTime(local(2026, 12, 5, 9, 30)); // server was off at 02:00 → catches up
  assert.equal(maybeRunScheduledBackup(srv.ctx)?.ok, true);
});

test('backup: failure recorded and shown, never throws', async () => {
  await go(local(2026, 12, 5, 10, 0));
  const blocker = path.join(srv.dataDir, 'not-a-dir');
  // backup_dir is checked on save (R2 rule), so the folder disappears afterwards and a file takes its place.
  mkdirSync(blocker);
  assert.equal((await c.patch('/api/admin/settings', { backup_dir: blocker })).status, 200);
  rmSync(blocker, { recursive: true });
  writeFileSync(blocker, 'x');
  const r = await c.post('/api/admin/backup/run');
  assert.equal(r.status, 500);
  assert.equal(r.data.error, 'BACKUP_FAILED');
  const d = (await c.get('/api/admin/dashboard')).data;
  assert.equal(d.last_backup.ok, false);
  assert.ok(d.last_backup.error);
  await c.patch('/api/admin/settings', { backup_dir: '' });
});

test('pruneBackups keeps newest N', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pc-prune-'));
  const names = ['punchclock-20261201-0200.db', 'punchclock-20261202-0200.db', 'punchclock-20261202-0200-2.db',
    'punchclock-20261203-0200.db', 'other.txt'];
  for (const n of names) writeFileSync(path.join(dir, n), '');
  const removed = pruneBackups(dir, 2);
  assert.deepEqual(removed.sort(), ['punchclock-20261201-0200.db', 'punchclock-20261202-0200.db']);
  assert.deepEqual(readdirSync(dir).sort(), ['other.txt', 'punchclock-20261202-0200-2.db', 'punchclock-20261203-0200.db']);
  rmSync(dir, { recursive: true });
  assert.equal(backupFileName(local(2026, 1, 2, 3, 4)), 'punchclock-20260102-0304.db');
});

test('backup retention via settings', async () => {
  await c.patch('/api/admin/settings', { backup_keep: 2 });
  for (let i = 0; i < 3; i++) {
    srv.advance(60_000);
    runBackup(srv.ctx);
  }
  assert.equal(readdirSync(path.join(srv.dataDir, 'backups')).filter((f) => f.endsWith('.db')).length, 2);
});

test('reset-admin CLI logic: resets password, creates if missing, audits with admin_id NULL', async () => {
  // Uses the live test DB (WAL allows a second connection).
  const r1 = await resetAdmin({ dataDir: srv.dataDir, username: 'boss', password: 'recovered123' });
  assert.deepEqual(r1, { id: 1, created: false });
  assert.equal((await c.get('/api/admin/me')).status, 401); // sessions revoked
  const login = await c.post('/api/admin/login', { username: 'boss', password: 'recovered123' });
  assert.equal(login.status, 200);
  const r2 = await resetAdmin({ dataDir: srv.dataDir, username: 'newboss', password: 'brandnew123' });
  assert.equal(r2.created, true);
  const a = (await c.get('/api/admin/audit?entity=admin&limit=2')).data.items;
  assert.deepEqual(a.map((i) => [i.action, i.admin_id]), [['admin.reset_cli', null], ['admin.reset_cli', null]]);
  await assert.rejects(resetAdmin({ dataDir: srv.dataDir, username: 'x', password: 'short' }));
});

test('static serving: kiosk at /, admin at /admin/', async () => {
  const kioskRoot = path.join(srv.dataDir, 'www-kiosk');
  const adminRoot = path.join(srv.dataDir, 'www-admin');
  mkdirSync(kioskRoot);
  mkdirSync(adminRoot);
  writeFileSync(path.join(kioskRoot, 'index.html'), '<h1>kiosk</h1>');
  writeFileSync(path.join(adminRoot, 'index.html'), '<h1>admin</h1>');
  const { createApp } = await import('../src/app.js');
  const { app, close } = createApp({ dataDir: path.join(srv.dataDir, 'static-test'), staticRoots: { kiosk: kioskRoot, admin: adminRoot } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(await (await fetch(`${base}/`)).text(), '<h1>kiosk</h1>');
    assert.equal(await (await fetch(`${base}/admin/`)).text(), '<h1>admin</h1>');
    const redir = await fetch(`${base}/admin`, { redirect: 'manual' });
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.get('location'), '/admin/');
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
  } finally {
    await new Promise((r) => server.close(r));
    close();
  }
});
