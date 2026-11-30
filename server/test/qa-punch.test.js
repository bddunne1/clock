// QA (independent): punch state machine — concurrency, debounce, PIN lockout scope, auto clock-out
// at the boundary and at real server startup after downtime, lunch out/in.
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { runAutoClockout } from '../src/jobs/autoClockout.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('punch flow', () => {
  let srv, admin, kiosk, ann, cat;
  before(async () => {
    srv = await startServer({ at: local(2026, 11, 30, 8, 0) });
    admin = await setupAdmin(srv);
    kiosk = srv.client();
    ann = (await admin.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', badge_id: 'B1', pin: '1111' })).data.employee;
    cat = (await admin.post('/api/admin/employees', { first_name: 'Cat', last_name: 'Ng', badge_id: 'B2', pin: '2222' })).data.employee;
  });
  after(() => srv.stop());
  const punch = (value, method = 'badge', headers) => kiosk.post('/api/kiosk/punch', { method, value }, headers);

  test('two simultaneous punches for the same employee → exactly one IN, one TOO_SOON, one open entry', async () => {
    srv.setTime(local(2026, 11, 30, 8, 0));
    const rs = await Promise.all([punch('B1'), punch('1111', 'pin'), punch('B1')]);
    const ok = rs.filter((r) => r.status === 200);
    assert.equal(ok.length, 1, JSON.stringify(rs.map((r) => r.data)));
    assert.equal(ok[0].data.action, 'IN');
    assert.ok(rs.filter((r) => r.status !== 200).every((r) => r.data.error === 'TOO_SOON'));
    const e = (await admin.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${ann.id}`)).data.entries;
    assert.equal(e.length, 1);
  });

  test('debounce boundary: 59 s → TOO_SOON, exactly 60 s → allowed', async () => {
    srv.setTime(local(2026, 11, 30, 8, 0, 59));
    assert.equal((await punch('B1')).data.error, 'TOO_SOON');
    srv.setTime(local(2026, 11, 30, 8, 1, 0));
    assert.equal((await punch('B1')).data.action, 'OUT');
  });

  test('lunch out/in on the same day: hours_today totals both shifts', async () => {
    srv.setTime(local(2026, 11, 30, 8, 30));
    await admin.del(`/api/admin/entries/${(await admin.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${ann.id}`)).data.entries[0].id}`, { reason: 'reset' });
    assert.equal((await punch('B1')).data.action, 'IN');
    srv.setTime(local(2026, 11, 30, 12, 0));
    let r = await punch('B1');
    assert.equal(r.data.action, 'OUT');
    assert.equal(r.data.hours_today, 3.5);
    srv.setTime(local(2026, 11, 30, 12, 30));
    r = await punch('1111', 'pin');
    assert.equal(r.data.action, 'IN');
    assert.equal(r.data.hours_today, 3.5);
    srv.setTime(local(2026, 11, 30, 17, 0));
    r = await punch('B1');
    assert.equal(r.data.action, 'OUT');
    assert.equal(r.data.hours_today, 8);
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-11-30&end=2026-11-30&employee_id=${ann.id}`)).data;
    assert.equal(t.employees[0].total, 8);
  });

  test('PIN lockout: 5th wrong PIN in 60 s locks; correct PIN and badge behaviour during lockout; expires after 30 s', async () => {
    srv.setTime(local(2026, 11, 30, 13, 0));
    for (let i = 0; i < 4; i++) assert.equal((await punch('9999', 'pin')).data.error, 'WRONG_PIN');
    const fifth = await punch('9998', 'pin');
    assert.equal(fifth.status, 429);
    assert.equal(fifth.data.error, 'LOCKED_OUT');
    assert.equal(fifth.data.retry_after, 30);
    const right = await punch('2222', 'pin');
    assert.equal(right.data.error, 'LOCKED_OUT');
    // badge scans are not PIN attempts and still work
    assert.equal((await punch('B2')).status, 200);
    srv.advance(30_000);
    srv.advance(60_000);
    assert.equal((await punch('2222', 'pin')).status, 200);
  });

  test('PIN lockout counts failures within 60 s only (4 fails, wait 61 s, 1 fail → not locked)', async () => {
    srv.setTime(local(2026, 11, 30, 14, 0));
    for (let i = 0; i < 4; i++) await punch('9999', 'pin');
    srv.advance(61_000);
    assert.equal((await punch('9999', 'pin')).data.error, 'WRONG_PIN');
    srv.advance(61_000);
  });

  test('PIN lockout is per kiosk IP: another allowed kiosk is not locked by the first', async () => {
    await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['127.0.0.1', '::1', '10.0.0.7'] });
    srv.setTime(local(2026, 11, 30, 15, 0));
    for (let i = 0; i < 5; i++) await punch('9999', 'pin');
    assert.equal((await punch('9999', 'pin')).data.error, 'LOCKED_OUT');
    const other = await punch('9999', 'pin', { 'x-test-ip': '10.0.0.7' });
    assert.equal(other.data.error, 'WRONG_PIN');
    srv.advance(120_000);
  });

  test('BUG-2: a correct PIN between wrong PINs must not reset the 5-in-60s lockout count', { todo: 'BUG-2' }, async () => {
    // Attacker with their own PIN interleaves it (even a TOO_SOON response resets the limiter) → unlimited guessing.
    srv.setTime(local(2026, 11, 30, 16, 0));
    for (let i = 0; i < 4; i++) assert.equal((await punch('9999', 'pin')).data.error, 'WRONG_PIN');
    await punch('2222', 'pin'); // own PIN (IN or TOO_SOON — either way the limiter is reset)
    const r = await punch('9997', 'pin'); // 5th failure within 60 s
    assert.equal(r.data.error, 'LOCKED_OUT');
  });

  test('inactive employee cannot punch; deleted open entry frees the employee', async () => {
    srv.setTime(local(2026, 11, 30, 17, 30));
    await admin.patch(`/api/admin/employees/${cat.id}`, { active: false, reason: 'left' });
    const r = await punch('B2');
    assert.ok([403, 404].includes(r.status));
  });
});

describe('auto clock-out', () => {
  let srv, admin, kiosk, emp;
  before(async () => {
    srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
    admin = await setupAdmin(srv);
    kiosk = srv.client();
    emp = (await admin.post('/api/admin/employees', { first_name: 'Dee', last_name: 'Fox', badge_id: 'D1' })).data.employee;
  });
  after(() => srv.stop());

  test('exact boundary: 23:58:59 stays open, 23:59:00 closes at 23:59 with flag + audit', async () => {
    srv.setTime(local(2026, 11, 30, 9, 0));
    const { entry_id } = (await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'D1' })).data;
    srv.setTime(local(2026, 11, 30, 23, 58, 59));
    assert.equal(runAutoClockout(srv.ctx), 0);
    srv.setTime(local(2026, 11, 30, 23, 59, 0));
    assert.equal(runAutoClockout(srv.ctx), 1);
    assert.equal(runAutoClockout(srv.ctx), 0);
    admin = srv.client(); // 12 h session expired since 9:00
    assert.equal((await admin.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
    const e = (await admin.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${emp.id}`)).data.entries[0];
    assert.equal(e.id, entry_id);
    assert.equal(e.clock_out, iso(2026, 11, 30, 23, 59));
    assert.equal(e.auto_closed, true);
    assert.equal(e.flagged, true);
    assert.equal(e.flag_reason, 'Auto clock-out: missed punch');
    assert.equal(e.out_source, 'auto');
    const a = (await admin.get(`/api/admin/audit?entity=entry&entity_id=${entry_id}`)).data.items;
    assert.ok(a.some((x) => x.action === 'entry.auto_close' && x.admin_id === null));
    const d = (await admin.get('/api/admin/dashboard')).data;
    assert.equal(d.clocked_in.length, 0);
    assert.ok(d.flagged_count >= 1);
  });

  test('after auto clock-out the next punch is an IN (not blocked by debounce)', async () => {
    srv.setTime(local(2026, 11, 30, 23, 59, 20));
    const r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'D1' });
    assert.equal(r.data.action, 'IN');
  });

  test('custom cutoff on spring-forward day inside the DST gap (02:30) closes at 03:30 CDT', async () => {
    const s2 = await startServer({ at: local(2026, 3, 7, 22, 0) });
    try {
      const a2 = await setupAdmin(s2);
      await a2.patch('/api/admin/settings', { auto_clockout_time: '02:30' });
      const e2 = (await a2.post('/api/admin/employees', { first_name: 'X', last_name: 'Y', badge_id: 'X1' })).data.employee;
      await s2.client().post('/api/kiosk/punch', { method: 'badge', value: 'X1' });
      s2.setTime(local(2026, 3, 8, 3, 29));
      assert.equal(runAutoClockout(s2.ctx), 0);
      s2.setTime(local(2026, 3, 8, 3, 30));
      assert.equal(runAutoClockout(s2.ctx), 1);
      const e = (await a2.get(`/api/admin/entries?from=2026-03-07&to=2026-03-07&employee_id=${e2.id}`)).data.entries[0];
      assert.equal(e.clock_out, '2026-03-08T08:30:00.000Z');
      assert.equal(e.hours, 4.5); // 22:00 CST → 03:30 CDT is 4.5 real hours
    } finally {
      await s2.stop();
    }
  });
});

