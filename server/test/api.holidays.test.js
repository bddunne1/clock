// P3.6 holidays: CRUD + audit, deactivated_at, eligibility in timesheet/xlsx, kiosk status, migration 003.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/index.js';
import { startServer, setupAdmin, local, iso, RULES_OFF, dayCore } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

let srv, c, ann, cal, dee, eve;
// Move the fake clock and log in again (helper sessions expire after 12 h of fake time).
async function at(d) {
  srv.setTime(d);
  const r = await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
  assert.equal(r.status, 200);
}
const emp = async (first, last, code) => (await c.post('/api/admin/employees', { first_name: first, last_name: last, employee_code: code })).data.employee;
const add = (id, a, b) => c.post('/api/admin/entries', { employee_id: id, clock_in: a, clock_out: b, reason: 'seed' });
const sheet = async (q) => (await c.get(`/api/admin/reports/timesheet?${q}`)).data;

before(async () => {
  srv = await startServer({ at: local(2026, 11, 1, 9, 0) });
  c = await setupAdmin(srv);
  await c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-11', ot_enabled: true, ...RULES_OFF }); // OT off by default; periods … Nov 15–28, Nov 29–Dec 12
  ann = await emp('Ann', 'Ames', 'A1');
  dee = await emp('Dee', 'Dorn', 'D1');
  eve = await emp('Eve', 'Earl', 'E1');
  await at(local(2026, 11, 20, 9, 0));
  assert.equal((await c.patch(`/api/admin/employees/${dee.id}`, { active: false })).status, 200); // before the holiday
  await at(local(2026, 11, 27, 9, 0));
  cal = await emp('Cal', 'Cole', 'C1'); // created the day after the holiday
  await at(local(2026, 11, 30, 9, 0));
  eve = (await c.patch(`/api/admin/employees/${eve.id}`, { active: false })).data.employee; // after the holiday
  await at(local(2026, 12, 1, 9, 0));
});
after(() => srv.stop());

test('CRUD: defaults, sorted list, year filter, patch, delete, audit, 404', async () => {
  let r = await c.post('/api/admin/holidays', { date: '2026-11-26', name: '  Thanksgiving ', reason: 'calendar' });
  assert.equal(r.status, 201);
  const th = r.data.holiday;
  assert.deepEqual({ ...th, id: undefined }, { id: undefined, date: '2026-11-26', name: 'Thanksgiving', hours: 8 });
  const ny = (await c.post('/api/admin/holidays', { date: '2027-01-01', name: 'New Year', hours: 4 })).data.holiday;
  const jul = (await c.post('/api/admin/holidays', { date: '2026-07-03', name: 'Independence (obs.)', hours: '7.5' })).data.holiday;
  assert.equal(jul.hours, 7.5);
  assert.deepEqual((await c.get('/api/admin/holidays')).data.holidays.map((h) => h.date), ['2026-07-03', '2026-11-26', '2027-01-01']);
  assert.deepEqual((await c.get('/api/admin/holidays?year=2027')).data.holidays, [ny]);
  assert.equal((await c.get('/api/admin/holidays?year=27')).status, 400);

  r = await c.patch(`/api/admin/holidays/${ny.id}`, { hours: 8, name: 'New Year’s Day' });
  assert.deepEqual(r.data.holiday, { id: ny.id, date: '2027-01-01', name: 'New Year’s Day', hours: 8 });
  assert.equal((await c.del(`/api/admin/holidays/${jul.id}`)).status, 204);
  assert.equal((await c.del(`/api/admin/holidays/${jul.id}`)).status, 404);
  assert.equal((await c.patch('/api/admin/holidays/9999', { name: 'x' })).status, 404);
  await c.del(`/api/admin/holidays/${ny.id}`);

  const items = (await c.get('/api/admin/audit?entity=holiday')).data.items;
  assert.deepEqual(items.map((i) => i.action).sort(), ['holiday.create', 'holiday.create', 'holiday.create', 'holiday.delete', 'holiday.delete', 'holiday.update']);
  const created = items.find((i) => i.action === 'holiday.create' && i.entity_id === th.id);
  assert.equal(created.reason, 'calendar');
  assert.equal(created.admin_username, 'boss');
  assert.equal((await srv.client().get('/api/admin/holidays')).status, 401);
});

