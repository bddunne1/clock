// Vacation bank (API "Vacation bank", SCHEMA 005_vacation): employee fields, balances by vacation year,
// validation, warnings + confirm, PATCH/DELETE, audit, timesheet + timesheet.xlsx Vacation column.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso, RULES_OFF } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

let srv, c;
const E = {};
async function at(d) {
  srv.setTime(d);
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
}
const emp = async (first, last, code, extra = {}) => {
  const r = await c.post('/api/admin/employees', { first_name: first, last_name: last, employee_code: code, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.employee;
};
const getEmp = async (id) => (await c.get(`/api/admin/employees/${id}`)).data.employee;
const vac = (id, body) => c.post(`/api/admin/employees/${id}/vacation`, body);
const patch = (id, body) => c.patch(`/api/admin/vacation/${id}`, body);
const list = async (id) => (await c.get(`/api/admin/employees/${id}/vacation`)).data;
const codes = (r) => r.data.warnings.map((w) => w.code);
const saved = (r, warn = []) => {
  assert.equal(r.status < 300, true, JSON.stringify(r.data));
  assert.deepEqual(codes(r), warn);
  return r.data;
};
const refused = (r, warn) => {
  assert.deepEqual([r.status, r.data.error, codes(r)], [409, 'VACATION_WARNINGS', warn]);
};
const work = (id, y, mo, d) => c.post('/api/admin/entries', { employee_id: id, clock_in: iso(y, mo, d, 8), clock_out: iso(y, mo, d, 12), reason: 'seed' });
const auditOf = async (entity) => (await c.get(`/api/admin/audit?entity=${entity}&limit=500`)).data.items;

before(async () => {
  srv = await startServer({ at: local(2026, 11, 2, 9, 0) });
  c = await setupAdmin(srv);
  await c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-11' }); // period Nov 29 – Dec 12
  await c.post('/api/admin/holidays', { date: '2026-12-11', name: 'Founders' });
  E.val = await emp('Val', 'Vance', 'V1', { hire_date: '2020-03-15', vacation_days_per_year: 10 });
  E.wen = await emp('Wen', 'Wolf', 'W1', { hire_date: '2025-01-10', vacation_days_per_year: '1' });
  E.nob = await emp('Nob', 'Nohire', 'N1');
  E.bea = await emp('Bea', 'Before', 'B1', { hire_date: '2026-12-20', vacation_days_per_year: 5 });
  E.tim = await emp('Tim', 'Toms', 'T1', { hire_date: '2015-06-01', vacation_days_per_year: 15 });
  E.ina = await emp('Ina', 'Idle', 'I1', { hire_date: '2010-01-01', vacation_days_per_year: 20 });
  await at(local(2026, 12, 14, 9, 0));
});
after(() => srv.stop());

test('employee fields: defaults, POST/PATCH validation (BAD_REQUEST + field), list/detail, audit', async () => {
  assert.deepEqual([E.nob.hire_date, E.nob.vacation_days_per_year, E.nob.vacation_balance], [null, 0, null]);
  assert.deepEqual([E.wen.hire_date, E.wen.vacation_days_per_year], ['2025-01-10', 1]);
  const bad = [
    ...['1949-12-31', '2101-01-01', '2026-02-30', '12/01/2026', 20261201, true, '2026-1-1'].map((v) => [{ hire_date: v }, 'hire_date']),
    ...[-0.5, 60.5, 0.3, 'abc', '-1', null, true, '', [], 61].map((v) => [{ vacation_days_per_year: v }, 'vacation_days_per_year']),
  ];
  for (const [body, field] of bad) {
    let r = await c.post('/api/admin/employees', { first_name: 'X', last_name: 'Y', ...body });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'BAD_REQUEST', field], JSON.stringify(body));
    r = await c.patch(`/api/admin/employees/${E.nob.id}`, body);
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'BAD_REQUEST', field], JSON.stringify(body));
  }
  // Edges accepted; '' and null clear the hire date; numeric strings accepted for the allowance
  const x = await emp('Xen', 'Edge', 'X1', { hire_date: '1950-01-01', vacation_days_per_year: 60 });
  assert.deepEqual([x.hire_date, x.vacation_days_per_year, x.vacation_balance], ['1950-01-01', 60, 60]);
  let r = await c.patch(`/api/admin/employees/${x.id}`, { hire_date: '2100-12-31', vacation_days_per_year: '12.5' });
  assert.deepEqual([r.status, r.data.employee.hire_date, r.data.employee.vacation_days_per_year, r.data.employee.vacation_balance], [200, '2100-12-31', 12.5, null]);
  r = await c.patch(`/api/admin/employees/${x.id}`, { hire_date: '', vacation_days_per_year: 0 });
  assert.deepEqual([r.data.employee.hire_date, r.data.employee.vacation_days_per_year], [null, 0]);
  r = await c.patch(`/api/admin/employees/${x.id}`, { hire_date: '2001-05-05' });
  r = await c.patch(`/api/admin/employees/${x.id}`, { hire_date: null, active: false });
  assert.deepEqual([r.data.employee.hire_date, r.data.employee.vacation_balance], [null, null]);

  // Balance on list (all/active/inactive) and detail
  const bal = async (q) => Object.fromEntries((await c.get(`/api/admin/employees?active=${q}`)).data.employees.map((e) => [e.employee_code, e.vacation_balance]));
  assert.deepEqual(await bal('1'), { V1: 10, W1: 1, N1: null, B1: null, T1: 15, I1: 20 }); // B1 hired in the future
  assert.deepEqual(await bal('0'), { X1: null });
  assert.equal((await getEmp(E.val.id)).vacation_balance, 10);

  // Audit: hire_date / allowance recorded; derived vacation_balance never is
  const items = (await auditOf('employee')).filter((i) => i.entity_id === x.id);
  const upd = items.find((i) => i.after?.vacation_days_per_year === 12.5);
  assert.deepEqual([upd.action, upd.before.hire_date, upd.after.hire_date, upd.before.vacation_days_per_year], ['employee.update', '1950-01-01', '2100-12-31', 60]);
  assert.ok(items.every((i) => !('vacation_balance' in (i.after || {})) && !('vacation_balance' in (i.before || {}))));
  const created = items.find((i) => i.action === 'employee.create');
  assert.deepEqual([created.after.hire_date, created.after.vacation_days_per_year], ['1950-01-01', 60]);
});

