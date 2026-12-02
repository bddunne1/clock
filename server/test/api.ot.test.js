// Overtime on/off (API "Overtime on/off", added 2026-12-02): ot_enabled default false, strict boolean,
// timesheet + payroll.csv in both states, toggling recomputes a past period, audit.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { summarize } from '../src/lib/hours.js';
import { defaultSettings } from '../src/lib/settings.js';

let srv, c, ann, bob;
const add = (id, a, b) => c.post('/api/admin/entries', { employee_id: id, clock_in: a, clock_out: b, reason: 'seed' });
const sheet = async () => (await c.get('/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-28')).data;
const payroll = async () => (await c.get('/api/admin/export/payroll.csv?start=2026-11-15&end=2026-11-28')).data;

before(async () => {
  srv = await startServer({ at: local(2026, 11, 1, 10, 0) }); // employees exist before the holiday (eligibility)
  c = await setupAdmin(srv);
  await c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-11' }); // period Nov 15 – Nov 28
  ann = (await c.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', employee_code: 'A1' })).data.employee;
  bob = (await c.post('/api/admin/employees', { first_name: 'Bob', last_name: 'Ray', employee_code: 'B1' })).data.employee;
  srv.setTime(local(2026, 12, 2, 10, 0)); // past period; log in again (sessions expire after 12 h fake time)
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
  // Ann: week 1 = 5 × 9 h (45 h), week 2 = 4 × 8 h (32 h). Holiday Thu Nov 26 (8 h) for both.
  for (let d = 16; d <= 20; d++) await add(ann.id, iso(2026, 11, d, 8, 0), iso(2026, 11, d, 17, 0));
  for (let d = 23; d <= 25; d++) await add(ann.id, iso(2026, 11, d, 8, 0), iso(2026, 11, d, 16, 0));
  await add(ann.id, iso(2026, 11, 27, 8, 0), iso(2026, 11, 27, 16, 0));
  await add(bob.id, iso(2026, 11, 17, 9, 0), iso(2026, 11, 17, 15, 0)); // 6 h
  await c.post('/api/admin/holidays', { date: '2026-11-26', name: 'Thanksgiving', hours: 8 });
});
after(() => srv.stop());

test('default: ot_enabled false (defaults + GET settings)', async () => {
  assert.equal(defaultSettings().ot_enabled, false);
  const s = (await c.get('/api/admin/settings')).data.settings;
  assert.equal(s.ot_enabled, false);
  assert.equal(s.ot_weekly_threshold_hours, 40); // kept
});

test('validation: JSON booleans only → else 400 INVALID_SETTING field ot_enabled, nothing saved', async () => {
  for (const v of ['true', 'false', 1, 0, null, '', 'yes', [], {}]) {
    const r = await c.patch('/api/admin/settings', { ot_enabled: v });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'ot_enabled'], JSON.stringify(v));
  }
  // A bad ot_enabled in a mixed patch saves nothing.
  const r = await c.patch('/api/admin/settings', { rounding_minutes: 15, ot_enabled: 'on' });
  assert.equal(r.status, 400);
  const s = (await c.get('/api/admin/settings')).data.settings;
  assert.deepEqual([s.ot_enabled, s.rounding_minutes], [false, 0]);
});

test('timesheet with OT off: ot_threshold null, regular = total, overtime 0, paid_total = regular + holiday', async () => {
  const t = await sheet();
  assert.equal(t.ot_enabled, false);
  assert.equal(t.ot_threshold, null);
  const a = t.employees.find((e) => e.employee_id === ann.id);
  assert.deepEqual(a.weeks.map((w) => [w.week_start, w.regular, w.overtime, w.total, w.holiday]), [
    ['2026-11-15', 45, 0, 45, 0],
    ['2026-11-22', 32, 0, 32, 8],
  ]);
  assert.deepEqual([a.regular, a.overtime, a.total, a.holiday, a.paid_total], [77, 0, 77, 8, 85]);
  for (const e of t.employees) {
    assert.equal(e.overtime, 0);
    assert.equal(e.regular, e.total);
    assert.equal(e.paid_total, Math.round((e.regular + e.holiday) * 100) / 100);
  }
});

test('payroll.csv with OT off: no Overtime column; Total = Regular + Holiday', async () => {
  assert.equal(await payroll(),
    'Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Holiday Hours,Total Hours\r\n' +
    'A1,Lee,Ann,2026-11-15,2026-11-28,77.00,8.00,85.00\r\n' +
    'B1,Ray,Bob,2026-11-15,2026-11-28,6.00,8.00,14.00\r\n');
});

test('toggle on recomputes the past period (timesheet + payroll.csv); audited; toggle off again', async () => {
  let r = await c.patch('/api/admin/settings', { ot_enabled: true });
  assert.deepEqual([r.status, r.data.settings.ot_enabled], [200, true]);
  let t = await sheet();
  assert.deepEqual([t.ot_enabled, t.ot_threshold], [true, 40]);
  const a = t.employees.find((e) => e.employee_id === ann.id);
  assert.deepEqual(a.weeks.map((w) => [w.regular, w.overtime, w.total]), [[40, 5, 45], [32, 0, 32]]);
  assert.deepEqual([a.regular, a.overtime, a.total, a.holiday, a.paid_total], [72, 5, 77, 8, 85]);
  assert.equal(await payroll(),
    'Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Overtime Hours,Holiday Hours,Total Hours\r\n' +
    'A1,Lee,Ann,2026-11-15,2026-11-28,72.00,5.00,8.00,85.00\r\n' +
    'B1,Ray,Bob,2026-11-15,2026-11-28,6.00,0.00,8.00,14.00\r\n');

  // Threshold is used only when on; changing it while on applies at request time.
  await c.patch('/api/admin/settings', { ot_weekly_threshold_hours: 30 });
  t = await sheet();
  assert.deepEqual(t.employees.find((e) => e.employee_id === ann.id).weeks.map((w) => w.overtime), [15, 2]);

  r = await c.patch('/api/admin/settings', { ot_enabled: false });
  assert.equal(r.data.settings.ot_weekly_threshold_hours, 30); // value kept while off
  t = await sheet();
  assert.deepEqual([t.ot_enabled, t.ot_threshold], [false, null]);
  assert.equal(t.employees.find((e) => e.employee_id === ann.id).overtime, 0);

  const items = (await c.get('/api/admin/audit?entity=settings')).data.items;
  const toggles = items.filter((i) => 'ot_enabled' in (i.after || {}));
  assert.deepEqual(toggles.map((i) => [i.before.ot_enabled, i.after.ot_enabled]), [[true, false], [false, true]]);
});

test('lib: summarize threshold null = no overtime', () => {
  const entries = [1, 2, 3, 4, 5].map((d) => ({ clock_in: iso(2026, 11, 15 + d, 8, 0), clock_out: iso(2026, 11, 15 + d, 18, 0) }));
  const s = summarize({ entries, start: '2026-11-15', end: '2026-11-21', threshold: null });
  assert.deepEqual([s.weeks[0].regular, s.weeks[0].overtime, s.regular, s.overtime, s.total, s.paid_total], [50, 0, 50, 0, 50, 50]);
});