test('validation: INVALID_HOLIDAY with field; 409 DUPLICATE_HOLIDAY on POST and PATCH', async () => {
  const bad = [
    [{ name: 'x' }, 'date'], [{ date: '2026-02-30', name: 'x' }, 'date'], [{ date: '12/25/2026', name: 'x' }, 'date'],
    [{ date: '1999-12-31', name: 'x' }, 'date'], [{ date: '2026-12-24' }, 'name'], [{ date: '2026-12-24', name: '   ' }, 'name'],
    [{ date: '2026-12-24', name: 'x'.repeat(61) }, 'name'], [{ date: '2026-12-24', name: 'x', hours: 0 }, 'hours'],
    [{ date: '2026-12-24', name: 'x', hours: 24.25 }, 'hours'], [{ date: '2026-12-24', name: 'x', hours: 7.3 }, 'hours'],
    [{ date: '2026-12-24', name: 'x', hours: '8h' }, 'hours'], [{ date: '2026-12-24', name: 'x', hours: null }, 'hours'],
  ];
  for (const [body, field] of bad) {
    const r = await c.post('/api/admin/holidays', body);
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_HOLIDAY', field], JSON.stringify(body));
  }
  assert.equal((await c.post('/api/admin/holidays', { date: '2026-12-24', name: 'x'.repeat(60), hours: 0.25 })).status, 201);
  const dup = await c.post('/api/admin/holidays', { date: '2026-11-26', name: 'Again' });
  assert.deepEqual([dup.status, dup.data.error], [409, 'DUPLICATE_HOLIDAY']);
  const xmas = (await c.post('/api/admin/holidays', { date: '2026-12-25', name: 'Christmas', hours: 24 })).data.holiday;
  const mv = await c.patch(`/api/admin/holidays/${xmas.id}`, { date: '2026-12-24' });
  assert.deepEqual([mv.status, mv.data.error], [409, 'DUPLICATE_HOLIDAY']);
  assert.equal((await c.patch(`/api/admin/holidays/${xmas.id}`, { date: '2026-12-25', hours: 8 })).status, 200); // own date OK
  assert.equal((await c.patch(`/api/admin/holidays/${xmas.id}`, { name: '' })).data.field, 'name');
  const list = (await c.get('/api/admin/holidays?year=2026')).data.holidays;
  for (const h of list.filter((x) => x.date >= '2026-12-24')) await c.del(`/api/admin/holidays/${h.id}`);
});

test('employees: deactivated_at set on deactivate, cleared on reactivate', async () => {
  assert.equal(ann.deactivated_at, null);
  assert.equal(eve.deactivated_at, local(2026, 11, 30, 9, 0).toISOString());
  const d = (await c.get(`/api/admin/employees/${dee.id}`)).data.employee;
  assert.equal(d.deactivated_at, local(2026, 11, 20, 9, 0).toISOString());
  const z = (await c.post('/api/admin/employees', { first_name: 'Zed', last_name: 'Zane', active: false })).data.employee;
  assert.equal(z.deactivated_at, srv.now().toISOString());
  const back = (await c.patch(`/api/admin/employees/${z.id}`, { active: true })).data.employee;
  assert.equal(back.deactivated_at, null);
  // Re-sending active:false on an inactive employee keeps the original timestamp
  const again = (await c.patch(`/api/admin/employees/${dee.id}`, { active: false })).data.employee;
  assert.equal(again.deactivated_at, d.deactivated_at);
  await c.patch(`/api/admin/employees/${z.id}`, { active: false });
});