test('validation: INVALID_VACATION + field for every field; 1 use day per date; 404/401', async () => {
  const id = E.val.id;
  const D = '2026-12-07';
  const bad = [
    [{ date: D, days: 1 }, 'kind'], [{ kind: 'USE', date: D, days: 1 }, 'kind'], [{ kind: 'add', date: D, days: 1 }, 'kind'],
    [{ kind: 'use', days: 1 }, 'date'], [{ kind: 'use', date: '2026-02-30', days: 1 }, 'date'],
    [{ kind: 'use', date: '12/07/2026', days: 1 }, 'date'], [{ kind: 'use', date: '1999-12-31', days: 1 }, 'date'],
    [{ kind: 'use', date: '2101-01-01', days: 1 }, 'date'],
    ...[undefined, 0, 0.25, 1.5, 2, -1, -0.5, '1d', null, true, ''].map((d) => [{ kind: 'use', date: D, days: d }, 'days']),
    ...[0, '0', 0.25, 60.5, -60.5, '--1', null].map((d) => [{ kind: 'adjust', date: D, days: d }, 'days']),
    [{ kind: 'adjust', date: D, days: 1, note: 'x'.repeat(201) }, 'note'], [{ kind: 'adjust', date: D, days: 1, note: 5 }, 'note'],
  ];
  for (const [body, field] of bad) {
    const r = await vac(id, { ...body, confirm: true });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_VACATION', field], JSON.stringify(body));
  }
  assert.deepEqual((await list(id)).entries, []);
  assert.equal((await vac(id, [1])).status, 400);


  // Edges: adjust ±60, numeric strings, 2000/2100 dates, note trimmed / blank → null
  let r = saved(await vac(id, { kind: 'adjust', date: '2000-01-01', days: 60, note: '   ', confirm: true }), ['BEFORE_HIRE']);
  assert.deepEqual([r.vacation_entry.note, r.vacation_entry.days, r.vacation_entry.hours, r.year], [null, 60, 0, null]);
  r = saved(await vac(id, { kind: 'adjust', date: '2100-12-31', days: '-60', confirm: true }), ['OVER_ALLOWANCE']);
  assert.deepEqual([r.vacation_entry.days, r.year.start, r.year.end, r.year.balance_days], [-60, '2100-03-15', '2101-03-14', -50]);

  // Combined use on one date ≤ 1 day (400 field days, checked before warnings); adjust rows don't count
  r = saved(await vac(id, { kind: 'use', date: D, days: '0.5', note: ` ${'n'.repeat(200)} ` }));
  assert.deepEqual([r.vacation_entry.days, r.vacation_entry.hours, r.vacation_entry.note.length, r.year.balance_days], [0.5, 4, 200, 9.5]);
  saved(await vac(id, { kind: 'use', date: D, days: 0.5, confirm: true }), ['SAME_DAY']); // = 1 day
  for (const days of [0.5, 1]) {
    r = await vac(id, { kind: 'use', date: D, days });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_VACATION', 'days']);
  }
  saved(await vac(id, { kind: 'adjust', date: D, days: 1 }));
  saved(await vac(id, { kind: 'use', date: '2026-12-08', days: 1 }));
  r = await vac(id, { kind: 'use', date: '2026-12-08', days: 0.5, confirm: true });
  assert.deepEqual([r.status, r.data.field], [400, 'days']);
  assert.equal((await list(id)).entries.length, 6);

  for (const u of ['/api/admin/employees/9999/vacation', '/api/admin/employees/abc/vacation']) {
    assert.equal((await c.get(u)).status, 404);
    assert.equal((await c.post(u, { kind: 'adjust', date: D, days: 1 })).data.error, 'NOT_FOUND');
  }
  assert.equal((await patch(9999, { note: 'x' })).status, 404);
  assert.equal((await srv.client().get(`/api/admin/employees/${id}/vacation`)).status, 401);
  assert.equal((await srv.client().post(`/api/admin/employees/${id}/vacation`, { kind: 'adjust', date: D, days: 1 })).status, 401);
  assert.equal((await srv.client().patch('/api/admin/vacation/1', { note: 'x' })).status, 401);
  assert.equal((await srv.client().del('/api/admin/vacation/1')).status, 401);
});