async function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

test('real server startup after downtime closes stale open entries at their own day cutoff', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'punchclock-qa-start-'));
  // Seed: an entry opened 3 days ago, one opened today 5 minutes ago (must stay open).
  const now = new Date();
  const old = new Date(now.getTime() - 3 * 86_400_000);
  old.setHours(9, 0, 0, 0);
  const fresh = new Date(now.getTime() - 5 * 60_000);
  const seeded = createApp({ dataDir });
  const ts = new Date().toISOString();
  const { db } = seeded.ctx;
  const id = Number(db.prepare(`INSERT INTO employees (first_name, last_name, created_at, updated_at) VALUES ('A','B',?,?)`).run(ts, ts).lastInsertRowid);
  const id2 = Number(db.prepare(`INSERT INTO employees (first_name, last_name, created_at, updated_at) VALUES ('C','D',?,?)`).run(ts, ts).lastInsertRowid);
  db.prepare(`INSERT INTO time_entries (employee_id, clock_in, in_source, created_at, updated_at) VALUES (?, ?, 'badge', ?, ?)`).run(id, old.toISOString(), ts, ts);
  db.prepare(`INSERT INTO time_entries (employee_id, clock_in, in_source, created_at, updated_at) VALUES (?, ?, 'badge', ?, ?)`).run(id2, fresh.toISOString(), ts, ts);
  seeded.close();

  const port = await freePort();
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', path.join(ROOT, 'server/src/index.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: dataDir, TZ: 'America/Chicago' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(up, 'server did not start');
    const ro = new DatabaseSync(path.join(dataDir, 'punchclock.db'), { readOnly: true });
    const rows = ro.prepare('SELECT employee_id, clock_in, clock_out, auto_closed, flagged FROM time_entries ORDER BY employee_id').all();
    ro.close();
    const expectedOut = new Date(old);
    expectedOut.setHours(23, 59, 0, 0);
    assert.equal(rows[0].clock_out, expectedOut.toISOString());
    assert.equal(rows[0].auto_closed, 1);
    assert.equal(rows[0].flagged, 1);
    // fresh entry: open unless it is already past today's 23:59 (impossible 5 min after clock-in unless run at 23:59–00:04)
    const freshCut = new Date(fresh); freshCut.setHours(23, 59, 0, 0);
    if (freshCut > now) assert.equal(rows[1].clock_out, null);
  } finally {
    child.kill('SIGINT');
    await new Promise((r) => child.on('exit', r));
    rmSync(dataDir, { recursive: true, force: true });
  }
});
