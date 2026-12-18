// Start-of-day rule (API, 2026-12-16): settings defaults (also with no stored rows), validation + audit,
// cross-check, timesheet clock_in_rounded / paid_clock_in, timesheet.xlsx and kiosk hours_today.
// 2026-12-18: late band → O + W (8:31–8:40 → 8:40); late_penalty_minutes removed (PATCH → 400, stale row dropped).
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';
import { initSettings } from '../src/services/store.js';

const KEYS = ['start_rule_enabled', 'early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes'];
const DEFAULTS = [true, '08:00', 10, '08:30', 10];
let srv, c, ann;
const add = (id, a, b) => c.post('/api/admin/entries', { employee_id: id, clock_in: a, clock_out: b, reason: 'seed' });
const punch = () => srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'ANN' });
const sheet = async () => (await c.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-05&employee_id=${ann.id}`)).data;

before(async () => {
  srv = await startServer({ at: local(2026, 12, 7, 7, 0) });
  c = await setupAdmin(srv);
  ann = (await c.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', employee_code: 'A1', badge_id: 'ANN' })).data.employee;
  // Week Nov 29 – Dec 5: Mon 7:45–12:00 + 12:30–17:00; Tue 8:35:20–17:05; Wed 8:07–16:00.
  await add(ann.id, iso(2026, 11, 30, 7, 45), iso(2026, 11, 30, 12, 0));
  await add(ann.id, iso(2026, 11, 30, 12, 30), iso(2026, 11, 30, 17, 0));
  await add(ann.id, iso(2026, 12, 1, 8, 35, 20), iso(2026, 12, 1, 17, 5));
  await add(ann.id, iso(2026, 12, 2, 8, 7), iso(2026, 12, 2, 16, 0));
});
after(() => srv.stop());

test('settings: defaults returned; an install with no stored rows gets them (and startup inserts them)', async () => {
  let s = (await c.get('/api/admin/settings')).data.settings;
  assert.deepEqual(KEYS.map((k) => s[k]), DEFAULTS);
  const db = srv.ctx.db;
  const del = db.prepare('DELETE FROM settings WHERE key = ?');
  for (const k of KEYS) del.run(k); // an existing install from before 2026-12-16
  s = (await c.get('/api/admin/settings')).data.settings;
  assert.deepEqual(KEYS.map((k) => s[k]), DEFAULTS);
  const t = await sheet();
  assert.deepEqual(KEYS.map((k) => t.rules[k]), DEFAULTS);
  assert.equal('late_penalty_minutes' in s || 'late_penalty_minutes' in t.rules, false);
  assert.equal(t.employees[0].weeks[0].days[1].clock_in_rounded.kind, 'early'); // rule applies without rows
  initSettings(db, srv.now()); // what app start runs
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key IN (${KEYS.map(() => '?').join(',')})`).get(...KEYS).n, 5);
});

test('late_penalty_minutes removed: a stale row is ignored + dropped at startup; PATCH with it → 400, nothing saved', async () => {
  const db = srv.ctx.db;
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('late_penalty_minutes', '30')").run();
  const s = (await c.get('/api/admin/settings')).data.settings;
  assert.equal('late_penalty_minutes' in s, false);
  const t = await sheet();
  assert.equal('late_penalty_minutes' in t.rules, false);
  assert.equal(t.employees[0].weeks[0].days[2].clock_in_rounded.to, iso(2026, 12, 1, 8, 40)); // stale 30 has no effect
  initSettings(db, srv.now());
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'late_penalty_minutes'").get().n, 0);
  const auditBefore = (await c.get('/api/admin/audit?entity=settings')).data.items.length;
  for (const body of [{ late_penalty_minutes: 10 }, { late_penalty_minutes: 0 }, { late_window_minutes: 15, late_penalty_minutes: 10 }]) {
    const r = await c.patch('/api/admin/settings', body);
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'late_penalty_minutes'], JSON.stringify(body));
  }
  assert.equal((await c.get('/api/admin/settings')).data.settings.late_window_minutes, 10); // nothing saved
  assert.equal((await c.get('/api/admin/audit?entity=settings')).data.items.length, auditBefore);
});

