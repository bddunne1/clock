import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

let srv, c, ann, bob;
const add = (employee_id, a, b) => c.post('/api/admin/entries', { employee_id, clock_in: a, clock_out: b, reason: 'seed' });

before(async () => {
  srv = await startServer({ at: local(2026, 12, 2, 10, 0) }); // Wed in period Nov 29 – Dec 12
  c = await setupAdmin(srv);
  await c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-11', ot_enabled: true }); // OT is off by default
  ann = (await c.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', employee_code: 'A1' })).data.employee;
  bob = (await c.post('/api/admin/employees', { first_name: 'Bob', last_name: 'Ray', employee_code: '=cmd' })).data.employee;
  // Period Nov 15 – Nov 28. Ann: week 1 = 5 × 9h (45h), week 2 = 4 × 8h + overnight Sat→Sun crossing into next period.
  for (let d = 16; d <= 20; d++) await add(ann.id, iso(2026, 11, d, 8, 0), iso(2026, 11, d, 17, 0));
  for (let d = 23; d <= 26; d++) await add(ann.id, iso(2026, 11, d, 7, 53), iso(2026, 11, d, 16, 7));
  await add(ann.id, iso(2026, 11, 28, 22, 0), iso(2026, 11, 29, 2, 0));
  // Bob: one flagged auto-closed shift
  await add(bob.id, iso(2026, 11, 17, 9, 0), iso(2026, 11, 17, 23, 59));
  srv.ctx.db.prepare("UPDATE time_entries SET flagged = 1, auto_closed = 1, out_source = 'auto' WHERE employee_id = ?").run(bob.id);
});
after(() => srv.stop());

test('periods: newest first, current flagged, 14 days, end inclusive', async () => {
  const r = await c.get('/api/admin/periods?count=3');
  assert.deepEqual(r.data.periods, [
    { start: '2026-11-29', end: '2026-12-12', label: 'Nov 29 – Dec 12, 2026', current: true },
    { start: '2026-11-15', end: '2026-11-28', label: 'Nov 15 – Nov 28, 2026', current: false },
    { start: '2026-11-01', end: '2026-11-14', label: 'Nov 1 – Nov 14, 2026', current: false },
  ]);
  assert.equal((await c.get('/api/admin/periods')).data.periods.length, 8);
});

test('timesheet: weekly OT, midnight split at period edge, raw', async () => {
  const r = await c.get('/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-28');
  assert.equal(r.status, 200);
  assert.equal(r.data.rounding_minutes, 0);
  assert.equal(r.data.ot_threshold, 40);
  const a = r.data.employees.find((e) => e.employee_id === ann.id);
  assert.equal(a.name, 'Ann Lee');
  assert.equal(a.employee_code, 'A1');
  assert.deepEqual(a.weeks.map((w) => [w.week_start, w.regular, w.overtime, w.total]), [
    ['2026-11-15', 40, 5, 45],
    ['2026-11-22', 34.93, 0, 34.93], // 4 × 8h14m + 2h (Sat 22:00–24:00)
  ]);
  assert.deepEqual([a.regular, a.overtime, a.total], [74.93, 5, 79.93]);
  assert.equal(a.weeks[1].days[6].hours, 2);
  assert.equal(a.entries.length, 10);
  assert.equal(a.open_entries, 0);
  const b = r.data.employees.find((e) => e.employee_id === bob.id);
  assert.equal(b.flagged_entries, 1);
  assert.equal(b.total, 14.98);
  assert.deepEqual(r.data.employees.map((e) => e.name), ['Ann Lee', 'Bob Ray']);
});

test('timesheet: rounding applied to every punch', async () => {
  await c.patch('/api/admin/settings', { rounding_minutes: 15 });
  const r = await c.get(`/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-28&employee_id=${ann.id}`);
  assert.equal(r.data.employees.length, 1);
  const a = r.data.employees[0];
  assert.equal(a.weeks[1].total, 34); // 4 × 8h (07:53→08:00, 16:07→16:00) + 2h
  assert.equal(a.entries.find((e) => e.clock_in === iso(2026, 11, 23, 7, 53)).hours, 8);
  await c.patch('/api/admin/settings', { rounding_minutes: 0 });
});

test('timesheet: next period gets the after-midnight part of the overnight shift', async () => {
  const r = await c.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${ann.id}`);
  const a = r.data.employees[0];
  assert.equal(a.total, 2);
  assert.equal(a.weeks[0].days[0].hours, 2);
  assert.equal(a.entries.length, 0); // entry belongs (by clock-in date) to previous period
});

test('timesheet: validation', async () => {
  assert.equal((await c.get('/api/admin/reports/timesheet?start=2026-11-15')).status, 400);
  assert.equal((await c.get('/api/admin/reports/timesheet?start=2026-11-28&end=2026-11-15')).status, 400);
});

test('payroll CSV', async () => {
  const r = await c.get('/api/admin/export/payroll.csv?start=2026-11-15&end=2026-11-28');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/csv/);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="payroll-2026-11-15-to-2026-11-28\.csv"/);
  assert.equal(
    r.data,
    'Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Overtime Hours,Holiday Hours,Total Hours\r\n' +
    'A1,Lee,Ann,2026-11-15,2026-11-28,74.93,5.00,0.00,79.93\r\n' +
    "'=cmd,Ray,Bob,2026-11-15,2026-11-28,14.98,0.00,0.00,14.98\r\n",
  );
  assert.equal((await c.get('/api/admin/export/payroll.csv?start=x&end=y')).status, 400);
});

test('punches CSV (local times, rounding, flags)', async () => {
  await c.patch('/api/admin/settings', { rounding_minutes: 15 });
  const r = await c.get(`/api/admin/export/punches.csv?start=2026-11-17&end=2026-11-17`);
  const lines = r.data.trim().split('\r\n');
  assert.equal(lines[0], 'Employee Code,Last Name,First Name,Date,Clock In,Clock Out,Hours,In Source,Out Source,Auto Closed,Flagged');
  assert.deepEqual(lines.slice(1), [
    'A1,Lee,Ann,2026-11-17,2026-11-17 08:00,2026-11-17 17:00,9.00,admin,admin,No,No',
    "'=cmd,Ray,Bob,2026-11-17,2026-11-17 09:00,2026-11-18 00:00,15.00,admin,auto,Yes,Yes",
  ]);
  const one = await c.get(`/api/admin/export/punches.csv?start=2026-11-15&end=2026-11-28&employee_id=${ann.id}`);
  assert.equal(one.data.trim().split('\r\n').length, 11);
  await c.patch('/api/admin/settings', { rounding_minutes: 0 });
});

test('reports require login', async () => {
  assert.equal((await srv.client().get('/api/admin/export/payroll.csv?start=2026-11-15&end=2026-11-28')).status, 401);
});
