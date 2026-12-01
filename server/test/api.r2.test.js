// Backend guards for the QA round 2 rules (docs/API.md "QA round 2 rules (agreed)").
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { entryCutoff } from '../src/jobs/autoClockout.js';
import { nextLocalTime } from '../src/lib/time.js';
import { isBlockedStaticPath } from '../src/lib/staticGuard.js';
import { isAbsoluteDir } from '../src/lib/settings.js';
import { FailureLimiter } from '../src/lib/rateLimit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let srv, admin;
before(async () => {
  srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
  admin = await setupAdmin(srv);
});
after(() => srv.stop());

const punch = (method, value, ip = '127.0.0.1') => srv.client().post('/api/kiosk/punch', { method, value }, { 'x-test-ip': ip });

test('unknown 4–6 digit badge is retried as a PIN; wrong → WRONG_PIN and counts toward lockout', async () => {
  await admin.post('/api/admin/employees', { first_name: 'Fast', last_name: 'Typist', pin: '5678', badge_id: 'FT-1' });
  const r = await punch('badge', '5678');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.employee.first_name, 'Fast');
  const row = srv.ctx.db.prepare('SELECT in_source FROM time_entries WHERE id = ?').get(r.data.entry_id);
  assert.equal(row.in_source, 'pin');
  assert.equal((await punch('badge', 'ZZ-404', '10.0.0.9')).status, 403, 'IP rule still applies to others');
  assert.equal((await punch('badge', '1234567')).data.error, 'UNKNOWN_BADGE');
  assert.equal((await punch('badge', 'AB12')).data.error, 'UNKNOWN_BADGE');
  for (let i = 0; i < 4; i++) assert.equal((await punch('badge', '0000')).data.error, 'WRONG_PIN');
  assert.equal((await punch('badge', '0000')).status, 429);
  assert.equal((await punch('badge', 'FT-1')).status, 409, 'real badge still identified (TOO_SOON, not locked)');
  srv.advance(30_000);
});

test('127.0.0.1 and ::1 are always allowed for the kiosk', async () => {
  await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['10.5.0.0/16'] });
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal((await srv.client().get('/api/kiosk/status', { 'x-test-ip': ip })).status, 200, ip);
  }
  assert.equal((await srv.client().get('/api/kiosk/status', { 'x-test-ip': '10.6.0.1' })).status, 403);
  await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['127.0.0.1', '::1'] });
});

test('entry times: full ISO-8601 only, no calendar rollover', async () => {
  const emp = (await admin.post('/api/admin/employees', { first_name: 'Iso', last_name: 'Only' })).data.employee;
  const mk = (clock_in, clock_out) => admin.post('/api/admin/entries', { employee_id: emp.id, clock_in, clock_out, reason: 'r2' });
  for (const v of ['2026-11-02', '2026-11-02 14:00', '2026-02-30T10:00:00Z', '2026-11-02T24:00:00Z', '1700000000000', 'Nov 2 2026 10:00']) {
    const r = await mk(v, null);
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'BAD_REQUEST', 'clock_in'], v);
  }
  assert.equal((await mk('2026-11-02T08:00:00-06:00', '2026-11-02T15:00Z')).status, 201);
  assert.equal((await mk('2024-02-29T08:00:00Z', '2024-02-29T09:00:00.5Z')).status, 201);
});

test('backup_dir: only absolute, existing, writable folders outside the app folders', async () => {
  const ok = mkdtempSync(path.join(tmpdir(), 'pc-r2-bk-'));
  try {
    const set = (v) => admin.patch('/api/admin/settings', { backup_dir: v });
    for (const v of ['rel/dir', './x', path.join(ok, 'missing'), ROOT, path.join(ROOT, 'kiosk'), path.join(ROOT, 'server', 'x', '..'), path.join(ROOT, 'shared', 'fonts')]) {
      const r = await set(v);
      assert.deepEqual([r.status, r.data.field], [400, 'backup_dir'], v);
    }
    assert.equal((await set(ok)).status, 200);
    assert.equal((await admin.get('/api/admin/backup/status')).data.backup_dir, ok);
    assert.equal((await set('')).status, 200);
    const inData = path.join(srv.dataDir, 'mine');
    mkdirSync(inData);
    assert.equal((await set(inData)).status, 200, 'data dir subfolders are fine');
    await set('');
  } finally {
    rmSync(ok, { recursive: true, force: true });
  }
  assert.equal(isAbsoluteDir('D:\\Backups', 'win32'), true);
  assert.equal(isAbsoluteDir('\\\\nas\\share\\pc', 'win32'), true);
  for (const p of ['D:Backups', '\\Backups', 'Backups', '/x']) assert.equal(isAbsoluteDir(p, 'win32'), false, p);
});

