// Friday lunch rule over HTTP (API "Pay rules", user 2026-12-21): setting lunch_after_hours_friday (default 7,
// whole 0–24, audited, inserted at startup), timesheet rules + day fields, kiosk hours_today, timesheet.xlsx.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';
import { initSettings } from '../src/services/store.js';

let srv, c, kim, ann;
const add = (id, a, b) => c.post('/api/admin/entries', { employee_id: id, clock_in: a, clock_out: b, reason: 'seed' });
const punch = () => srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'KIM' });
const login = async () => assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
// Week Sun Dec 13 – Sat Dec 19 2026 (Fri = Dec 18)
const sheet = async (id = ann.id) =>
  (await c.get(`/api/admin/reports/timesheet?start=2026-12-13&end=2026-12-19&employee_id=${id}`)).data;
const days = async () => (await sheet()).employees[0].weeks[0].days;

before(async () => {
  srv = await startServer({ at: local(2026, 12, 4, 7, 0) }); // Fri Dec 4
  c = await setupAdmin(srv);
  kim = (await c.post('/api/admin/employees', { first_name: 'Kim', last_name: 'Ng', employee_code: 'K1', badge_id: 'KIM' })).data.employee;
  ann = (await c.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', employee_code: 'A1' })).data.employee;
});
after(() => srv.stop());

test('kiosk hours_today: Friday 8:30–2:30 → 6; Friday 8:30–5:00 with no break → 8 (30 min lunch)', async () => {
  srv.setTime(local(2026, 12, 4, 8, 30));
  assert.equal((await punch()).data.action, 'IN');
  srv.setTime(local(2026, 12, 4, 14, 30));
  assert.deepEqual([(await punch()).data.hours_today], [6]);
  srv.setTime(local(2026, 12, 11, 8, 30));
  assert.equal((await punch()).data.action, 'IN');
  srv.setTime(local(2026, 12, 11, 17, 0));
  const r = await punch();
  assert.deepEqual([r.data.action, r.data.hours_today], ['OUT', 8]);
});

test('setup: Ann week of Dec 13 (Mon long day, Fri long day, Thu normal Friday-length day)', async () => {
  srv.setTime(local(2026, 12, 21, 9, 0));
  await login();
  for (const [a, b] of [
    [iso(2026, 12, 14, 8, 0), iso(2026, 12, 14, 14, 40)], // Mon 6h40 > 6 → 30 off
    [iso(2026, 12, 18, 8, 30), iso(2026, 12, 18, 12, 0)], // Fri 8:30–12:00 + 12:20–17:00 → 10 off
    [iso(2026, 12, 18, 12, 20), iso(2026, 12, 18, 17, 0)],
  ]) assert.equal((await add(ann.id, a, b)).status, 201);
});

test('settings: default 7; missing row (existing install) → default, and startup inserts it', async () => {
  assert.equal((await c.get('/api/admin/settings')).data.settings.lunch_after_hours_friday, 7);
  const db = srv.ctx.db;
  db.prepare("DELETE FROM settings WHERE key = 'lunch_after_hours_friday'").run(); // install from before 2026-12-21
  assert.equal((await c.get('/api/admin/settings')).data.settings.lunch_after_hours_friday, 7);
  const t = await sheet();
  assert.equal(t.rules.lunch_after_hours_friday, 7);
  assert.equal(t.employees[0].weeks[0].days[5].lunch_deducted_minutes, 10); // rule applies without the row
  initSettings(db, srv.now()); // what app start runs
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'lunch_after_hours_friday'").get().value, '7');
});

test('timesheet: rules include lunch_after_hours_friday; Friday deduction in day fields; weekday unchanged', async () => {
  const t = await sheet();
  assert.equal(Object.keys(t.rules).length, 11);
  assert.equal(t.rules.lunch_after_hours, 6);
  const d = t.employees[0].weeks[0].days;
  assert.deepEqual([d[1].hours, d[1].lunch_deducted_minutes], [6.17, 30]); // Mon
  assert.deepEqual([d[5].date, d[5].hours, d[5].punched_hours, d[5].lunch_deducted_minutes], ['2026-12-18', 8, 8.17, 10]);
  assert.equal(t.employees[0].total, 14.17);
});

test('timesheet.xlsx: the Friday cell and totals use the deducted hours', async () => {
  const x = readXlsx((await c.get('/api/admin/export/timesheet.xlsx?start=2026-12-13&end=2026-12-19')).data);
  const row = [5, 6, 7].map((n) => rowValues(x.cells, n)).find((r) => r[0] === 'Lee, Ann');
  assert.deepEqual([row[2], row[6]], [6.17, 8]); // Mon 12/14, Fri 12/18
  assert.equal(row.at(-1), 14.17);
});

test('threshold setting changes apply at request time: 9 → Friday untouched, 24 → never, 6 → like other days', async () => {
  let r = await c.patch('/api/admin/settings', { lunch_after_hours_friday: 9 });
  assert.deepEqual([r.status, r.data.settings.lunch_after_hours_friday], [200, 9]);
  let d = await days();
  assert.deepEqual([d[5].hours, d[5].lunch_deducted_minutes, d[1].lunch_deducted_minutes], [8.17, 0, 30]);
  await c.patch('/api/admin/settings', { lunch_after_hours_friday: '24' });
  assert.equal((await sheet()).rules.lunch_after_hours_friday, 24);
  d = await days();
  assert.deepEqual([d[5].lunch_deducted_minutes, d[1].lunch_deducted_minutes], [0, 30]);
  await c.patch('/api/admin/settings', { lunch_after_hours_friday: 6 });
  assert.deepEqual([(await days())[5].lunch_deducted_minutes], [10]);
  // lunch_after_hours no longer reaches Fridays, and the Friday threshold no longer reaches Monday
  await c.patch('/api/admin/settings', { lunch_after_hours: 24, lunch_after_hours_friday: 7 });
  d = await days();
  assert.deepEqual([d[5].lunch_deducted_minutes, d[1].lunch_deducted_minutes], [10, 0]);
  await c.patch('/api/admin/settings', { lunch_after_hours: 6 });
});

test('settings: lunch_after_hours_friday validated (400 INVALID_SETTING, field, nothing saved) + audited', async () => {
  const before = (await c.get('/api/admin/settings')).data.settings;
  for (const v of [-1, 25, 6.5, '7h', '', null, true, [7], '1e1']) {
    const r = await c.patch('/api/admin/settings', { lunch_after_hours_friday: v });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'lunch_after_hours_friday'], JSON.stringify(v));
  }
  const r = await c.patch('/api/admin/settings', { lunch_minutes: 45, lunch_after_hours_friday: 25 }); // one bad key → none saved
  assert.equal(r.status, 400);
  assert.deepEqual((await c.get('/api/admin/settings')).data.settings, before);
  assert.equal((await c.patch('/api/admin/settings', { lunch_after_hours_friday: ' 8 ' })).status, 200);
  const it = (await c.get('/api/admin/audit?entity=settings')).data.items[0];
  assert.deepEqual([it.before, it.after], [{ lunch_after_hours_friday: 7 }, { lunch_after_hours_friday: 8 }]);
  assert.equal((await c.patch('/api/admin/settings', { lunch_after_hours_friday: 0 })).data.settings.lunch_after_hours_friday, 0);
  await c.patch('/api/admin/settings', { lunch_after_hours_friday: 7 });
});

test('kiosk: Kim earlier Friday rows show the same paid hours in the timesheet', async () => {
  const t = (await c.get(`/api/admin/reports/timesheet?start=2026-12-04&end=2026-12-11&employee_id=${kim.id}`)).data;
  const byDate = Object.fromEntries(t.employees[0].weeks.flatMap((w) => w.days).map((d) => [d.date, [d.hours, d.lunch_deducted_minutes]]));
  assert.deepEqual([byDate['2026-12-04'], byDate['2026-12-11']], [[6, 0], [8, 30]]);
});