test('an existing DB (0.1.4–0.1.6) with a stored late_penalty_minutes row starts, drops it and pays 8:35 from 8:40', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'punchclock-test-'));
  const at = local(2026, 12, 7, 12, 0);
  const open = () => {
    const { app, ctx, close } = createApp({ dataDir, now: () => at, mono: () => 0 });
    return new Promise((res) => {
      const server = app.listen(0, '127.0.0.1', () => res({ ctx, close, server, base: `http://127.0.0.1:${server.address().port}` }));
    });
  };
  const stop = async (a) => { await new Promise((r) => a.server.close(r)); a.close(); };
  const call = async (a, method, url, body, cookie) => {
    const res = await fetch(a.base + url, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, cookie: (res.headers.get('set-cookie') || '').split(';')[0], data: await res.json().catch(() => null) };
  };
  try {
    let a = await open();
    let r = await call(a, 'POST', '/api/setup', { username: 'boss', password: 'password123' });
    let ck = r.cookie;
    const emp = (await call(a, 'POST', '/api/admin/employees', { first_name: 'Bo', last_name: 'Ng', employee_code: 'B1' }, ck)).data.employee;
    await call(a, 'POST', '/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 12, 7, 8, 35), clock_out: iso(2026, 12, 7, 12, 0), reason: 'seed' }, ck);
    a.ctx.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('late_penalty_minutes', '10')").run(); // as 0.1.6 stored it
    await stop(a);
    a = await open(); // restart on the same data dir
    try {
      assert.equal(a.ctx.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'late_penalty_minutes'").get().n, 0);
      ck = (await call(a, 'POST', '/api/admin/login', { username: 'boss', password: 'password123' })).cookie;
      r = await call(a, 'GET', '/api/admin/settings', undefined, ck);
      assert.deepEqual([r.status, 'late_penalty_minutes' in r.data.settings, r.data.settings.late_window_minutes], [200, false, 10]);
      r = await call(a, 'GET', `/api/admin/reports/timesheet?start=2026-12-07&end=2026-12-07&employee_id=${emp.id}`, undefined, ck);
      const day = r.data.employees[0].weeks[0].days[0];
      assert.equal('late_penalty_minutes' in r.data.rules, false);
      assert.deepEqual([day.clock_in_rounded.to, day.clock_in_rounded.kind, day.hours], [iso(2026, 12, 7, 8, 40), 'late', 3.33]);
    } finally {
      await stop(a);
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('settings: validation, audit and the E + G < O cross-check', async () => {
  let r = await c.patch('/api/admin/settings', { late_window_minutes: '15', open_time: '08:45' });
  assert.deepEqual([r.status, r.data.settings.late_window_minutes, r.data.settings.open_time], [200, 15, '08:45']);
  const it = (await c.get('/api/admin/audit?entity=settings')).data.items[0];
  assert.deepEqual([it.before, it.after], [{ late_window_minutes: 10, open_time: '08:30' }, { late_window_minutes: 15, open_time: '08:45' }]);
  await c.patch('/api/admin/settings', { late_window_minutes: 10 });
  for (const [k, v] of [['start_rule_enabled', 'false'], ['early_start_time', '8:00'], ['open_time', '25:00'],
    ['early_start_grace_minutes', 121], ['late_window_minutes', -1], ['late_window_minutes', 2.5], ['late_penalty_minutes', 10]]) {
    r = await c.patch('/api/admin/settings', { [k]: v });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', k], `${k}=${v}`);
  }
  r = await c.patch('/api/admin/settings', { open_time: '08:10' }); // 8:00 + 10 is not before 8:10
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'open_time']);
  r = await c.patch('/api/admin/settings', { early_start_grace_minutes: 45, late_window_minutes: 5 });
  assert.deepEqual([r.status, r.data.field], [400, 'early_start_grace_minutes']);
  r = await c.patch('/api/admin/settings', { open_time: '07:00', early_start_time: '08:00' });
  assert.deepEqual([r.status, r.data.field], [400, 'early_start_time']);
  assert.equal((await c.get('/api/admin/settings')).data.settings.late_window_minutes, 10); // nothing saved
  r = await c.patch('/api/admin/settings', { open_time: '08:30' });
  assert.equal(r.status, 200);
});

test('timesheet: clock_in_rounded per day, paid_clock_in per entry, totals use paid times', async () => {
  const t = await sheet();
  const a = t.employees[0];
  const [, mon, tue, wed] = a.weeks[0].days;
  const byIn = (y, mo, d, h, mi, s) => a.entries.find((e) => e.clock_in === iso(y, mo, d, h, mi, s));
  const m1 = byIn(2026, 11, 30, 7, 45), m2 = byIn(2026, 11, 30, 12, 30), tu = byIn(2026, 12, 1, 8, 35, 20), we = byIn(2026, 12, 2, 8, 7);
  // Mon: 7:45 → 8:00 (early); 8:00–12:00 + 12:30–17:00 = 8.5 h, 30 min break → no lunch deduction
  assert.deepEqual(mon.clock_in_rounded, { entry_id: m1.id, from: m1.clock_in, to: iso(2026, 11, 30, 8, 0), kind: 'early' });
  assert.deepEqual([mon.hours, mon.punched_hours, mon.lunch_deducted_minutes], [8.5, 8.75, 0]);
  assert.deepEqual([m1.paid_clock_in, m2.paid_clock_in], [iso(2026, 11, 30, 8, 0), m2.clock_in]); // 2nd entry untouched
  // Tue: 8:35:20 → 8:40 (late, rounded to the end of the window); 17:05 paid as punched (2026-12-18);
  // 8h25m − 30 = 7h55m
  assert.deepEqual(tue.clock_in_rounded, { entry_id: tu.id, from: tu.clock_in, to: iso(2026, 12, 1, 8, 40), kind: 'late' });
  assert.deepEqual([tue.hours, tu.paid_clock_in, tu.paid_clock_out], [7.92, iso(2026, 12, 1, 8, 40), iso(2026, 12, 1, 17, 5)]);
  assert.equal(tu.clock_in, iso(2026, 12, 1, 8, 35, 20)); // stored punch untouched
  assert.equal(tu.hours, 8.49); // entry.hours = punched
  // Wed: 8:07 is in the grace band → paid as punched (no rounding back to 8:00); 7h53m − 30 = 7h23m
  assert.deepEqual([wed.clock_in_rounded, we.paid_clock_in, wed.hours], [null, we.clock_in, 7.38]);
  assert.equal(a.total, 23.8); // 8h30m + 7h55m + 7h23m = 23h48m
  // Switch off → punched clock-ins
  await c.patch('/api/admin/settings', { start_rule_enabled: false });
  const off = (await sheet()).employees[0];
  assert.deepEqual(off.weeks[0].days.slice(1, 4).map((d) => d.clock_in_rounded), [null, null, null]);
  assert.equal(off.entries.every((e) => e.paid_clock_in === e.clock_in), true);
  assert.deepEqual([off.weeks[0].days[1].hours, off.weeks[0].days[2].hours], [8.75, 7.99]); // Tue 8:35:20–17:05 − 30
  await c.patch('/api/admin/settings', { start_rule_enabled: true });
});

test('timesheet.xlsx day cells use the paid clock-in', async () => {
  const r = await c.get('/api/admin/export/timesheet.xlsx?start=2026-11-29&end=2026-12-05');
  const row = rowValues(readXlsx(r.data).cells, 5);
  assert.deepEqual([row[0], row[2], row[3], row[4]], ['Lee, Ann', 8.5, 7.92, 7.38]);
});

test('kiosk hours_today uses the start-of-day rule (open first entry counts 0)', async () => {
  srv.setTime(local(2026, 12, 7, 8, 38)); // Mon, late window
  assert.equal((await punch()).data.action, 'IN');
  srv.setTime(local(2026, 12, 7, 12, 0));
  const r = await punch();
  assert.deepEqual([r.data.action, r.data.hours_today], ['OUT', 3.33]); // paid from 8:40 → 3h20m
});