test('static: database files are never served', () => {
  for (const p of ['/punchclock.db', '/admin/x.DB', '/a/punchclock.db-wal', '/punchclock.db-shm', '/b.db.', '/c.sqlite', '/d.db-journal']) {
    assert.equal(isBlockedStaticPath(p), true, p);
  }
  assert.equal(isBlockedStaticPath('/admin/js/db.js'), false);
});

test('nextLocalTime: first wall-clock occurrence after an instant (DST)', () => {
  assert.equal(nextLocalTime(new Date('2026-11-01T06:45:00Z'), '01:30').toISOString(), '2026-11-01T07:30:00.000Z');
  assert.equal(nextLocalTime(new Date('2026-11-01T05:00:00Z'), '01:30').toISOString(), '2026-11-01T06:30:00.000Z');
  assert.equal(nextLocalTime(new Date('2026-11-01T07:30:00Z'), '01:30').toISOString(), '2026-11-02T07:30:00.000Z');
  assert.equal(nextLocalTime(local(2026, 3, 7, 20, 0), '02:30').toISOString(), '2026-03-08T08:30:00.000Z');
});

test('entryCutoff: old/new whichever first, latest-ahead rules, 24 h cap', () => {
  const c = local(2026, 12, 14, 8, 0);
  const at = (h, m = 0) => local(2026, 12, 14, h, m).getTime();
  assert.equal(entryCutoff(c, '23:59', []).getTime(), at(23, 59));
  // moved to an already-passed time: old 23:59 still comes first
  assert.equal(entryCutoff(c, '13:00', [{ at: at(14), from: '23:59', to: '13:00' }]).getTime(), at(23, 59));
  // moved to a later time still ahead: the new time rules
  assert.equal(entryCutoff(c, '23:00', [{ at: at(10), from: '18:00', to: '23:00' }]).getTime(), at(23));
  // old cutoff already due before the change: it still applies
  assert.equal(entryCutoff(c, '23:00', [{ at: at(19), from: '18:00', to: '23:00' }]).getTime(), at(18));
  // next occurrence 23 h after clock-in: under the 24 h cap
  assert.equal(entryCutoff(c, '07:00', []).getTime(), local(2026, 12, 15, 7, 0).getTime());
  // unknown old time, new one passed: never sooner than its next occurrence, never later than 24 h
  assert.equal(entryCutoff(c, '07:30', [{ at: at(9), from: null, to: '07:30' }]).getTime(), local(2026, 12, 15, 7, 30).getTime());
  assert.equal(entryCutoff(c, '08:30', [{ at: at(9), from: null, to: '08:30' }]).getTime(), local(2026, 12, 15, 8, 0).getTime());
  assert.equal(iso(2026, 12, 14, 8, 0), c.toISOString());
});

test('limiter windows ignore wall-clock jumps (monotonic)', () => {
  let m = 0;
  const lim = new FailureLimiter({ max: 2, windowMs: 60_000, mono: () => m });
  const a = lim.reserve('ip');
  lim.commit('ip', a);
  const b = lim.reserve('ip');
  assert.equal(lim.reserve('ip'), 0);
  lim.succeed('ip', b);
  assert.ok(lim.reserve('ip'), 'success cleared the committed failure');
  m += 60_000;
  assert.ok(lim.reserve('ip'));
});

test('company_name: trimmed, 1–80 characters (matches the admin input cap)', async () => {
  const at80 = 'C'.repeat(80);
  let r = await admin.patch('/api/admin/settings', { company_name: `  ${at80}  ` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await admin.get('/api/admin/settings')).data.settings.company_name, at80);
  for (const v of ['C'.repeat(81), ' '.repeat(5), '']) {
    r = await admin.patch('/api/admin/settings', { company_name: v });
    assert.equal(r.status, 400, JSON.stringify(v));
    assert.equal(r.data.error, 'INVALID_SETTING');
    assert.equal(r.data.field, 'company_name');
  }
  assert.equal((await admin.get('/api/admin/settings')).data.settings.company_name, at80);
});
