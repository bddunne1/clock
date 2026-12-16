// QA round 5 — vacation bank, black-box against docs/API.md "Vacation bank" + SCHEMA "Migration 005_vacation" + SPEC.
// Year math (anniversaries, Feb 29, future/no/changed hire date, refill without carryover, adjust, next_year),
// validation of every field, warnings + order + confirm, PATCH change-only rules, delete, audit.
// Pay (timesheet/xlsx) is in qa5-vacation-pay.test.js.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

async function boot(at = local(2026, 1, 2, 9, 0)) {
  const srv = await startServer({ at });
  const s = { srv, c: await setupAdmin(srv) };
  s.at = async (d) => { srv.setTime(d); s.c = srv.client(); assert.equal((await s.c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200); };
  s.emp = async (first, last, code, extra = {}) => {
    const r = await s.c.post('/api/admin/employees', { first_name: first, last_name: last, employee_code: code, ...extra });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.employee;
  };
  s.upd = (id, body) => s.c.patch(`/api/admin/employees/${id}`, body);
  s.getEmp = async (id) => (await s.c.get(`/api/admin/employees/${id}`)).data.employee;
  s.vac = (id, body) => s.c.post(`/api/admin/employees/${id}/vacation`, body);
  s.patch = (id, body) => s.c.patch(`/api/admin/vacation/${id}`, body);
  s.list = async (id) => (await s.c.get(`/api/admin/employees/${id}/vacation`)).data;
  s.entry = (employee_id, a, b) => s.c.post('/api/admin/entries', { employee_id, clock_in: iso(...a), clock_out: b ? iso(...b) : null, reason: 'qa' });
  s.audit = async (q = '') => (await s.c.get(`/api/admin/audit?entity=vacation&limit=200${q}`)).data;
  return s;
}
const codes = (r) => (r.data.warnings || []).map((w) => w.code).join(',');
const res = (r) => `${r.status} ${codes(r)}${r.data.error ? ` ${r.data.error}:${r.data.field || ''}` : ''}`;
const Y = (start, end, allowance_days, used_days, adjust_days, balance_days) => ({ start, end, allowance_days, used_days, adjust_days, balance_days });

test('qa5 year math: day before / day of anniversary, refill without carryover, next_year, employee vacation_balance', async () => {
  const s = await boot(local(2025, 3, 1, 9));
  try {
    const A = await s.emp('Al', 'Alpha', 'A', { hire_date: '2024-03-10', vacation_days_per_year: 10 });
    assert.deepEqual([A.hire_date, A.vacation_days_per_year, A.vacation_balance], ['2024-03-10', 10, 10]);
    // year 2025-03-10..2026-03-09: 3 days used (one on its last day), +1 adjust; year 2026-03-10..: 1 day on its first day
    for (const [kind, date, days] of [['use', '2025-03-10', 1], ['use', '2025-09-01', 1], ['use', '2026-03-09', 1], ['adjust', '2025-12-31', 1], ['use', '2026-03-10', 1]]) {
      const r = await s.vac(A.id, { kind, date, days });
      assert.equal(r.status, 201, `${kind} ${date} ${res(r)}`);
    }
    const y1 = Y('2025-03-10', '2026-03-09', 10, 3, 1, 8);
    const y2 = Y('2026-03-10', '2027-03-09', 10, 1, 0, 9);
    // POST response year = year of the row's date
    const r0 = await s.vac(A.id, { kind: 'adjust', date: '2024-03-09', days: 1, confirm: true }); // day before hire
    assert.equal(r0.data.year, null);
    assert.equal(codes(r0), 'BEFORE_HIRE');
    await s.c.del(`/api/admin/vacation/${r0.data.vacation_entry.id}`);
    // today = 2025-03-01 (in the first year 2024-03-10..2025-03-09); next_year has rows → shown
    let L = await s.list(A.id);
    assert.deepEqual(L.year, Y('2024-03-10', '2025-03-09', 10, 0, 0, 10));
    assert.deepEqual(L.next_year, y1);
    // day before the anniversary
    await s.at(local(2026, 3, 9, 23, 59));
    L = await s.list(A.id);
    assert.deepEqual([L.year, L.next_year], [y1, y2]);
    assert.equal((await s.getEmp(A.id)).vacation_balance, 8);
    // day of the anniversary: refills to the full 10 (the 8 left does not carry over), minus the 1 used that day
    await s.at(local(2026, 3, 10, 0, 1));
    L = await s.list(A.id);
    assert.deepEqual([L.year, L.next_year], [y2, null]);
    assert.equal((await s.getEmp(A.id)).vacation_balance, 9);
    const list = (await s.c.get('/api/admin/employees')).data.employees;
    assert.equal(list.find((e) => e.id === A.id).vacation_balance, 9);
    // an overdrawn year does not carry its negative into the next one either
    const B = await s.emp('Bo', 'Beta', 'B', { hire_date: '2020-06-15', vacation_days_per_year: 2 });
    assert.equal((await s.vac(B.id, { kind: 'adjust', date: '2026-06-14', days: -5, confirm: true })).data.year.balance_days, -3);
    assert.equal((await s.getEmp(B.id)).vacation_balance, -3);
    await s.at(local(2026, 6, 15, 8));
    assert.equal((await s.getEmp(B.id)).vacation_balance, 2);
    assert.deepEqual((await s.list(B.id)).year, Y('2026-06-15', '2027-06-14', 2, 0, 0, 2));
    // next_year only for the year right after; a row two years ahead does not create it
    await s.vac(B.id, { kind: 'adjust', date: '2028-06-15', days: 1 });
    assert.equal((await s.list(B.id)).next_year, null);
    const nx = await s.vac(B.id, { kind: 'adjust', date: '2027-06-15', days: 0.5 }); // adjust rows count as "a row"
    assert.deepEqual((await s.list(B.id)).next_year, Y('2027-06-15', '2028-06-14', 2, 0, 0.5, 2.5));
    await s.c.del(`/api/admin/vacation/${nx.data.vacation_entry.id}`);
    assert.equal((await s.list(B.id)).next_year, null);
    // year boundary across Dec 31 / Jan 1
    const C = await s.emp('Cy', 'Gamma', 'C', { hire_date: '2019-12-31', vacation_days_per_year: 5 });
    assert.deepEqual((await s.vac(C.id, { kind: 'use', date: '2027-01-01', days: 0.5 })).data.year, Y('2026-12-31', '2027-12-30', 5, 0.5, 0, 4.5));
    assert.deepEqual((await s.vac(C.id, { kind: 'use', date: '2026-12-30', days: 0.5 })).data.year, Y('2025-12-31', '2026-12-30', 5, 0.5, 0, 4.5));
  } finally { await s.srv.stop(); }
});

test('qa5 Feb 29 hire date: Feb 28 anniversary in non-leap years, Feb 29 in leap years', async () => {
  const s = await boot(local(2024, 2, 29, 9));
  try {
    const F = await s.emp('Fe', 'Leap', 'F', { hire_date: '2024-02-29', vacation_days_per_year: 3 });
    const yr = async () => (await s.list(F.id)).year;
    assert.deepEqual(await yr(), Y('2024-02-29', '2025-02-27', 3, 0, 0, 3), 'hire day itself');
    const cases = [
      [local(2025, 2, 27, 12), '2024-02-29', '2025-02-27'],
      [local(2025, 2, 28, 0, 1), '2025-02-28', '2026-02-27'],
      [local(2026, 2, 27, 12), '2025-02-28', '2026-02-27'],
      [local(2026, 2, 28, 12), '2026-02-28', '2027-02-27'],
      [local(2027, 2, 28, 12), '2027-02-28', '2028-02-28'], // leap year ahead: year ends on Feb 28 2028
      [local(2028, 2, 28, 23, 59), '2027-02-28', '2028-02-28'],
      [local(2028, 2, 29, 0, 1), '2028-02-29', '2029-02-27'],
      [local(2028, 3, 1, 9), '2028-02-29', '2029-02-27'],
      [local(2100, 3, 1, 9), '2100-02-28', '2101-02-27'], // 2100 is not a leap year
    ];
    for (const [at, start, end] of cases) {
      await s.at(at);
      const y = await yr();
      assert.deepEqual([y.start, y.end], [start, end], at.toString());
    }
    await s.at(local(2028, 2, 29, 9));
    // rows on Feb 28 / Feb 29 2028 fall into different years
    assert.equal((await s.vac(F.id, { kind: 'use', date: '2028-02-28', days: 1 })).data.year.start, '2027-02-28');
    assert.equal((await s.vac(F.id, { kind: 'use', date: '2028-02-29', days: 1 })).data.year.start, '2028-02-29');
    // A Feb 28 hire date is never moved to Feb 29
    const G = await s.emp('Ge', 'Feb', 'G', { hire_date: '2023-02-28', vacation_days_per_year: 3 });
    const gy = (await s.list(G.id)).year;
    assert.deepEqual([gy.start, gy.end], ['2028-02-28', '2029-02-27']);
  } finally { await s.srv.stop(); }
});

test('qa5 future hire date, no hire date, hire date / allowance changed after rows exist', async () => {
  const s = await boot(local(2026, 12, 16, 9));
  try {
    const Fu = await s.emp('Fu', 'Future', 'FU', { hire_date: '2027-01-15', vacation_days_per_year: 5 });
    assert.equal(Fu.vacation_balance, null);
    assert.deepEqual(await s.list(Fu.id), { year: null, next_year: null, entries: [] });
    const early = await s.vac(Fu.id, { kind: 'use', date: '2026-12-21', days: 1 });
    assert.equal(res(early), '409 BEFORE_HIRE VACATION_WARNINGS:');
    assert.equal((await s.list(Fu.id)).entries.length, 0, '409 saved nothing');
    const ok = await s.vac(Fu.id, { kind: 'use', date: '2027-01-15', days: 1 });
    assert.equal(res(ok), '201 ');
    assert.deepEqual(ok.data.year, Y('2027-01-15', '2028-01-14', 5, 1, 0, 4));
    assert.equal((await s.getEmp(Fu.id)).vacation_balance, null, 'today is before the hire date');

    // no hire date: NO_HIRE_DATE only (never BEFORE_HIRE/OVER_ALLOWANCE), year null, balance null; still saved with confirm
    const N = await s.emp('No', 'Date', 'N');
    assert.deepEqual([N.hire_date, N.vacation_days_per_year, N.vacation_balance], [null, 0, null]);
    for (const b of [{ kind: 'use', date: '2026-12-01', days: 1 }, { kind: 'adjust', date: '2026-12-01', days: -3 }]) {
      assert.equal(res(await s.vac(N.id, b)), '409 NO_HIRE_DATE VACATION_WARNINGS:');
      const r = await s.vac(N.id, { ...b, confirm: true });
      assert.equal(res(r), '201 NO_HIRE_DATE');
      assert.equal(r.data.year, null);
    }
    assert.deepEqual([(await s.list(N.id)).year, (await s.getEmp(N.id)).vacation_balance], [null, null]);

    // hire date changed after rows exist: rows keep their dates, years are recomputed
    const H = await s.emp('Ha', 'Hire', 'H', { hire_date: '2024-06-01', vacation_days_per_year: 10 });
    await s.vac(H.id, { kind: 'use', date: '2026-05-31', days: 1 });
    await s.vac(H.id, { kind: 'use', date: '2026-06-01', days: 0.5 });
    await s.vac(H.id, { kind: 'adjust', date: '2026-12-01', days: 2 });
    assert.deepEqual((await s.list(H.id)).year, Y('2026-06-01', '2027-05-31', 10, 0.5, 2, 11.5));
    assert.equal((await s.upd(H.id, { hire_date: '2024-05-31' })).status, 200);
    assert.deepEqual((await s.list(H.id)).year, Y('2026-05-31', '2027-05-30', 10, 1.5, 2, 10.5));
    assert.equal((await s.getEmp(H.id)).vacation_balance, 10.5);
    // hire date moved after every row: none of them count; they are still listed
    assert.equal((await s.upd(H.id, { hire_date: '2026-12-02' })).data.employee.vacation_balance, 10);
    assert.deepEqual((await s.list(H.id)).year, Y('2026-12-02', '2027-12-01', 10, 0, 0, 10));
    assert.equal((await s.list(H.id)).entries.length, 3);
    // allowance change applies at once
    assert.equal((await s.upd(H.id, { vacation_days_per_year: '12.5' })).data.employee.vacation_balance, 12.5);
    // hire date cleared ("" = null) → balance null, year null
    const cl = await s.upd(H.id, { hire_date: '' });
    assert.deepEqual([cl.status, cl.data.employee.hire_date, cl.data.employee.vacation_balance], [200, null, null]);
    assert.equal((await s.list(H.id)).year, null);
    // employee audit: hire_date + vacation_days_per_year audited, vacation_balance never
    const ea = (await s.c.get(`/api/admin/audit?entity=employee&entity_id=${H.id}&limit=50`)).data.items;
    assert.deepEqual(ea.map((i) => i.action), ['employee.update', 'employee.update', 'employee.update', 'employee.update', 'employee.create']);
    assert.deepEqual([ea[0].before.hire_date, ea[0].after.hire_date], ['2026-12-02', null]);
    assert.deepEqual([ea[1].before.vacation_days_per_year, ea[1].after.vacation_days_per_year], [10, 12.5]);
    assert.deepEqual([ea[4].after.hire_date, ea[4].after.vacation_days_per_year], ['2024-06-01', 10]);
    for (const i of ea) {
      for (const v of [i.before, i.after]) if (v) assert.equal('vacation_balance' in v, false, `${i.action} has vacation_balance`);
    }
  } finally { await s.srv.stop(); }
});

test('qa5 employee field validation: hire_date and vacation_days_per_year', async () => {
  const s = await boot();
  try {
    const E = await s.emp('Ed', 'Echo', 'E');
    for (const d of ['1950-01-01', '2100-12-31', '2024-02-29', null, '']) {
      const r = await s.upd(E.id, { hire_date: d });
      assert.equal(r.status, 200, `hire_date ${JSON.stringify(d)}`);
      assert.equal(r.data.employee.hire_date, d || null);
    }
    for (const d of ['1949-12-31', '2101-01-01', '2026-02-29', '2026-13-01', '2026-1-1', ' 2026-01-01', '2026-01-01T00:00:00Z', '20260101', 20260101, true, [], {}]) {
      const r = await s.upd(E.id, { hire_date: d });
      assert.equal(`${r.status} ${r.data.error}:${r.data.field}`, '400 BAD_REQUEST:hire_date', `hire_date ${JSON.stringify(d)}`);
      const p = await s.c.post('/api/admin/employees', { first_name: 'x', last_name: 'y', hire_date: d });
      assert.equal(`${p.status} ${p.data.field}`, '400 hire_date', `POST hire_date ${JSON.stringify(d)}`);
    }
    for (const v of [0, 60, 0.5, 59.5, '10', '10.5', '0']) {
      const r = await s.upd(E.id, { vacation_days_per_year: v });
      assert.equal(r.status, 200, `days/yr ${JSON.stringify(v)}`);
      assert.equal(r.data.employee.vacation_days_per_year, Number(v));
    }
    for (const v of [-0.5, 60.5, 61, 0.25, 10.1, 'abc', '', ' ', '1e1', 'NaN', 'Infinity', true, [], {}, null, -0.0001]) {
      const r = await s.upd(E.id, { vacation_days_per_year: v });
      assert.equal(`${r.status} ${r.data.error}:${r.data.field}`, '400 BAD_REQUEST:vacation_days_per_year', `days/yr ${JSON.stringify(v)}`);
      const p = await s.c.post('/api/admin/employees', { first_name: 'x', last_name: 'y', vacation_days_per_year: v });
      assert.equal(`${p.status} ${p.data.field}`, '400 vacation_days_per_year', `POST days/yr ${JSON.stringify(v)}`);
    }
    // a failed request changed nothing
    const now = await s.getEmp(E.id);
    assert.deepEqual([now.hire_date, now.vacation_days_per_year], [null, 0]);
    assert.equal((await s.c.get('/api/admin/employees')).data.employees.length, 1, 'no employee created by a 400');
  } finally { await s.srv.stop(); }
});

test('qa5 vacation validation: kind, date, days, note, 1 use day per date, 404s, auth', async () => {
  const s = await boot();
  try {
    const A = await s.emp('Al', 'Alpha', 'A', { hire_date: '2020-01-01', vacation_days_per_year: 60 });
    const D = '2026-03-10';
    for (const k of [' use', 'Use', 'add', ['use'], null, 1, undefined]) {
      assert.equal(res(await s.vac(A.id, { kind: k, date: D, days: 1 })), '400  INVALID_VACATION:kind', `kind ${JSON.stringify(k)}`);
    }
    for (const d of ['1999-12-31', '2101-01-01', '2026-02-29', '2026-3-10', ' 2026-03-10', '2026-03-10T00:00', '20260310', 20260310, null, undefined, '']) {
      assert.equal(res(await s.vac(A.id, { kind: 'adjust', date: d, days: 1 })), '400  INVALID_VACATION:date', `date ${JSON.stringify(d)}`);
    }
    for (const d of ['2000-01-01', '2100-12-31', '2028-02-29']) assert.equal((await s.vac(A.id, { kind: 'adjust', date: d, days: 1, confirm: true })).status, 201, d);
    for (const v of [0, 1.5, 2, -0.5, -1, 0.25, 0.75, '1e0', 'abc', '', ' ', null, undefined, true, [1], {}, 'NaN', 'Infinity', 0.5000001]) {
      assert.equal(res(await s.vac(A.id, { kind: 'use', date: D, days: v, confirm: true })), '400  INVALID_VACATION:days', `use days ${JSON.stringify(v)}`);
    }
    for (const v of [0, '0', '-0', 60.5, -60.5, 0.25, 1.25, '1e1', null, true]) {
      assert.equal(res(await s.vac(A.id, { kind: 'adjust', date: D, days: v, confirm: true })), '400  INVALID_VACATION:days', `adjust days ${JSON.stringify(v)}`);
    }
    for (const v of [60, -60, 0.5, -0.5, '-1.5', '2']) {
      const r = await s.vac(A.id, { kind: 'adjust', date: '2026-04-01', days: v, confirm: true });
      assert.equal(r.status, 201, `adjust ${v}`);
      assert.deepEqual([r.data.vacation_entry.days, r.data.vacation_entry.hours], [Number(v), 0]);
    }
    for (const v of ['0.5', '1', 1, 0.5]) {
      const r = await s.vac(A.id, { kind: 'use', date: `2026-05-0${['0.5', '1', 1, 0.5].indexOf(v) + 1}`, days: v });
      assert.deepEqual([r.status, r.data.vacation_entry.days, r.data.vacation_entry.hours], [201, Number(v), Number(v) * 8], `use ${JSON.stringify(v)}`);
    }
    const n200 = 'n'.repeat(200);
    assert.equal((await s.vac(A.id, { kind: 'adjust', date: D, days: 1, note: `  ${n200}\n ` })).data.vacation_entry.note, n200);
    assert.equal(res(await s.vac(A.id, { kind: 'adjust', date: D, days: 1, note: `${n200}x` })), '400  INVALID_VACATION:note');
    assert.equal((await s.vac(A.id, { kind: 'adjust', date: D, days: 1, note: ' \t ' })).data.vacation_entry.note, null);
    assert.equal((await s.vac(A.id, { kind: 'adjust', date: D, days: 1, note: null })).data.vacation_entry.note, null);
    for (const n of [5, true, ['x'], {}]) assert.equal(res(await s.vac(A.id, { kind: 'adjust', date: D, days: 1, note: n })), '400  INVALID_VACATION:note');
    assert.equal((await s.c.post(`/api/admin/employees/${A.id}/vacation`, [1])).status, 400);
    // entry object shape
    const e = (await s.vac(A.id, { kind: 'use', date: '2026-06-01', days: 1, note: 'trip' })).data.vacation_entry;
    assert.deepEqual(Object.keys(e).sort(), ['created_at', 'created_by_username', 'date', 'days', 'employee_id', 'hours', 'id', 'kind', 'note', 'updated_at'].sort());
    assert.deepEqual([e.employee_id, e.kind, e.date, e.days, e.hours, e.note, e.created_by_username], [A.id, 'use', '2026-06-01', 1, 8, 'trip', 'boss']);

    // 1 use day per employee per date: validation (400 days) beats warnings; adjust rows never count
    const B = await s.emp('Bo', 'Beta', 'B', { hire_date: '2020-01-01', vacation_days_per_year: 60 });
    const X = '2026-07-06';
    await s.vac(B.id, { kind: 'adjust', date: X, days: 5 });
    const full = (await s.vac(B.id, { kind: 'use', date: X, days: 1 })).data.vacation_entry;
    assert.equal(res(await s.vac(B.id, { kind: 'use', date: X, days: 0.5 })), '400  INVALID_VACATION:days');
    assert.equal(res(await s.vac(B.id, { kind: 'use', date: X, days: 0.5, confirm: true })), '400  INVALID_VACATION:days');
    assert.equal(res(await s.vac(A.id, { kind: 'use', date: X, days: 1 })), '201 ', 'another employee same date');
    assert.equal(res(await s.patch(full.id, { days: 0.5 })), '200 ');
    const half2 = await s.vac(B.id, { kind: 'use', date: X, days: 0.5 });
    assert.equal(res(half2), '409 SAME_DAY VACATION_WARNINGS:', 'two halves allowed with SAME_DAY');
    const h2 = (await s.vac(B.id, { kind: 'use', date: X, days: '0.5', confirm: true })).data.vacation_entry;
    assert.equal(res(await s.vac(B.id, { kind: 'use', date: X, days: 0.5, confirm: true })), '400  INVALID_VACATION:days', 'third half');
    assert.equal(res(await s.patch(full.id, { days: 1, confirm: true })), '400  INVALID_VACATION:days', 'PATCH grow over 1');
    assert.equal(res(await s.patch(h2.id, { note: 'same date, self excluded' })), '200 ');
    const other = (await s.vac(B.id, { kind: 'use', date: '2026-07-07', days: 1 })).data.vacation_entry;
    assert.equal(res(await s.patch(other.id, { date: X, confirm: true })), '400  INVALID_VACATION:days', 'PATCH date onto a full date');
    assert.equal(res(await s.patch(other.id, { date: X, days: 0.5, confirm: true })), '400  INVALID_VACATION:days');
    await s.c.del(`/api/admin/vacation/${h2.id}`);
    assert.equal(res(await s.patch(other.id, { date: X, days: 0.5, confirm: true })), '200 SAME_DAY');

    // PATCH validation
    const row = (await s.vac(B.id, { kind: 'use', date: '2026-08-03', days: 1 })).data.vacation_entry;
    assert.equal(res(await s.patch(row.id, { kind: 'use' })), '200 ');
    for (const k of ['adjust', 'nope', null]) assert.equal(res(await s.patch(row.id, { kind: k })), '400  INVALID_VACATION:kind', `PATCH kind ${k}`);
    for (const v of [null, 0, 1.5, 'x', 2]) assert.equal(res(await s.patch(row.id, { days: v })), '400  INVALID_VACATION:days', `PATCH days ${v}`);
    for (const d of [null, '2026-02-30', '1999-01-01']) assert.equal(res(await s.patch(row.id, { date: d })), '400  INVALID_VACATION:date', `PATCH date ${d}`);
    assert.equal(res(await s.patch(row.id, { note: 'n'.repeat(201) })), '400  INVALID_VACATION:note');
    const adj = (await s.vac(B.id, { kind: 'adjust', date: '2026-08-03', days: 2 })).data.vacation_entry;
    assert.equal(res(await s.patch(adj.id, { days: 0 })), '400  INVALID_VACATION:days');
    assert.equal(res(await s.patch(adj.id, { days: 3.5 })), '200 ', 'adjust rows are not limited to 1 day');
    assert.equal(res(await s.patch(adj.id, { kind: 'use' })), '400  INVALID_VACATION:kind');
    // 404s
    assert.equal((await s.c.get('/api/admin/employees/9999/vacation')).data.error, 'NOT_FOUND');
    assert.equal((await s.vac(9999, { kind: 'adjust', date: D, days: 1 })).status, 404);
    assert.equal((await s.patch(9999, { days: 1 })).data.error, 'NOT_FOUND');
    assert.equal((await s.c.del('/api/admin/vacation/9999')).data.error, 'NOT_FOUND');
    // auth on every endpoint
    const anon = s.srv.client();
    for (const [m, u] of [['get', `/api/admin/employees/${A.id}/vacation`], ['post', `/api/admin/employees/${A.id}/vacation`], ['patch', `/api/admin/vacation/${row.id}`], ['del', `/api/admin/vacation/${row.id}`]]) {
      const x = m === 'get' ? await anon.get(u) : await anon[m](u, { kind: 'adjust', date: D, days: 1 });
      assert.equal(x.status, 401, `${m} ${u}`);
    }
  } finally { await s.srv.stop(); }
});

test('qa5 warnings: every code, contract order, confirm strictness, nothing saved on 409', async () => {
  const s = await boot(local(2026, 1, 2, 9));
  try {
    await s.c.post('/api/admin/holidays', { date: '2026-01-19', name: 'MLK' });
    const A = await s.emp('Al', 'Alpha', 'A', { hire_date: '2025-01-01', vacation_days_per_year: 0.5 });
    const N = await s.emp('No', 'Hire', 'N');
    const Bh = await s.emp('Be', 'Fore', 'BH', { hire_date: '2026-02-01', vacation_days_per_year: 10 });
    await s.at(local(2026, 1, 30, 12));
    for (const e of [A, N, Bh]) {
      assert.equal((await s.entry(e.id, [2026, 1, 19, 9], [2026, 1, 19, 10])).status, 201);
      assert.equal((await s.c.post(`/api/admin/employees/${e.id}/pto`, { kind: 'use', date: '2026-01-19', hours: 1, confirm: true })).status, 201);
      assert.equal((await s.vac(e.id, { kind: 'use', date: '2026-01-19', days: 0.5, confirm: true })).status, 201);
    }
    const body = { kind: 'use', date: '2026-01-19', days: 0.5 };
    const r1 = await s.vac(A.id, body);
    assert.equal(r1.status, 409);
    assert.equal(r1.data.error, 'VACATION_WARNINGS');
    assert.equal(codes(r1), 'OVER_ALLOWANCE,HOLIDAY,WORKED,SAME_DAY,PTO_SAME_DAY');
    for (const w of r1.data.warnings) assert.ok(typeof w.message === 'string' && w.message.length > 5, w.code);
    assert.equal(codes(await s.vac(N.id, body)), 'NO_HIRE_DATE,HOLIDAY,WORKED,SAME_DAY,PTO_SAME_DAY');
    assert.equal(codes(await s.vac(Bh.id, body)), 'BEFORE_HIRE,HOLIDAY,WORKED,SAME_DAY,PTO_SAME_DAY');
    for (const c of ['true', 1, 'yes', {}, [true], null, false]) {
      assert.equal((await s.vac(A.id, { ...body, confirm: c })).status, 409, `confirm ${JSON.stringify(c)}`);
    }
    assert.equal((await s.list(A.id)).entries.length, 1, '409s saved nothing');
    const ok = await s.vac(A.id, { ...body, confirm: true, note: 'second half' });
    assert.equal(res(ok), '201 OVER_ALLOWANCE,HOLIDAY,WORKED,SAME_DAY,PTO_SAME_DAY', 'confirm repeats warnings');
    assert.equal(ok.data.year.balance_days, -0.5);
    // adjust rows: only NO_HIRE_DATE / BEFORE_HIRE / OVER_ALLOWANCE apply
    assert.equal(codes(await s.vac(A.id, { kind: 'adjust', date: '2026-01-19', days: -1 })), 'OVER_ALLOWANCE');
    assert.equal(codes(await s.vac(A.id, { kind: 'adjust', date: '2026-01-19', days: 0.5 })), '', 'raising never warns, even while < 0');
    assert.equal(codes(await s.vac(N.id, { kind: 'adjust', date: '2026-01-19', days: -1 })), 'NO_HIRE_DATE');
    assert.equal(codes(await s.vac(Bh.id, { kind: 'adjust', date: '2026-01-19', days: -1 })), 'BEFORE_HIRE');
    // OVER_ALLOWANCE boundary: ending exactly at 0 is fine
    const Z = await s.emp('Ze', 'Zero', 'Z', { hire_date: '2025-01-01', vacation_days_per_year: 1 });
    assert.equal(res(await s.vac(Z.id, { kind: 'use', date: '2026-01-05', days: 1 })), '201 ');
    assert.equal(codes(await s.vac(Z.id, { kind: 'use', date: '2026-01-06', days: 0.5 })), 'OVER_ALLOWANCE');
    assert.equal(res(await s.vac(Z.id, { kind: 'use', date: '2025-12-31', days: 1 })), '201 ', 'an earlier year has its own allowance');
    // HOLIDAY eligibility: created after the holiday → no HOLIDAY; deactivated before it → none
    await s.c.post('/api/admin/holidays', { date: '2026-01-26', name: 'Late day' });
    const Lt = await s.emp('La', 'Late', 'LT', { hire_date: '2020-01-01', vacation_days_per_year: 10 }); // created 01-30
    assert.equal(codes(await s.vac(Lt.id, { kind: 'use', date: '2026-01-26', days: 1 })), '', 'created after the holiday');
    assert.equal(codes(await s.vac(Lt.id, { kind: 'use', date: '2026-02-16', days: 1 })), '');
    await s.c.post('/api/admin/holidays', { date: '2026-02-16', name: 'Presidents' });
    assert.equal(codes(await s.vac(A.id, { kind: 'use', date: '2026-02-16', days: 0.5 })), 'OVER_ALLOWANCE,HOLIDAY');
    await s.upd(A.id, { active: false });
    assert.equal(codes(await s.vac(A.id, { kind: 'use', date: '2026-02-16', days: 0.5 })), 'OVER_ALLOWANCE', 'inactive on the holiday → not paid → no HOLIDAY');
    assert.equal((await s.vac(A.id, { kind: 'use', date: '2026-02-16', days: 0.5, confirm: true })).status, 201, 'allowed for inactive employees');
    // WORKED uses the clock-in LOCAL date; deleted entries do not count; overnight end date does not count
    const W = await s.emp('Wo', 'Work', 'W', { hire_date: '2020-01-01', vacation_days_per_year: 30 });
    await s.entry(W.id, [2026, 1, 20, 21], [2026, 1, 21, 5]); // clock-in 01-20 21:00 local = 01-21 03:00 UTC
    assert.equal(codes(await s.vac(W.id, { kind: 'use', date: '2026-01-20', days: 1 })), 'WORKED');
    assert.equal(codes(await s.vac(W.id, { kind: 'use', date: '2026-01-21', days: 1 })), '', 'overnight clock-out day is not WORKED');
    const del = (await s.entry(W.id, [2026, 1, 22, 9], [2026, 1, 22, 10])).data.entry;
    assert.equal(codes(await s.vac(W.id, { kind: 'use', date: '2026-01-22', days: 1 })), 'WORKED');
    assert.equal((await s.c.del(`/api/admin/entries/${del.id}`, { reason: 'qa' })).status, 204);
    assert.equal(codes(await s.vac(W.id, { kind: 'use', date: '2026-01-22', days: 1 })), '', 'deleted entry');
    // PTO_SAME_DAY: PTO use rows only, not PTO add rows
    await s.c.post(`/api/admin/employees/${W.id}/pto`, { kind: 'add', date: '2026-01-23', hours: 8 });
    assert.equal(codes(await s.vac(W.id, { kind: 'use', date: '2026-01-23', days: 1 })), '');
    // SAME_DAY ignores adjust rows on that date
    await s.vac(W.id, { kind: 'adjust', date: '2026-01-27', days: 1 });
    assert.equal(codes(await s.vac(W.id, { kind: 'use', date: '2026-01-27', days: 1 })), '');
  } finally { await s.srv.stop(); }
});

test('qa5 PATCH change-only rules, OVER_ALLOWANCE on the new date\'s year, unchanged PATCH', async () => {
  const s = await boot(local(2026, 1, 2, 9));
  try {
    await s.c.post('/api/admin/holidays', { date: '2026-01-19', name: 'MLK' });
    const N = await s.emp('No', 'Hire', 'N');
    const A = await s.emp('Al', 'Alpha', 'A', { hire_date: '2025-06-01', vacation_days_per_year: 1 });
    await s.at(local(2026, 1, 30, 12));
    await s.entry(N.id, [2026, 1, 19, 9], [2026, 1, 19, 10]);
    await s.c.post(`/api/admin/employees/${N.id}/pto`, { kind: 'use', date: '2026-01-19', hours: 1, confirm: true });
    await s.vac(N.id, { kind: 'use', date: '2026-01-19', days: 0.5, confirm: true });
    const r = (await s.vac(N.id, { kind: 'use', date: '2026-01-19', days: 0.5, confirm: true })).data.vacation_entry;
    // note-only edit never warns (even though NO_HIRE_DATE/HOLIDAY/WORKED/SAME_DAY/PTO_SAME_DAY all still apply)
    const n1 = await s.patch(r.id, { note: 'note only' });
    assert.equal(res(n1), '200 ');
    assert.equal(n1.data.vacation_entry.note, 'note only');
    assert.equal(n1.data.year, null);
    // explicit unchanged date + note change: date did not change → no warnings
    assert.equal(res(await s.patch(r.id, { date: '2026-01-19', days: '0.5', note: 'again' })), '200 ');
    // date change → warnings for the new date (gate applies)
    await s.entry(N.id, [2026, 1, 20, 9], [2026, 1, 20, 10]);
    const mv = await s.patch(r.id, { date: '2026-01-20' });
    assert.equal(res(mv), '409 NO_HIRE_DATE,WORKED VACATION_WARNINGS:');
    assert.equal((await s.list(N.id)).entries.find((e) => e.id === r.id).date, '2026-01-19', '409 saved nothing');
    assert.equal(res(await s.patch(r.id, { date: '2026-01-20', confirm: true })), '200 NO_HIRE_DATE,WORKED');
    // days decrease → never warns; days increase → warns
    const one = (await s.vac(N.id, { kind: 'use', date: '2026-01-19', days: 0.5, confirm: true })).data.vacation_entry;
    assert.equal(res(await s.patch(r.id, { days: 1 })), '409 NO_HIRE_DATE,WORKED VACATION_WARNINGS:');
    assert.equal(res(await s.patch(r.id, { days: 1, confirm: true })), '200 NO_HIRE_DATE,WORKED');
    assert.equal(res(await s.patch(r.id, { days: 0.5 })), '200 ');
    assert.equal(res(await s.patch(one.id, { note: 'x' })), '200 ');

    // OVER_ALLOWANCE: A has 1 day/yr; year 2025-06-01..2026-05-31
    const u1 = (await s.vac(A.id, { kind: 'use', date: '2026-01-05', days: 1 })).data.vacation_entry;
    const u2 = (await s.vac(A.id, { kind: 'use', date: '2026-01-06', days: 1, confirm: true })).data.vacation_entry; // balance −1
    assert.equal(res(await s.patch(u2.id, { note: 'note on an overdrawn row' })), '200 ');
    assert.equal(res(await s.patch(u2.id, { date: '2026-01-07' })), '200 ', 'moving inside the same year does not lower it');
    assert.equal(res(await s.patch(u2.id, { days: 0.5 })), '200 ', 'lowering days raises the balance (still < 0)');
    // move to the next year (2026-06-01..): that year has 1 day free → fine; the response year is the new one
    const nxt = await s.patch(u2.id, { date: '2026-06-01' });
    assert.equal(res(nxt), '200 ');
    assert.deepEqual(nxt.data.year, Y('2026-06-01', '2027-05-31', 1, 0.5, 0, 0.5));
    assert.deepEqual((await s.list(A.id)).next_year, Y('2026-06-01', '2027-05-31', 1, 0.5, 0, 0.5));
    // grow it in the new year: 0.5 → 1 lowers to 0 (ok); another 1-day row moved there → −1 → OVER_ALLOWANCE
    assert.equal(res(await s.patch(u2.id, { days: 1 })), '200 ');
    assert.equal(res(await s.patch(u1.id, { date: '2026-06-02' })), '409 OVER_ALLOWANCE VACATION_WARNINGS:');
    // moving it back (old year +1, judged on the new date's year which is not lowered) → no warning
    // adjust row PATCH: +2 → −2 lowers its year below 0
    const adj = (await s.vac(A.id, { kind: 'adjust', date: '2026-02-01', days: 2 })).data.vacation_entry;
    assert.equal(res(await s.patch(adj.id, { days: -2 })), '409 OVER_ALLOWANCE VACATION_WARNINGS:');
    assert.equal(res(await s.patch(adj.id, { days: 1 })), '200 ', 'lowered but ends ≥ 0');

    // unchanged PATCH: 200, warnings [], no write (updated_at), no audit
    await s.at(local(2026, 1, 31, 12));
    const before = (await s.list(A.id)).entries.find((e) => e.id === u1.id);
    const nAudit = (await s.audit()).total;
    for (const b of [{}, { days: '1' }, { date: '2026-01-05', days: 1.0, note: null }, { kind: 'use' }, { note: '   ' }, { confirm: true }]) {
      const x = await s.patch(u1.id, b);
      assert.equal(res(x), '200 ', JSON.stringify(b));
      assert.deepEqual(x.data.warnings, []);
      assert.deepEqual(x.data.vacation_entry, before, JSON.stringify(b));
      assert.deepEqual(x.data.year, Y('2025-06-01', '2026-05-31', 1, 1, 1, 1));
    }
    assert.equal((await s.audit()).total, nAudit, 'no audit row for unchanged PATCH');
    const changed = await s.patch(u1.id, { note: 'now changed' });
    assert.notEqual(changed.data.vacation_entry.updated_at, before.updated_at);
    assert.equal(changed.data.vacation_entry.created_at, before.created_at);
  } finally { await s.srv.stop(); }
});

test('qa5 delete + audit rows (create/update/delete, before/after, reason from body or query)', async () => {
  const s = await boot();
  try {
    const E = await s.emp('Ed', 'Echo', 'E', { hire_date: '2020-01-01', vacation_days_per_year: 10 });
    const r = await s.vac(E.id, { kind: 'use', date: '2026-01-05', days: 1, note: 'trip', reason: 'requested' });
    const id = r.data.vacation_entry.id;
    await s.patch(id, { days: 0.5, reason: 'half only' });
    assert.equal((await s.c.del(`/api/admin/vacation/${id}?reason=${encodeURIComponent('cancelled')}`)).status, 204);
    assert.equal((await s.list(E.id)).entries.length, 0, 'hard delete');
    assert.equal((await s.c.del(`/api/admin/vacation/${id}`)).status, 404);
    assert.equal((await s.patch(id, { days: 1 })).status, 404);
    const items = (await s.audit(`&entity_id=${id}`)).items;
    assert.deepEqual(items.map((i) => [i.action, i.entity, i.reason]), [['vacation.delete', 'vacation', 'cancelled'], ['vacation.update', 'vacation', 'half only'], ['vacation.create', 'vacation', 'requested']]);
    assert.equal(items[2].before, null);
    assert.deepEqual([items[2].after.kind, items[2].after.date, items[2].after.days, items[2].after.hours, items[2].after.note], ['use', '2026-01-05', 1, 8, 'trip']);
    assert.deepEqual([items[1].before.days, items[1].after.days, items[1].after.hours], [1, 0.5, 4]);
    assert.equal(items[0].after, null);
    assert.deepEqual([items[0].before.days, items[0].before.note], [0.5, 'trip'], 'audit keeps old values');
    const b = (await s.vac(E.id, { kind: 'adjust', date: '2026-01-02', days: 1 })).data.vacation_entry;
    await s.c.del(`/api/admin/vacation/${b.id}`, { reason: 'body reason' });
    assert.equal((await s.audit(`&entity_id=${b.id}`)).items[0].reason, 'body reason');
    const c = (await s.vac(E.id, { kind: 'adjust', date: '2026-01-02', days: 1 })).data.vacation_entry;
    await s.c.del(`/api/admin/vacation/${c.id}`);
    assert.equal((await s.audit(`&entity_id=${c.id}`)).items[0].reason, null);
    // 400 and 409 write nothing; delete of an overdrawing row needs no confirm
    const n = (await s.audit()).total;
    await s.vac(E.id, { kind: 'use', date: '2026-01-05', days: 2 });
    await s.vac(E.id, { kind: 'adjust', date: '2026-01-05', days: -20 });
    assert.equal((await s.audit()).total, n);
    const neg = (await s.vac(E.id, { kind: 'adjust', date: '2026-01-05', days: 5 })).data.vacation_entry;
    assert.equal((await s.c.del(`/api/admin/vacation/${neg.id}`)).status, 204, 'delete never warns');
    // sort: date desc, id desc (after a PATCH date move)
    const S = await s.emp('So', 'Sort', 'S', { hire_date: '2020-01-01', vacation_days_per_year: 10 });
    const ids = [];
    for (const d of ['2026-01-05', '2026-01-03', '2026-01-05', '2026-01-04']) ids.push((await s.vac(S.id, { kind: 'adjust', date: d, days: 1 })).data.vacation_entry.id);
    await s.patch(ids[1], { date: '2026-01-05' });
    assert.deepEqual((await s.list(S.id)).entries.map((e) => e.id), [ids[2], ids[1], ids[0], ids[3]]);
  } finally { await s.srv.stop(); }
});