test('GET: year (contains today), next_year only with a row in it, entries date desc then id desc; entry shape', async () => {
  await at(local(2026, 12, 14, 9, 0));
  const id = E.tim.id; // hire 2015-06-01, 15/yr → year 2026-06-01 … 2027-05-31
  const Y0 = { start: '2026-06-01', end: '2027-05-31', allowance_days: 15, used_days: 0, adjust_days: 0, balance_days: 15 };
  assert.deepEqual(await list(id), { year: Y0, next_year: null, entries: [] });

  let r = saved(await vac(id, { kind: 'use', date: '2026-12-02', days: 1 }));
  const now = srv.now().toISOString();
  assert.deepEqual({ ...r.vacation_entry, id: 0 }, {
    id: 0, employee_id: id, kind: 'use', date: '2026-12-02', days: 1, hours: 8, note: null,
    created_by_username: 'boss', created_at: now, updated_at: now,
  });
  assert.deepEqual(r.year, { ...Y0, used_days: 1, balance_days: 14 });
  const first = r.vacation_entry.id;
  r = saved(await vac(id, { kind: 'use', date: '2027-06-01', days: 0.5 })); // next year (refilled allowance)
  assert.deepEqual(r.year, { start: '2027-06-01', end: '2028-05-31', allowance_days: 15, used_days: 0.5, adjust_days: 0, balance_days: 14.5 });
  r = saved(await vac(id, { kind: 'adjust', date: '2026-05-31', days: 2 })); // previous year
  assert.deepEqual([r.year.start, r.year.end, r.year.adjust_days, r.year.balance_days], ['2025-06-01', '2026-05-31', 2, 17]);
  const a = saved(await vac(id, { kind: 'use', date: '2026-12-03', days: 0.5 })).vacation_entry.id;
  const b = saved(await vac(id, { kind: 'adjust', date: '2026-12-03', days: -1, note: 'correction' })).vacation_entry.id;

  const l = await list(id);
  assert.deepEqual(l.year, { ...Y0, used_days: 1.5, adjust_days: -1, balance_days: 12.5 });
  assert.deepEqual(l.next_year, { start: '2027-06-01', end: '2028-05-31', allowance_days: 15, used_days: 0.5, adjust_days: 0, balance_days: 14.5 });
  assert.deepEqual(l.entries.map((e) => [e.date, e.kind, e.hours]), [
    ['2027-06-01', 'use', 4], ['2026-12-03', 'adjust', 0], ['2026-12-03', 'use', 4], ['2026-12-02', 'use', 8], ['2026-05-31', 'adjust', 0],
  ]);
  assert.deepEqual(l.entries.slice(1, 4).map((e) => e.id), [b, a, first]);
  assert.equal((await getEmp(id)).vacation_balance, 12.5);
  // No hire date / hired in the future: no year
  assert.deepEqual(await list(E.nob.id), { year: null, next_year: null, entries: [] });
  assert.deepEqual(await list(E.bea.id), { year: null, next_year: null, entries: [] });
});

