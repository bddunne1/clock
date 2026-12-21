import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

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

test('timesheet: pay rules (default), weekly OT on paid hours, midnight split at period edge', async () => {
  const r = await c.get('/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-28');
  assert.equal(r.status, 200);
  assert.equal('rounding_minutes' in r.data, false);
  assert.deepEqual(r.data.rules, {
    close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30, lunch_after_hours: 6,
    lunch_after_hours_friday: 7, start_rule_enabled: true, early_start_time: '08:00', early_start_grace_minutes: 10, open_time: '08:30',
    late_window_minutes: 10,
  });
  assert.equal(r.data.ot_threshold, 40);
  const a = r.data.employees.find((e) => e.employee_id === ann.id);
  assert.equal(a.name, 'Ann Lee');
  assert.equal(a.employee_code, 'A1');
  // Week 1: Mon–Thu 8:00–17:00 = 9 h − 30 min lunch = 8.5; Fri out 17:00 is after the 14:30 close → paid as
  // punched since 2026-12-18 = 9 h, over the 7 h Friday lunch threshold (2026-12-21) → 8.5 → 42.5.
  // Week 2: Mon–Thu 7:53–16:07, in → 8:00 (start-of-day rule) = 8h07m − 30 = 7h37m (×4) + 2 h (Sat 22:00–24:00,
  // not rounded: ends next day; 22:00 is after the late window so its clock-in is unchanged).
  assert.deepEqual(a.weeks.map((w) => [w.week_start, w.regular, w.overtime, w.total]), [
    ['2026-11-15', 40, 2.5, 42.5],
    ['2026-11-22', 32.47, 0, 32.47],
  ]);
  assert.deepEqual([a.regular, a.overtime, a.total], [72.47, 2.5, 74.97]);
  const early = a.entries.find((e) => e.clock_in === iso(2026, 11, 23, 7, 53));
  assert.deepEqual(a.weeks[1].days[1], {
    date: '2026-11-23', hours: 7.62, punched_hours: 8.23, lunch_deducted_minutes: 30,
    clock_in_rounded: { entry_id: early.id, from: iso(2026, 11, 23, 7, 53), to: iso(2026, 11, 23, 8, 0), kind: 'early' },
    clock_out_rounded: null,
    holiday_hours: 0, holiday_name: null, pto_hours: 0, vacation_hours: 0,
  });
  assert.equal(early.paid_clock_in, iso(2026, 11, 23, 8, 0));
  assert.equal(early.clock_in, iso(2026, 11, 23, 7, 53)); // stored punch untouched
  const fri = a.weeks[0].days[5];
  const friEntry = a.entries.find((e) => e.clock_in === iso(2026, 11, 20, 8, 0));
  assert.deepEqual([fri.hours, fri.punched_hours, fri.lunch_deducted_minutes], [8.5, 9, 30]); // 9 h > 7 h Friday threshold (2026-12-21)
  assert.equal(fri.clock_out_rounded, null); // after Friday's close: as punched
  assert.equal(friEntry.paid_clock_out, friEntry.clock_out);
  assert.equal(friEntry.clock_out, iso(2026, 11, 20, 17, 0)); // stored punch untouched
  assert.equal(friEntry.hours, 9); // entry.hours = punched
  const mon = a.entries.find((e) => e.clock_in === iso(2026, 11, 16, 8, 0));
  assert.equal(mon.paid_clock_out, mon.clock_out); // exactly at closing: unchanged
  assert.equal(mon.paid_clock_in, mon.clock_in); // exactly 8:00: unchanged
  assert.equal(a.weeks[0].days[1].clock_in_rounded, null);
  assert.equal(a.weeks[0].days[1].clock_out_rounded, null);
  assert.equal(a.weeks[1].days[6].hours, 2);
  assert.equal(a.entries.length, 10);
  assert.equal(a.open_entries, 0);
  const b = r.data.employees.find((e) => e.employee_id === bob.id);
  assert.equal(b.flagged_entries, 1);
  assert.equal(b.total, 14.48); // auto-closed 23:59 → paid until 23:59 (2026-12-18), 14h59 − 30 min lunch
  assert.equal(b.weeks[0].days[2].clock_out_rounded, null);
  assert.equal(b.entries[0].paid_clock_out, b.entries[0].clock_out);
  assert.deepEqual(r.data.employees.map((e) => e.name), ['Ann Lee', 'Bob Ray']);
});

test('timesheet: rule settings apply at request time (grace 0 + lunch 0 → paid as punched)', async () => {
  await c.patch('/api/admin/settings', { close_grace_minutes: 0, lunch_minutes: 0 });
  const r = await c.get(`/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-28&employee_id=${ann.id}`);
  assert.equal(r.data.employees.length, 1);
  const a = r.data.employees[0];
  assert.deepEqual(a.weeks.map((w) => w.total), [45, 34.47]); // 5 × 9; 4 × 8h07m (7:53 → 8:00) + 2
  assert.deepEqual([r.data.rules.close_grace_minutes, r.data.rules.lunch_minutes], [0, 0]);
  // Friday close 17:05 + grace 10: Fri out 17:00 is in [16:55, 17:05) → 16:55
  await c.patch('/api/admin/settings', { close_time_friday: '17:05', close_grace_minutes: 10 });
  assert.equal((await c.get(`/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-21&employee_id=${ann.id}`)).data.employees[0].total, 44.92);
  await c.patch('/api/admin/settings', { close_grace_minutes: 10, lunch_minutes: 30, close_time_friday: '14:30' });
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

test('timesheet.xlsx: headers, filename, rows; bad dates → 400; removed CSV exports → 404', async () => {
  const r = await c.get('/api/admin/export/timesheet.xlsx?start=2026-11-15&end=2026-11-28');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(r.headers.get('content-disposition'), 'attachment; filename="timesheet-2026-11-15-to-2026-11-28.xlsx"');
  const x = readXlsx(r.data);
  assert.deepEqual(rowValues(x.cells, 4).slice(0, 3), ['Employee', 'Sun 11/15', 'Mon 11/16']);
  assert.deepEqual(rowValues(x.cells, 4).slice(15), ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']); // OT on here
  const ann5 = rowValues(x.cells, 5);
  assert.deepEqual([ann5[0], ann5[1], ann5[2], ann5[6], ...ann5.slice(15)], ['Lee, Ann', null, 8.5, 8.5, 72.47, 2.5, 0, 0, 0, 74.97]); // Fri 9 h − 30 min lunch (2026-12-21)
  assert.deepEqual(rowValues(x.cells, 7).slice(15), [86.95, 2.5, 0, 0, 0, 89.45]); // + Bob 14.48 (auto-closed to 23:59)
  for (const q of ['start=x&end=y', 'start=2026-11-28&end=2026-11-15', 'start=2026-11-15']) {
    const bad = await c.get(`/api/admin/export/timesheet.xlsx?${q}`);
    assert.deepEqual([bad.status, bad.data.error], [400, 'BAD_REQUEST'], q);
  }
  for (const u of ['payroll.csv', 'punches.csv']) {
    assert.equal((await c.get(`/api/admin/export/${u}?start=2026-11-15&end=2026-11-28`)).status, 404, u);
  }
});

test('reports require login', async () => {
  assert.equal((await srv.client().get('/api/admin/export/timesheet.xlsx?start=2026-11-15&end=2026-11-28')).status, 401);
  assert.equal((await srv.client().get('/api/admin/reports/timesheet?start=2026-11-15&end=2026-11-28')).status, 401);
});