test('timesheet: eligibility, 40 h holiday week → 0 OT + 8 holiday, per-day/week fields', async () => {
  for (const d of [23, 24, 25, 27]) await add(ann.id, iso(2026, 11, d, 7, 0), iso(2026, 11, d, 17, 0)); // 40 h
  const t = await sheet('start=2026-11-15&end=2026-11-28');
  assert.deepEqual(t.holidays, [{ date: '2026-11-26', name: 'Thanksgiving', hours: 8 }]);
  const byCode = Object.fromEntries(t.employees.map((e) => [e.employee_code, e]));
  // Dee (deactivated before) is not listed; Eve (deactivated after) is listed because she is owed holiday pay.
  assert.deepEqual(Object.keys(byCode).sort(), ['A1', 'C1', 'E1']);
  const a = byCode.A1;
  assert.deepEqual([a.regular, a.overtime, a.total, a.holiday, a.paid_total], [40, 0, 40, 8, 48]);
  assert.deepEqual(a.weeks.map((w) => [w.week_start, w.holiday, w.overtime]), [['2026-11-15', 0, 0], ['2026-11-22', 8, 0]]);
  assert.deepEqual(dayCore(a.weeks[1].days[4]), { date: '2026-11-26', hours: 0, holiday_hours: 8, holiday_name: 'Thanksgiving' });
  assert.equal(a.weeks[1].days[4].pto_hours, 0);
  assert.deepEqual([byCode.C1.holiday, byCode.C1.paid_total], [0, 0]); // created after the holiday
  assert.equal(byCode.C1.weeks[1].days[4].holiday_name, null);
  assert.deepEqual([byCode.E1.holiday, byCode.E1.paid_total, byCode.E1.total], [8, 8, 0]);
  const d = (await sheet(`start=2026-11-15&end=2026-11-28&employee_id=${dee.id}`)).employees[0];
  assert.deepEqual([d.holiday, d.paid_total], [0, 0]);
  // Range without the holiday: no holidays, inactive Eve not listed
  const n = await sheet('start=2026-11-29&end=2026-12-12');
  assert.deepEqual(n.holidays, []);
  assert.ok(!n.employees.some((e) => e.employee_code === 'E1'));
});

test('timesheet: 36 h worked + 8 h holiday → 0 OT; holiday on period boundary; DST-day holiday', async () => {
  for (const d of [23, 24, 25]) await add(cal.id, iso(2026, 11, d, 8, 0), iso(2026, 11, d, 18, 0)); // pre-dates creation; fine for hours
  await add(cal.id, iso(2026, 11, 27, 9, 0), iso(2026, 11, 27, 15, 0));
  const fri = (await c.post('/api/admin/holidays', { date: '2026-11-28', name: 'Boundary', hours: 8 })).data.holiday;
  let a = (await sheet(`start=2026-11-15&end=2026-11-28&employee_id=${ann.id}`)).employees[0];
  assert.deepEqual([a.overtime, a.holiday, a.paid_total], [0, 16, 56]);
  const c1 = (await sheet(`start=2026-11-15&end=2026-11-28&employee_id=${cal.id}`)).employees[0];
  assert.deepEqual([c1.regular, c1.overtime, c1.holiday, c1.paid_total], [36, 0, 8, 44]); // Boundary only (created Nov 27)
  // Last day of one period belongs to that period only
  a = (await sheet(`start=2026-11-29&end=2026-12-12&employee_id=${ann.id}`)).employees[0];
  assert.equal(a.holiday, 0);
  a = (await sheet(`start=2026-11-28&end=2026-12-12&employee_id=${ann.id}`)).employees[0];
  assert.equal(a.holiday, 8);
  await c.del(`/api/admin/holidays/${fri.id}`);

  // DST: 2026-11-01 (fall back) holiday pays 8 h; Ann was created that morning (same local date).
  await c.post('/api/admin/holidays', { date: '2026-11-01', name: 'DST Sunday', hours: 8 });
  await add(ann.id, iso(2026, 11, 1, 0, 0), iso(2026, 11, 1, 8, 0)); // 9 real hours
  a = (await sheet(`start=2026-11-01&end=2026-11-07&employee_id=${ann.id}`)).employees[0];
  assert.deepEqual(dayCore(a.weeks[0].days[0]), { date: '2026-11-01', hours: 9, holiday_hours: 8, holiday_name: 'DST Sunday' });
  assert.equal(a.weeks[0].days[0].pto_hours, 0);
  assert.deepEqual([a.total, a.holiday, a.paid_total], [9, 8, 17]);
});