test('warnings: each code in contract order; 409 saves nothing; confirm must be literally true', async () => {
  await at(local(2026, 12, 14, 9, 0));
  const id = E.wen.id; // hire 2025-01-10, 1 day/yr → year 2026-01-10 … 2027-01-09
  saved(await vac(id, { kind: 'use', date: '2026-12-01', days: 1 })); // balance 0, not < 0
  let r = await vac(id, { kind: 'use', date: '2026-12-02', days: 0.5 });
  refused(r, ['OVER_ALLOWANCE']);
  assert.match(r.data.warnings[0].message, /-0\.5 days/);
  assert.equal((await list(id)).entries.length, 1);
  for (const confirm of ['true', 1, 'yes']) refused(await vac(id, { kind: 'use', date: '2026-12-02', days: 0.5, confirm }), ['OVER_ALLOWANCE']);
  assert.equal((await list(id)).entries.length, 1);
  r = saved(await vac(id, { kind: 'use', date: '2026-12-02', days: 0.5, confirm: true }), ['OVER_ALLOWANCE']);
  assert.equal(r.year.balance_days, -0.5);
  saved(await vac(id, { kind: 'adjust', date: '2026-12-03', days: 5 })); // raises → no warning (4.5)
  saved(await vac(id, { kind: 'adjust', date: '2026-12-03', days: -0.5 })); // lowers but stays ≥ 0 (4)

  refused(await vac(id, { kind: 'use', date: '2026-12-11', days: 0.5 }), ['HOLIDAY']);
  saved(await vac(id, { kind: 'adjust', date: '2026-12-11', days: 0.5 })); // day warnings are for use rows only (4.5)
  assert.equal((await work(id, 2026, 12, 9)).status, 201);
  refused(await vac(id, { kind: 'use', date: '2026-12-09', days: 0.5 }), ['WORKED']);
  saved(await vac(id, { kind: 'use', date: '2026-12-02', days: 0.5, confirm: true }), ['SAME_DAY']); // 4
  assert.equal((await c.post(`/api/admin/employees/${id}/pto`, { kind: 'use', date: '2026-12-04', hours: 8, confirm: true })).status, 201);
  refused(await vac(id, { kind: 'use', date: '2026-12-04', days: 1 }), ['PTO_SAME_DAY']);
  assert.equal((await c.post(`/api/admin/employees/${id}/pto`, { kind: 'add', date: '2026-12-05', hours: 8 })).status, 201);
  saved(await vac(id, { kind: 'use', date: '2026-12-05', days: 1 })); // a PTO add row is not PTO taken (3)

  // All day warnings at once, in order
  assert.equal((await work(id, 2026, 12, 11)).status, 201);
  assert.equal((await c.post(`/api/admin/employees/${id}/pto`, { kind: 'use', date: '2026-12-11', hours: 4, confirm: true })).status, 201);
  saved(await vac(id, { kind: 'use', date: '2026-12-11', days: 0.5, confirm: true }), ['HOLIDAY', 'WORKED', 'PTO_SAME_DAY']); // 2.5
  saved(await vac(id, { kind: 'adjust', date: '2026-12-01', days: -2.5 })); // ends exactly 0 → no warning
  r = await vac(id, { kind: 'use', date: '2026-12-11', days: 0.5 });
  refused(r, ['OVER_ALLOWANCE', 'HOLIDAY', 'WORKED', 'SAME_DAY', 'PTO_SAME_DAY']);
  assert.ok(r.data.warnings.every((w) => typeof w.message === 'string' && w.message.length > 5));
  r = saved(await vac(id, { kind: 'use', date: '2026-12-11', days: 0.5, confirm: true }), ['OVER_ALLOWANCE', 'HOLIDAY', 'WORKED', 'SAME_DAY', 'PTO_SAME_DAY']);
  assert.equal(r.year.balance_days, -0.5);

  // NO_HIRE_DATE first; no year → no OVER_ALLOWANCE
  const n = E.nob.id;
  assert.equal((await work(n, 2026, 12, 11)).status, 201);
  assert.equal((await c.post(`/api/admin/employees/${n}/pto`, { kind: 'use', date: '2026-12-11', hours: 8, confirm: true })).status, 201);
  r = await vac(n, { kind: 'use', date: '2026-12-11', days: 1 });
  refused(r, ['NO_HIRE_DATE', 'HOLIDAY', 'WORKED', 'PTO_SAME_DAY']);
  r = saved(await vac(n, { kind: 'adjust', date: '2026-12-01', days: -5, confirm: true }), ['NO_HIRE_DATE']);
  assert.equal(r.year, null);

  // BEFORE_HIRE (hire 2026-12-20): before → no year, no OVER_ALLOWANCE; on/after hire → normal
  const bb = E.bea.id;
  refused(await vac(bb, { kind: 'use', date: '2026-12-11', days: 1 }), ['BEFORE_HIRE', 'HOLIDAY']);
  r = saved(await vac(bb, { kind: 'adjust', date: '2026-12-19', days: -10, confirm: true }), ['BEFORE_HIRE']);
  assert.equal(r.year, null);
  r = saved(await vac(bb, { kind: 'use', date: '2026-12-21', days: 1 }));
  assert.deepEqual([r.year.start, r.year.end, r.year.balance_days], ['2026-12-20', '2027-12-19', 4]);
});

