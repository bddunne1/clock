// Start-of-day rule (API, 2026-12-16): settings defaults (also with no stored rows), validation + audit,
// cross-check, timesheet clock_in_rounded / paid_clock_in, timesheet.xlsx and kiosk hours_today.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';
import { initSettings } from '../src/services/store.js';

const KEYS = ['start_rule_enabled', 'early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes', 'late_penalty_minutes'];
const DEFAULTS = [true, '08:00', 10, '08:30', 10, 10];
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
  assert.equal(t.employees[0].weeks[0].days[1].clock_in_rounded.kind, 'early'); // rule applies without rows
  initSettings(db, srv.now()); // what app start runs
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key IN (${KEYS.map(() => '?').join(',')})`).get(...KEYS).n, 6);
});

test('settings: validation, audit and the E + G < O cross-check', async () => {
  let r = await c.patch('/api/admin/settings', { late_penalty_minutes: '15', open_time: '08:45' });
  assert.deepEqual([r.status, r.data.settings.late_penalty_minutes, r.data.settings.open_time], [200, 15, '08:45']);
  const it = (await c.get('/api/admin/audit?entity=settings')).data.items[0];
  assert.deepEqual([it.before, it.after], [{ late_penalty_minutes: 10, open_time: '08:30' }, { late_penalty_minutes: 15, open_time: '08:45' }]);
  for (const [k, v] of [['start_rule_enabled', 'false'], ['early_start_time', '8:00'], ['open_time', '25:00'],
    ['early_start_grace_minutes', 121], ['late_window_minutes', -1], ['late_penalty_minutes', 2.5]]) {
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
  r = await c.patch('/api/admin/settings', { late_penalty_minutes: 10, open_time: '08:30' });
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
  // Tue: 8:35:20 → 8:45 (late, minute-truncated + 10); 17:05 → 17:00; 8h15m − 30 = 7.75
  assert.deepEqual(tue.clock_in_rounded, { entry_id: tu.id, from: tu.clock_in, to: iso(2026, 12, 1, 8, 45), kind: 'late' });
  assert.deepEqual([tue.hours, tu.paid_clock_in, tu.paid_clock_out], [7.75, iso(2026, 12, 1, 8, 45), iso(2026, 12, 1, 17, 0)]);
  assert.equal(tu.clock_in, iso(2026, 12, 1, 8, 35, 20)); // stored punch untouched
  assert.equal(tu.hours, 8.49); // entry.hours = punched
  // Wed: 8:07 is in the grace band → paid as punched (no rounding back to 8:00); 7h53m − 30 = 7h23m
  assert.deepEqual([wed.clock_in_rounded, we.paid_clock_in, wed.hours], [null, we.clock_in, 7.38]);
  assert.equal(a.total, 23.63);
  // Switch off → punched clock-ins
  await c.patch('/api/admin/settings', { start_rule_enabled: false });
  const off = (await sheet()).employees[0];
  assert.deepEqual(off.weeks[0].days.slice(1, 4).map((d) => d.clock_in_rounded), [null, null, null]);
  assert.equal(off.entries.every((e) => e.paid_clock_in === e.clock_in), true);
  assert.deepEqual([off.weeks[0].days[1].hours, off.weeks[0].days[2].hours], [8.75, 7.91]); // Tue 8:35:20–17:00 − 30
  await c.patch('/api/admin/settings', { start_rule_enabled: true });
});

test('timesheet.xlsx day cells use the paid clock-in', async () => {
  const r = await c.get('/api/admin/export/timesheet.xlsx?start=2026-11-29&end=2026-12-05');
  const row = rowValues(readXlsx(r.data).cells, 5);
  assert.deepEqual([row[0], row[2], row[3], row[4]], ['Lee, Ann', 8.5, 7.75, 7.38]);
});

test('kiosk hours_today uses the start-of-day rule (open first entry counts 0)', async () => {
  srv.setTime(local(2026, 12, 7, 8, 38)); // Mon, late window
  assert.equal((await punch()).data.action, 'IN');
  srv.setTime(local(2026, 12, 7, 12, 0));
  const r = await punch();
  assert.deepEqual([r.data.action, r.data.hours_today], ['OUT', 3.2]); // paid from 8:48 → 3h12m
});