test('timesheet.xlsx: holiday header line + Holiday, PTO columns; Total = regular + OT + holiday + PTO', async () => {
  const r = await c.get('/api/admin/export/timesheet.xlsx?start=2026-11-15&end=2026-11-28');
  assert.equal(r.status, 200);
  const x = readXlsx(r.data);
  const head = rowValues(x.cells, 4);
  assert.equal(head[12], 'Thu 11/26\nThanksgiving'); // B = Nov 15 … M = Nov 26
  assert.deepEqual(head.slice(15), ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']);
  const rows = [5, 6, 7].map((n) => rowValues(x.cells, n));
  assert.deepEqual(rows.map((v) => [v[0], ...v.slice(15)]), [
    ['Ames, Ann', 40, 0, 8, 0, 0, 48],
    ['Cole, Cal', 36, 0, 0, 0, 0, 36],
    ['Earl, Eve', 0, 0, 8, 0, 0, 8],
  ]);
  assert.deepEqual(rowValues(x.cells, 8).slice(15), [76, 0, 16, 0, 0, 92]);
});

test('kiosk status: holiday { name } on that local date, else null', async () => {
  const k = srv.client();
  assert.equal((await k.get('/api/kiosk/status')).data.holiday, null);
  srv.setTime(local(2026, 11, 26, 23, 30)); // 05:30 UTC on Nov 27, still Nov 26 locally
  assert.deepEqual((await k.get('/api/kiosk/status')).data.holiday, { name: 'Thanksgiving' });
  srv.setTime(local(2026, 11, 27, 0, 0));
  assert.equal((await k.get('/api/kiosk/status')).data.holiday, null);
});

test('migration 003: holidays table + deactivated_at backfill (audit ts, else updated_at)', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = new URL('../src/db/migrations/', import.meta.url);
  db.exec(readFileSync(new URL('001_init.sql', dir), 'utf8'));
  db.exec(readFileSync(new URL('002_audit_admin_fk.sql', dir), 'utf8'));
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL); INSERT INTO schema_migrations VALUES (1, 'x'), (2, 'x')");
  db.exec(`INSERT INTO employees (id, first_name, last_name, active, created_at, updated_at) VALUES
      (1, 'A', 'A', 1, 't0', 'u1'), (2, 'B', 'B', 0, 't0', '2026-06-09T00:00:00.000Z'), (3, 'C', 'C', 0, 't0', '2026-06-09T00:00:00.000Z');
    INSERT INTO audit_log (ts, action, entity, entity_id) VALUES
      ('2026-03-01T00:00:00.000Z', 'employee.deactivate', 'employee', 2),
      ('2026-05-01T00:00:00.000Z', 'employee.deactivate', 'employee', 2),
      ('2026-07-01T00:00:00.000Z', 'employee.update', 'employee', 2),
      ('2026-08-01T00:00:00.000Z', 'employee.deactivate', 'employee', 1)`);
  migrate(db);
  const rows = db.prepare('SELECT id, deactivated_at FROM employees ORDER BY id').all().map((r) => [r.id, r.deactivated_at]);
  assert.deepEqual(rows, [[1, null], [2, '2026-05-01T00:00:00.000Z'], [3, '2026-06-09T00:00:00.000Z']]);
  db.exec("INSERT INTO holidays (date, name, created_at, updated_at) VALUES ('2026-12-25', 'X', 't', 't')");
  assert.equal(db.prepare('SELECT hours FROM holidays').get().hours, 8);
  assert.throws(() => db.exec("INSERT INTO holidays (date, name, created_at, updated_at) VALUES ('2026-12-25', 'Y', 't', 't')"), /UNIQUE/);
  migrate(db); // no-op
  db.close();
});