test('PATCH: kind fixed, no-op = no write/audit, day warnings only on date change or more days, OVER_ALLOWANCE, year moves', async () => {
  await at(local(2026, 12, 14, 9, 0));
  await c.post('/api/admin/holidays', { date: '2026-12-24', name: 'Xmas Eve' });
  const pam = await emp('Pam', 'Patch', 'P1', { hire_date: '2024-07-01', vacation_days_per_year: 2 }); // year 2026-07-01 … 2027-06-30
  const p1 = saved(await vac(pam.id, { kind: 'use', date: '2026-12-10', days: 1, note: 'a' })).vacation_entry; // balance 1
  assert.equal((await work(pam.id, 2026, 12, 10)).status, 201);
  srv.advance(60_000);
  const updates = async () => (await auditOf('vacation')).filter((i) => i.entity_id === p1.id && i.action === 'vacation.update').length;

  let r = await patch(p1.id, { kind: 'adjust' });
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_VACATION', 'kind']);
  for (const body of [{}, { kind: 'use', note: 'a' }, { days: '1', note: ' a ', date: '2026-12-10' }]) {
    r = saved(await patch(p1.id, body));
    assert.deepEqual(r.vacation_entry, p1);
    assert.equal(r.year.balance_days, 1);
  }
  assert.equal(await updates(), 0);
  for (const [body, field] of [[{ days: 2 }, 'days'], [{ days: 0 }, 'days'], [{ date: '2026-13-01' }, 'date'], [{ note: 'x'.repeat(201) }, 'note']]) {
    r = await patch(p1.id, body);
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_VACATION', field]);
  }

  r = saved(await patch(p1.id, { note: 'b', reason: 'typo' })); // note only: no WORKED
  assert.deepEqual([r.vacation_entry.note, r.vacation_entry.updated_at], ['b', srv.now().toISOString()]);
  saved(await patch(p1.id, { days: 0.5 })); // fewer days: no WORKED (balance 1.5)
  refused(await patch(p1.id, { days: 1 }), ['WORKED']); // more days
  saved(await patch(p1.id, { days: 1, confirm: true }), ['WORKED']); // 1
  refused(await patch(p1.id, { date: '2026-12-24' }), ['HOLIDAY']); // date change
  r = saved(await patch(p1.id, { date: '2026-12-24', confirm: true }), ['HOLIDAY']);
  assert.equal(r.vacation_entry.hours, 8);
  const p2 = saved(await vac(pam.id, { kind: 'use', date: '2026-12-09', days: 0.5 })).vacation_entry; // 0.5
  r = await patch(p2.id, { date: '2026-12-24' }); // 1 + 0.5 > 1 day
  assert.deepEqual([r.status, r.data.field], [400, 'days']);
  saved(await patch(p1.id, { days: 0.5 })); // 1
  refused(await patch(p2.id, { date: '2026-12-24' }), ['HOLIDAY', 'SAME_DAY']);
  saved(await patch(p2.id, { date: '2026-12-24', confirm: true }), ['HOLIDAY', 'SAME_DAY']);
  saved(await patch(p2.id, { note: 'same day ok' })); // note only on a shared holiday date: no warnings
  assert.equal(await updates(), 5); // note, days ×2, date, days (the p2 edits are its own rows)

  // OVER_ALLOWANCE only when the change lowers that year's balance and it ends < 0
  const a1 = saved(await vac(pam.id, { kind: 'adjust', date: '2026-08-01', days: -1 })).vacation_entry; // 0
  saved(await patch(a1.id, { note: 'x' }));
  r = await patch(a1.id, { days: -2 });
  refused(r, ['OVER_ALLOWANCE']);
  assert.match(r.data.warnings[0].message, /2026-07-01 to 2027-06-30/);
  saved(await patch(a1.id, { days: -0.5 })); // raises → 0.5
  // Moving a row to another vacation year: checked against the new year
  saved(await vac(pam.id, { kind: 'use', date: '2027-07-15', days: 1 })); // next year: 1
  r = saved(await patch(a1.id, { date: '2027-07-02' })); // next year: 0.5; this year back to 1
  assert.deepEqual([r.year.start, r.year.balance_days], ['2027-07-01', 0.5]);
  assert.equal((await getEmp(pam.id)).vacation_balance, 1);
  refused(await patch(a1.id, { days: -1.5 }), ['OVER_ALLOWANCE']);
  r = saved(await patch(a1.id, { date: '2026-08-01', days: -1.5, confirm: true }), ['OVER_ALLOWANCE']);
  assert.deepEqual([r.year.start, r.year.balance_days], ['2026-07-01', -0.5]);

  // NO_HIRE_DATE / BEFORE_HIRE follow the same change-only rule: a note-only edit never warns; a date change does
  const nrow = (await list(E.nob.id)).entries.find((e) => e.kind === 'adjust');
  r = saved(await patch(nrow.id, { note: 'n' }));
  assert.deepEqual([r.vacation_entry.note, r.year], ['n', null]);
  saved(await patch(nrow.id, { days: -5.5 })); // fewer days (more negative adjust): no warning
  refused(await patch(nrow.id, { days: -5 }), ['NO_HIRE_DATE']); // more days
  refused(await patch(nrow.id, { date: '2026-12-02' }), ['NO_HIRE_DATE']);
  saved(await patch(nrow.id, { date: '2026-12-02', confirm: true }), ['NO_HIRE_DATE']);
  const all4 = ['NO_HIRE_DATE', 'HOLIDAY', 'WORKED', 'PTO_SAME_DAY'];
  const nuse = saved(await vac(E.nob.id, { kind: 'use', date: '2026-12-11', days: 1, confirm: true }), all4).vacation_entry;
  saved(await patch(nuse.id, { note: 'flu' })); // holiday + worked + PTO date, no hire date: note-only → no warnings
  saved(await patch(nuse.id, { days: 0.5 })); // fewer days → none either
  refused(await patch(nuse.id, { days: 1 }), all4); // more days → all of them again
  const brow = (await list(E.bea.id)).entries.find((e) => e.date === '2026-12-19');
  saved(await patch(brow.id, { note: 'early grant' }));
  refused(await patch(brow.id, { date: '2026-12-18' }), ['BEFORE_HIRE']);
  r = saved(await patch(brow.id, { date: '2026-12-20', confirm: true }), ['OVER_ALLOWANCE']); // on hire date: 5 − 10 − 1
  assert.deepEqual([r.year.start, r.year.balance_days], ['2026-12-20', -6]);
});

test('DELETE: 204, reason from body or ?reason=, no warnings check, 404 after; audit create/update/delete', async () => {
  await at(local(2026, 12, 14, 9, 0));
  const id = E.wen.id;
  const plus = saved(await vac(id, { kind: 'adjust', date: '2026-12-01', days: 3, reason: 'grant' })).vacation_entry;
  const use = saved(await vac(id, { kind: 'use', date: '2026-12-15', days: 1, note: 'trip' })).vacation_entry;
  assert.equal((await c.del(`/api/admin/vacation/${plus.id}?reason=oops`)).status, 204); // balance goes negative: no check
  assert.equal((await c.del(`/api/admin/vacation/${use.id}`, { reason: 'cancelled' })).status, 204);
  assert.ok(!(await list(id)).entries.some((e) => [plus.id, use.id].includes(e.id)));
  assert.equal((await c.del(`/api/admin/vacation/${plus.id}`)).status, 404);
  assert.equal((await c.del('/api/admin/vacation/abc')).status, 404);
  assert.equal((await patch(plus.id, { note: 'x' })).status, 404);

  const items = await auditOf('vacation');
  assert.ok(items.every((i) => i.entity === 'vacation' && /^vacation\.(create|update|delete)$/.test(i.action)));
  const of = (eid) => items.filter((i) => i.entity_id === eid).reverse();
  assert.deepEqual(of(plus.id).map((i) => [i.action, i.reason]), [['vacation.create', 'grant'], ['vacation.delete', 'oops']]);
  assert.deepEqual(of(plus.id)[0].after, plus);
  assert.deepEqual([of(plus.id)[1].before, of(plus.id)[1].after], [plus, null]);
  assert.deepEqual(of(use.id).map((i) => [i.action, i.reason, i.after?.hours ?? null]), [['vacation.create', null, 8], ['vacation.delete', 'cancelled', null]]);
  const moved = items.find((i) => i.action === 'vacation.update' && i.reason === 'typo');
  assert.deepEqual([moved.before.note, moved.after.note], ['a', 'b']);
});

const xlsx = async (q = 'start=2026-11-29&end=2026-12-12') => {
  const r = await c.get(`/api/admin/export/timesheet.xlsx?${q}`);
  assert.equal(r.status, 200);
  return readXlsx(r.data);
};
const rowOf = (x, name) => {
  const hit = [...x.cells].find(([, v]) => v.v === name);
  assert.ok(hit, name);
  return rowValues(x.cells, hit[0].replace(/^[A-Z]+/, ''));
};
function assertTotalRow(x, n) {
  const totalRow = 5 + n;
  const tot = rowValues(x.cells, totalRow);
  assert.equal(tot[0], 'Total');
  for (let i = 1; i < tot.length; i++) {
    let sum = 0;
    for (let r = 5; r < totalRow; r++) sum += rowValues(x.cells, r)[i] || 0;
    assert.equal(tot[i], Math.round(sum * 100) / 100, `column ${i}`);
  }
  const col = String.fromCharCode(65 + rowValues(x.cells, 4).indexOf('Vacation'));
  assert.equal(x.cells.get(`${col}${totalRow}`).f, `SUM(${col}5:${col}${totalRow - 1})`);
}

test('timesheet + xlsx (OT on, rules off): vacation paid at days × 8, not in OT; inactive with vacation use listed', async () => {
  await at(local(2026, 12, 14, 9, 0));
  assert.equal((await c.patch('/api/admin/settings', { ot_enabled: true, ...RULES_OFF })).status, 200);
  const t = E.tim.id; // already has use 12/02 (1 day) and 12/03 (0.5 day) + an adjust on 12/03
  for (const d of [30, 1, 2, 3]) {
    const mo = d === 30 ? 11 : 12;
    assert.equal((await c.post('/api/admin/entries', { employee_id: t, clock_in: iso(2026, mo, d, 7), clock_out: iso(2026, mo, d, 17), reason: 'seed' })).status, 201);
  }
  await c.post('/api/admin/entries', { employee_id: t, clock_in: iso(2026, 12, 5, 8), clock_out: iso(2026, 12, 5, 10), reason: 'seed' }); // 42 h worked
  saved(await vac(t, { kind: 'use', date: '2026-12-07', days: 1 }));
  saved(await vac(t, { kind: 'use', date: '2026-11-28', days: 1 })); // before the range
  saved(await vac(t, { kind: 'use', date: '2026-12-13', days: 1 })); // after the range
  assert.equal((await c.post(`/api/admin/employees/${t}/pto`, { kind: 'use', date: '2026-12-08', hours: 4, confirm: true })).status, 201);
  // Inactive, created after the holiday (owed no holiday pay): listed only because of vacation use in range
  const ola = await emp('Ola', 'Off', 'O1', { hire_date: '2020-01-01', vacation_days_per_year: 10 });
  saved(await vac(ola.id, { kind: 'use', date: '2026-12-04', days: 1 }));
  const zed = await emp('Zed', 'Zero', 'Z1', { hire_date: '2020-01-01', vacation_days_per_year: 10 });
  saved(await vac(zed.id, { kind: 'adjust', date: '2026-12-04', days: 1 })); // adjust only: never paid
  await c.patch(`/api/admin/employees/${ola.id}`, { active: false });
  await c.patch(`/api/admin/employees/${zed.id}`, { active: false });

  const ts = (await c.get('/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12')).data;
  const by = Object.fromEntries(ts.employees.map((e) => [e.employee_code, e]));
  const tim = by.T1;
  assert.deepEqual([tim.regular, tim.overtime, tim.total, tim.holiday, tim.pto, tim.vacation, tim.paid_total], [40, 2, 42, 8, 4, 20, 74]);
  assert.deepEqual(tim.weeks.map((w) => [w.regular, w.overtime, w.vacation, w.pto]), [[40, 2, 12, 0], [0, 0, 8, 4]]);
  const days = tim.weeks.flatMap((w) => w.days);
  assert.deepEqual(days.filter((d) => d.vacation_hours).map((d) => [d.date, d.hours, d.vacation_hours]),
    [['2026-12-02', 10, 8], ['2026-12-03', 10, 4], ['2026-12-07', 0, 8]]);
  assert.deepEqual([by.O1.total, by.O1.holiday, by.O1.vacation, by.O1.paid_total], [0, 0, 8, 8]);
  assert.equal(by.Z1, undefined);
  for (const e of ts.employees) {
    assert.equal(e.paid_total, Math.round((e.regular + e.overtime + e.holiday + e.pto + e.vacation) * 100) / 100, e.name);
  }
  const one = (await c.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${ola.id}`)).data.employees;
  assert.deepEqual(one.map((e) => [e.employee_code, e.vacation]), [['O1', 8]]);

  const x = await xlsx();
  assert.deepEqual(rowValues(x.cells, 4).slice(15), ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']);
  const timRow = rowOf(x, 'Toms, Tim');
  // Day cells stay worked hours: Wed 12/2 = 10, Mon 12/7 (vacation only) blank
  assert.deepEqual([timRow[4], timRow[9]], [10, null]);
  assert.deepEqual(timRow.slice(15), [40, 2, 8, 4, 20, 74]);
  assert.deepEqual(rowOf(x, 'Off, Ola'), ['Off, Ola', ...Array(14).fill(null), 0, 0, 0, 0, 8, 8]);
  assert.equal([...x.cells.values()].some((v) => v.v === 'Zero, Zed'), false);
  assertTotalRow(x, ts.employees.length);
});

test('timesheet + xlsx (OT off, end-of-day + lunch rules): vacation untouched; Worked, Holiday, PTO, Vacation, Total', async () => {
  await at(local(2026, 12, 14, 9, 0));
  const rules = { close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30 };
  assert.equal((await c.patch('/api/admin/settings', { ot_enabled: false, ...rules })).status, 200);
  const ts = (await c.get('/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12')).data;
  const tim = ts.employees.find((e) => e.employee_code === 'T1');
  // Mon–Thu 7:00–17:00 = 10 h − 30 min lunch = 9.5 (×4) + Sat 2 h = 40 worked; vacation 20 unchanged
  assert.deepEqual([tim.regular, tim.overtime, tim.holiday, tim.pto, tim.vacation, tim.paid_total], [40, 0, 8, 4, 20, 72]);
  for (const e of ts.employees) assert.equal(e.paid_total, Math.round((e.regular + e.holiday + e.pto + e.vacation) * 100) / 100, e.name);
  const x = await xlsx();
  assert.deepEqual(rowValues(x.cells, 4).slice(15), ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total']);
  assert.deepEqual(rowOf(x, 'Toms, Tim').slice(15), [40, 8, 4, 20, 72]);
  assert.deepEqual(rowOf(x, 'Off, Ola').slice(15), [0, 0, 0, 8, 8]);
  assertTotalRow(x, ts.employees.length);
});

test('balance by server clock: the day before the anniversary vs the day of it (refill, no carryover)', async () => {
  await at(local(2026, 12, 14, 9, 0));
  const ann = await emp('Ann', 'Iversary', 'A9', { hire_date: '2021-12-15', vacation_days_per_year: 3 }); // year … 2026-12-14
  saved(await vac(ann.id, { kind: 'use', date: '2026-12-01', days: 1 }));
  saved(await vac(ann.id, { kind: 'use', date: '2026-12-15', days: 1 })); // next year
  assert.equal((await getEmp(ann.id)).vacation_balance, 2);
  let l = await list(ann.id);
  assert.deepEqual([l.year.start, l.year.end, l.year.balance_days], ['2025-12-15', '2026-12-14', 2]);
  assert.deepEqual([l.next_year.start, l.next_year.end, l.next_year.used_days, l.next_year.balance_days], ['2026-12-15', '2027-12-14', 1, 2]);

  await at(local(2026, 12, 14, 23, 59));
  assert.equal((await getEmp(ann.id)).vacation_balance, 2);
  await at(local(2026, 12, 15, 0, 0));
  assert.equal((await getEmp(ann.id)).vacation_balance, 2); // refilled to 3, minus the day used on 12/15
  l = await list(ann.id);
  assert.deepEqual([l.year.start, l.year.balance_days, l.next_year], ['2026-12-15', 2, null]);
  saved(await vac(ann.id, { kind: 'adjust', date: '2026-12-14', days: 5 })); // old year: no carryover
  assert.equal((await getEmp(ann.id)).vacation_balance, 2);
  const listed = (await c.get('/api/admin/employees?q=Iversary')).data.employees;
  assert.deepEqual(listed.map((e) => e.vacation_balance), [2]);
});
