// QA round 3 — P3.7 PTO bank, derived from docs/API.md "PTO bank" + SCHEMA 004_pto (black-box, real server).
// Complements the backend's api.pto.test.js with adversarial edges: PATCH date moves vs 24 h/day, concurrency,
// confirm non-boolean, warning order/boundaries, local-vs-UTC dates for HOLIDAY/WORKED, ranges vs weeks, audit.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso, RULES_OFF } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

async function boot(at = local(2026, 1, 2, 9, 0)) {
  const srv = await startServer({ at });
  const s = { srv, c: await setupAdmin(srv) };
  s.at = async (d) => { srv.setTime(d); s.c = srv.client(); assert.equal((await s.c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200); };
  s.emp = async (first, last, code) => (await s.c.post('/api/admin/employees', { first_name: first, last_name: last, employee_code: code })).data.employee;
  s.pto = (id, body) => s.c.post(`/api/admin/employees/${id}/pto`, body);
  s.patch = (id, body) => s.c.patch(`/api/admin/pto/${id}`, body);
  s.list = async (id) => (await s.c.get(`/api/admin/employees/${id}/pto`)).data;
  s.entry = (employee_id, a, b) => s.c.post('/api/admin/entries', { employee_id, clock_in: iso(...a), clock_out: b ? iso(...b) : null, reason: 'qa' });
  s.audit = async (q = '') => (await s.c.get(`/api/admin/audit?entity=pto&limit=200${q}`)).data;
  return s;
}
// timesheet.xlsx rows keyed by employee name → [name, ...day cells, ...totals]; `head` = header row.
async function sheetRows(s, q) {
  const x = readXlsx((await s.c.get(`/api/admin/export/timesheet.xlsx?${q}`)).data);
  const out = { head: rowValues(x.cells, 4) };
  for (let r = 5; x.cells.has(`A${r}`); r++) out[x.cells.get(`A${r}`).v] = rowValues(x.cells, r);
  return out;
}
const codes = (r) => (r.data.warnings || []).map((w) => w.code).join(',');
const res = (r) => `${r.status} ${codes(r)}${r.data.error ? ` ${r.data.error}:${r.data.field || ''}` : ''}`;

test('qa3 validation edges: hours forms, date bounds, note trim boundary', async () => {
  const s = await boot();
  try {
    const A = await s.emp('Al', 'Alpha', 'A');
    const D = '2026-01-10';
    for (const h of [24.0000001, 0.25000000001, '8.0000000001', 'Infinity', 'NaN', '1e1', '0x10', [8], {}, true, null, '', ' ', '1'.repeat(400)]) {
      const r = await s.pto(A.id, { kind: 'use', date: D, hours: h, confirm: true });
      assert.equal(res(r), '400  INVALID_PTO:hours', `use hours ${JSON.stringify(h)}`);
    }
    for (const h of [2000.25, -2000.25, 0, '0', '-0', 0.1]) {
      assert.equal(res(await s.pto(A.id, { kind: 'add', date: D, hours: h, confirm: true })), '400  INVALID_PTO:hours', `add hours ${h}`);
    }
    assert.equal((await s.pto(A.id, { kind: 'use', date: D, hours: '24', confirm: true })).data.pto_entry.hours, 24);
    assert.equal((await s.pto(A.id, { kind: 'add', date: D, hours: '-2000', confirm: true })).data.pto_entry.hours, -2000);
    assert.equal((await s.pto(A.id, { kind: 'add', date: D, hours: 2000 })).data.pto_entry.hours, 2000);
    for (const d of ['2000-01-01', '2100-12-31', '2024-02-29']) assert.equal((await s.pto(A.id, { kind: 'add', date: d, hours: 1 })).status, 201, d);
    for (const d of ['1999-12-31', '2101-01-01', '2026-02-29', '2026-1-10', ' 2026-01-10', '2026-01-10T00:00', '20260110', 20260110, null]) {
      assert.equal(res(await s.pto(A.id, { kind: 'add', date: d, hours: 1 })), '400  INVALID_PTO:date', `date ${JSON.stringify(d)}`);
    }
    for (const k of [' add', 'Add', ['add'], null, 1]) assert.equal(res(await s.pto(A.id, { kind: k, date: D, hours: 1 })), '400  INVALID_PTO:kind');
    const n200 = 'n'.repeat(200);
    assert.equal((await s.pto(A.id, { kind: 'add', date: D, hours: 1, note: `  ${n200}\n ` })).data.pto_entry.note, n200);
    assert.equal(res(await s.pto(A.id, { kind: 'add', date: D, hours: 1, note: `${n200}x` })), '400  INVALID_PTO:note');
    assert.equal((await s.pto(A.id, { kind: 'add', date: D, hours: 1, note: ' \t ' })).data.pto_entry.note, null);
    assert.equal(res(await s.pto(A.id, { kind: 'add', date: D, hours: 1, note: 5 })), '400  INVALID_PTO:note');
    assert.equal((await s.c.post(`/api/admin/employees/${A.id}/pto`, [1])).status, 400);
    // PATCH validation
    const row = (await s.pto(A.id, { kind: 'use', date: '2026-01-11', hours: 1, confirm: true })).data.pto_entry;
    assert.equal(res(await s.patch(row.id, { kind: 'use' })), '200 ');
    assert.equal(res(await s.patch(row.id, { kind: 'add' })), '400  INVALID_PTO:kind');
    assert.equal(res(await s.patch(row.id, { kind: 'nope' })), '400  INVALID_PTO:kind');
    assert.equal(res(await s.patch(row.id, { hours: null })), '400  INVALID_PTO:hours');
    assert.equal(res(await s.patch(row.id, { date: null })), '400  INVALID_PTO:date');
    assert.equal(res(await s.patch(row.id, { hours: 0 })), '400  INVALID_PTO:hours');
    const add = (await s.pto(A.id, { kind: 'add', date: D, hours: 5 })).data.pto_entry;
    assert.equal(res(await s.patch(add.id, { hours: 30 })), '200 '); // add rows are not limited to 24
    assert.equal(res(await s.patch(add.id, { hours: 0 })), '400  INVALID_PTO:hours');
    // 404s
    assert.equal((await s.c.get('/api/admin/employees/9999/pto')).data.error, 'NOT_FOUND');
    assert.equal((await s.pto(9999, { kind: 'add', date: D, hours: 1 })).status, 404);
    assert.equal((await s.patch(9999, { hours: 1 })).status, 404);
    assert.equal((await s.c.del('/api/admin/pto/9999')).status, 404);
  } finally { await s.srv.stop(); }
});

test('qa3 24 h/day: combined per employee/date, PATCH date moves and self-exclusion, concurrent posts', async () => {
  const s = await boot();
  try {
    const A = await s.emp('Al', 'Alpha', 'A'); const B = await s.emp('Bo', 'Beta', 'B');
    await s.pto(A.id, { kind: 'add', date: '2026-01-01', hours: 200 });
    const r16 = (await s.pto(A.id, { kind: 'use', date: '2026-01-12', hours: 16 })).data.pto_entry;
    assert.equal(res(await s.pto(A.id, { kind: 'use', date: '2026-01-12', hours: 8, confirm: true })), '201 SAME_DAY');
    assert.equal(res(await s.pto(A.id, { kind: 'use', date: '2026-01-12', hours: 0.25, confirm: true })), '400  INVALID_PTO:hours');
    assert.equal(res(await s.pto(B.id, { kind: 'use', date: '2026-01-12', hours: 24, confirm: true })), '201 NEGATIVE_BALANCE'); // other employee independent
    await s.pto(A.id, { kind: 'add', date: '2026-01-12', hours: 5 }); // add rows do not count toward 24 h
    const r10 = (await s.pto(A.id, { kind: 'use', date: '2026-01-13', hours: 10 })).data.pto_entry;
    assert.equal(res(await s.patch(r10.id, { date: '2026-01-12', confirm: true })), '400  INVALID_PTO:hours', 'move onto a full day');
    assert.equal(res(await s.patch(r16.id, { hours: 16.25, confirm: true })), '400  INVALID_PTO:hours');
    assert.equal(res(await s.patch(r10.id, { hours: 24 })), '200 ', 'own hours are not double-counted');
    assert.equal(res(await s.patch(r16.id, { hours: 8, confirm: true })), '200 ', 'lowering hours on the same date never re-raises SAME_DAY');
    assert.equal(res(await s.patch(r10.id, { date: '2026-01-12', hours: 8 })), '409 SAME_DAY PTO_WARNINGS:');
    assert.equal(res(await s.patch(r10.id, { date: '2026-01-12', hours: 8, confirm: true })), '200 SAME_DAY');
    assert.equal((await s.list(A.id)).entries.filter((e) => e.date === '2026-01-12' && e.kind === 'use').reduce((t, e) => t + e.hours, 0), 24);
    const [p1, p2] = await Promise.all([1, 2].map(() => s.pto(A.id, { kind: 'use', date: '2026-01-20', hours: 16, confirm: true })));
    assert.deepEqual([p1.status, p2.status].sort(), [201, 400], 'concurrent posts cannot exceed 24 h');
  } finally { await s.srv.stop(); }
});

test('qa3 warnings: confirm must be literally true, order of all four, NEGATIVE_BALANCE boundaries', async () => {
  const s = await boot();
  try {
    await s.c.post('/api/admin/holidays', { date: '2026-01-19', name: 'MLK' });
    const A = await s.emp('Al', 'Alpha', 'A');
    await s.at(local(2026, 1, 25, 9));
    await s.entry(A.id, [2026, 1, 19, 9], [2026, 1, 19, 10]);
    assert.equal(res(await s.pto(A.id, { kind: 'use', date: '2026-01-19', hours: 2 })), '409 NEGATIVE_BALANCE,HOLIDAY,WORKED PTO_WARNINGS:');
    for (const confirm of ['true', 1, 'yes', false, null, {}]) {
      const r = await s.pto(A.id, { kind: 'use', date: '2026-01-19', hours: 2, confirm });
      assert.equal(r.status, 409, `confirm ${JSON.stringify(confirm)}`);
    }
    assert.deepEqual(await s.list(A.id), { balance: 0, entries: [] }, 'nothing saved on 409');
    assert.equal(res(await s.pto(A.id, { kind: 'use', date: '2026-01-19', hours: 2, confirm: true })), '201 NEGATIVE_BALANCE,HOLIDAY,WORKED');
    const all4 = await s.pto(A.id, { kind: 'use', date: '2026-01-19', hours: 2 });
    assert.equal(res(all4), '409 NEGATIVE_BALANCE,HOLIDAY,WORKED,SAME_DAY PTO_WARNINGS:');
    assert.ok(all4.data.warnings.every((w) => typeof w.message === 'string' && w.message.length > 0));
    // add rows never get HOLIDAY/WORKED/SAME_DAY
    assert.equal(res(await s.pto(A.id, { kind: 'add', date: '2026-01-19', hours: 10 })), '201 '); // balance 8
    const E = await s.emp('Ed', 'Echo', 'E');
    await s.pto(E.id, { kind: 'add', date: '2026-01-01', hours: 8 });
    assert.equal(res(await s.pto(E.id, { kind: 'use', date: '2026-01-06', hours: 8 })), '201 ', 'balance exactly 0 is not negative');
    assert.equal(res(await s.pto(E.id, { kind: 'add', date: '2026-01-01', hours: -0.25 })), '409 NEGATIVE_BALANCE PTO_WARNINGS:');
    const fut = await s.pto(E.id, { kind: 'use', date: '2099-06-06', hours: 4, confirm: true });
    assert.equal(fut.data.balance, -4, 'future-dated use counts now');
    const id = fut.data.pto_entry.id;
    assert.equal(res(await s.patch(id, { hours: 2 })), '200 ', 'raising the balance (still < 0) does not warn');
    assert.equal(res(await s.patch(id, { hours: 2.25 })), '409 NEGATIVE_BALANCE PTO_WARNINGS:');
    assert.equal(res(await s.patch(id, { date: '2099-06-07', note: 'moved' })), '200 ', 'date/note change with no balance change');
    const neg = (await s.pto(E.id, { kind: 'add', date: '2026-01-01', hours: -5, confirm: true })).data.pto_entry;
    assert.equal(res(await s.patch(neg.id, { hours: -4 })), '200 ', 'less negative add does not warn');
    const plus = (await s.pto(E.id, { kind: 'add', date: '2026-01-01', hours: 50 })).data.pto_entry;
    assert.equal((await s.c.del(`/api/admin/pto/${plus.id}`)).status, 204, 'DELETE never asks for confirmation');
    assert.equal((await s.list(E.id)).balance, -6);
  } finally { await s.srv.stop(); }
});

test('qa3 PATCH: HOLIDAY/WORKED/SAME_DAY only when date or hours change value', async () => {
  const s = await boot();
  try {
    await s.c.post('/api/admin/holidays', { date: '2026-02-16', name: 'Pres' });
    const E = await s.emp('Ed', 'Echo', 'E');
    await s.pto(E.id, { kind: 'add', date: '2026-01-02', hours: 100 });
    await s.at(local(2026, 2, 20, 9));
    await s.entry(E.id, [2026, 2, 16, 9], [2026, 2, 16, 10]);
    const a = (await s.pto(E.id, { kind: 'use', date: '2026-02-16', hours: 4, confirm: true })).data.pto_entry;
    const b = (await s.pto(E.id, { kind: 'use', date: '2026-02-16', hours: 2, confirm: true })).data.pto_entry;
    assert.equal(res(await s.patch(a.id, { note: 'x' })), '200 ');
    assert.equal(res(await s.patch(a.id, { date: '2026-02-16' })), '200 ');
    assert.equal(res(await s.patch(a.id, { hours: '4.00' })), '200 ', 'same value as a numeric string');
    assert.equal(res(await s.patch(a.id, { date: '2026-02-16', hours: 4, note: 'y' })), '200 ');
    assert.equal(res(await s.patch(a.id, { hours: 5 })), '409 HOLIDAY,WORKED,SAME_DAY PTO_WARNINGS:');
    assert.equal(res(await s.patch(b.id, { date: '2026-02-17' })), '200 ', 'moved to a clean day');
    assert.equal(res(await s.patch(a.id, { hours: 5 })), '409 HOLIDAY,WORKED PTO_WARNINGS:', 'SAME_DAY gone once b moved');
    assert.equal(res(await s.patch(b.id, { date: '2026-02-16' })), '409 HOLIDAY,WORKED,SAME_DAY PTO_WARNINGS:');
    const empty = await s.patch(a.id, {});
    assert.equal(res(empty), '200 ');
    const n = (await s.audit()).total;
    await s.patch(a.id, {});
    assert.equal((await s.audit()).total, n, 'empty PATCH writes no audit row');
  } finally { await s.srv.stop(); }
});

test('qa3 HOLIDAY/WORKED use local dates (evening = next UTC day); overnight, deleted and open entries', async () => {
  const s = await boot();
  try {
    await s.c.post('/api/admin/holidays', { date: '2026-01-19', name: 'MLK' });
    const D = await s.emp('Di', 'Delta', 'D');
    const B = await s.emp('Bo', 'Beta', 'B');
    await s.at(local(2026, 1, 19, 20, 0)); // 2026-01-20T02:00Z
    const late = await s.emp('La', 'Late', 'LE');
    const gone = await s.emp('Go', 'Gone', 'GE');
    await s.c.patch(`/api/admin/employees/${gone.id}`, { active: false });
    for (const e of [D, B, late, gone]) await s.pto(e.id, { kind: 'add', date: '2026-01-01', hours: 100 });
    await s.entry(D.id, [2026, 1, 19, 19, 0], [2026, 1, 19, 19, 30]);
    assert.equal(res(await s.pto(late.id, { kind: 'use', date: '2026-01-19', hours: 8 })), '409 HOLIDAY PTO_WARNINGS:', 'created on the holiday (local) is eligible');
    assert.equal(res(await s.pto(gone.id, { kind: 'use', date: '2026-01-19', hours: 8 })), '201 ', 'deactivated on the holiday (local) is not paid it');
    assert.equal(res(await s.pto(D.id, { kind: 'use', date: '2026-01-20', hours: 8 })), '201 ', 'evening punch belongs to its local date');
    assert.equal(res(await s.pto(D.id, { kind: 'use', date: '2026-01-19', hours: 8 })), '409 HOLIDAY,WORKED PTO_WARNINGS:');
    await s.at(local(2026, 1, 25, 12));
    await s.entry(B.id, [2026, 1, 15, 22], [2026, 1, 16, 2]);
    const del = (await s.entry(B.id, [2026, 1, 14, 9], [2026, 1, 14, 10])).data.entry;
    await s.c.del(`/api/admin/entries/${del.id}`, { reason: 'x' });
    await s.entry(B.id, [2026, 1, 25, 9], null);
    assert.equal(res(await s.pto(B.id, { kind: 'use', date: '2026-01-15', hours: 8 })), '409 WORKED PTO_WARNINGS:');
    assert.equal(res(await s.pto(B.id, { kind: 'use', date: '2026-01-16', hours: 8 })), '201 ', 'overnight end date is not a worked day');
    assert.equal(res(await s.pto(B.id, { kind: 'use', date: '2026-01-14', hours: 8 })), '201 ', 'deleted entry ignored');
    assert.equal(res(await s.pto(B.id, { kind: 'use', date: '2026-01-25', hours: 8 })), '409 WORKED PTO_WARNINGS:', 'open entry counts');
  } finally { await s.srv.stop(); }
});

test('qa3 balances: quarter-hour sums, future rows, deletes; pto_balance on list (all/active/inactive) and detail', async () => {
  const s = await boot();
  try {
    const Q = await s.emp('Qu', 'Quarter', 'Q'); const I = await s.emp('In', 'Idle', 'I'); const Z = await s.emp('Ze', 'Zero', 'Z');
    for (let i = 0; i < 60; i++) await s.pto(Q.id, { kind: 'add', date: '2026-01-01', hours: i % 2 ? '0.25' : 0.25 });
    for (let i = 1; i <= 7; i++) await s.pto(Q.id, { kind: 'use', date: `2026-02-0${i}`, hours: 0.75, confirm: true });
    assert.equal((await s.list(Q.id)).balance, 9.75);
    const far = (await s.pto(Q.id, { kind: 'add', date: '2100-12-31', hours: -0.5 })).data;
    assert.equal(far.balance, 9.25);
    await s.c.del(`/api/admin/pto/${far.pto_entry.id}`);
    assert.equal((await s.list(Q.id)).balance, 9.75);
    await s.c.patch(`/api/admin/employees/${I.id}`, { active: false });
    assert.equal((await s.pto(I.id, { kind: 'use', date: '2026-01-05', hours: 3.25, confirm: true })).status, 201, 'inactive allowed');
    const bal = async (q) => Object.fromEntries((await s.c.get(`/api/admin/employees?active=${q}`)).data.employees.map((e) => [e.employee_code, e.pto_balance]));
    assert.deepEqual(await bal('all'), { I: -3.25, Q: 9.75, Z: 0 });
    assert.deepEqual(await bal('1'), { Q: 9.75, Z: 0 });
    assert.deepEqual(await bal('0'), { I: -3.25 });
    assert.equal((await s.c.get(`/api/admin/employees/${I.id}`)).data.employee.pto_balance, -3.25);
    // sort: date desc, then id desc (after a PATCH date move)
    const S = await s.emp('So', 'Sort', 'S');
    const ids = [];
    for (const d of ['2026-01-05', '2026-01-03', '2026-01-05', '2026-01-04']) ids.push((await s.pto(S.id, { kind: 'add', date: d, hours: 1 })).data.pto_entry.id);
    await s.patch(ids[1], { date: '2026-01-05' });
    assert.deepEqual((await s.list(S.id)).entries.map((e) => e.id), [ids[2], ids[1], ids[0], ids[3]]);
  } finally { await s.srv.stop(); }
});

test('qa3 timesheet + xlsx: OT excludes holiday and PTO; range vs week; inactive inclusion rules', async () => {
  const s = await boot();
  try {
    await s.c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-04', ot_enabled: true, ...RULES_OFF }); // raw hours, OT on
    await s.c.post('/api/admin/holidays', { date: '2026-01-19', name: 'MLK' });
    const A = await s.emp('Al', 'Alpha', 'A'); const J = await s.emp('Ja', 'Juliet', 'J'); const K = await s.emp('Ki', 'Kilo', 'K');
    const L = await s.emp('Li', 'Lima', 'L');
    await s.at(local(2026, 1, 30, 12));
    for (const d of [20, 21, 22, 23]) await s.entry(A.id, [2026, 1, d, 7], [2026, 1, d, 18]); // 44 h worked
    await s.pto(A.id, { kind: 'use', date: '2026-01-19', hours: 8, confirm: true }); // + holiday 8 same day
    await s.pto(A.id, { kind: 'use', date: '2026-01-24', hours: 8, confirm: true });
    await s.pto(A.id, { kind: 'use', date: '2026-01-17', hours: 6, confirm: true }); // before range, same week as nothing
    await s.pto(A.id, { kind: 'add', date: '2026-01-20', hours: 40 }); // never paid
    for (const e of [J, K, L]) await s.c.patch(`/api/admin/employees/${e.id}`, { active: false }); // deactivated after MLK → J,K,L get holiday
    await s.pto(J.id, { kind: 'use', date: '2026-01-27', hours: 2.5, confirm: true }); // after deactivation, in range
    await s.pto(K.id, { kind: 'add', date: '2026-01-27', hours: 5 }); // add only
    const ts = (await s.c.get('/api/admin/reports/timesheet?start=2026-01-18&end=2026-01-31')).data;
    const a = ts.employees.find((e) => e.employee_code === 'A');
    assert.deepEqual([a.regular, a.overtime, a.holiday, a.pto, a.paid_total, a.total], [40, 4, 8, 16, 68, 44]);
    const w = a.weeks[0];
    assert.deepEqual([w.week_start, w.regular, w.overtime, w.holiday, w.pto], ['2026-01-18', 40, 4, 8, 16]);
    assert.deepEqual(w.days.map((d) => d.pto_hours), [0, 8, 0, 0, 0, 0, 8]);
    assert.equal(a.weeks[1].pto, 0);
    const j = ts.employees.find((e) => e.employee_code === 'J');
    assert.deepEqual([j.pto, j.holiday, j.paid_total], [2.5, 8, 10.5]);
    const x = await sheetRows(s, 'start=2026-01-18&end=2026-01-31');
    assert.deepEqual(x.head.slice(15), ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']);
    assert.deepEqual(x['Alpha, Al'].slice(15), [40, 4, 8, 16, 0, 68]);
    assert.deepEqual(x['Juliet, Ja'].slice(15), [0, 0, 8, 2.5, 0, 10.5]);
    assert.deepEqual([x['Alpha, Al'][2], x['Alpha, Al'][7]], [null, null], 'PTO-only days stay blank in day cells');
    assert.deepEqual(x.Total.slice(18), [16 + 2.5 + x['Kilo, Ki'][18] + x['Lima, Li'][18], 0, 68 + 10.5 + 8 + 8]);
    // A range after MLK: inactive K (add rows only) and L (nothing) are not included; J (use) is
    const ts2 = (await s.c.get('/api/admin/reports/timesheet?start=2026-01-25&end=2026-01-31')).data;
    assert.deepEqual(ts2.employees.map((e) => e.employee_code).sort(), ['A', 'J']);
    const x2 = await sheetRows(s, 'start=2026-01-25&end=2026-01-31');
    assert.deepEqual(Object.keys(x2).filter((k) => !['head', 'Total'].includes(k)), ['Alpha, Al', 'Juliet, Ja']);
    // range starting mid-week: PTO before the start in the same week is not counted
    const ts3 = (await s.c.get(`/api/admin/reports/timesheet?start=2026-01-20&end=2026-01-24&employee_id=${A.id}`)).data.employees[0];
    assert.equal(ts3.pto, 8);
    // CSV exports are gone
    assert.equal((await s.c.get('/api/admin/export/payroll.csv?start=2026-01-18&end=2026-01-31')).status, 404);
    // OT off: no Overtime column; paid_total = regular + holiday + pto
    await s.c.patch('/api/admin/settings', { ot_enabled: false });
    const off = (await s.c.get('/api/admin/reports/timesheet?start=2026-01-18&end=2026-01-31')).data.employees.find((e) => e.employee_code === 'A');
    assert.deepEqual([off.regular, off.overtime, off.holiday, off.pto, off.paid_total], [44, 0, 8, 16, 68]);
    const x3 = await sheetRows(s, 'start=2026-01-18&end=2026-01-31');
    assert.deepEqual(x3.head.slice(15), ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total']);
    assert.deepEqual(x3['Alpha, Al'].slice(15), [44, 8, 16, 0, 68]);
  } finally { await s.srv.stop(); }
});

test('qa3 timesheet: week_start_day=1, pay rules do not touch PTO, DST days', async () => {
  const s = await boot();
  try {
    assert.equal((await s.c.patch('/api/admin/settings', { week_start_day: 1 })).status, 200); // default pay rules on
    const D = await s.emp('Di', 'Delta', 'D');
    await s.at(local(2026, 3, 20, 9, 0)); // entries cannot be in the future
    assert.equal((await s.entry(D.id, [2026, 3, 2, 8, 20], [2026, 3, 2, 16, 55])).status, 201); // in 8:20 → 8:30 (start-of-day rule), out → 16:50 (grace), − 30 min lunch = 7h50m
    for (const d of ['2026-03-01', '2026-03-02', '2026-03-07', '2026-03-08', '2026-03-09', '2026-11-01']) {
      await s.pto(D.id, { kind: 'use', date: d, hours: d === '2026-03-02' ? 1.75 : 0.25, confirm: true });
    }
    const get = async (a, b) => (await s.c.get(`/api/admin/reports/timesheet?start=${a}&end=${b}&employee_id=${D.id}`)).data.employees[0];
    const e = await get('2026-03-02', '2026-03-10');
    assert.equal(e.pto, 2.5);
    assert.deepEqual([e.total, e.paid_total, e.weeks[0].days[0].hours, e.weeks[0].days[0].pto_hours], [7.83, 10.33, 7.83, 1.75]);
    assert.deepEqual(e.weeks.map((w) => [w.week_start, w.pto]), [['2026-03-02', 2.25], ['2026-03-09', 0.25]]);
    assert.deepEqual(e.weeks[0].days.map((d) => [d.date, d.pto_hours]).filter(([, h]) => h), [['2026-03-02', 1.75], ['2026-03-07', 0.25], ['2026-03-08', 0.25]]);
    const f = await get('2026-10-26', '2026-11-01');
    assert.deepEqual(f.weeks[0].days.map((d) => d.date), ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
    assert.equal(f.weeks[0].days[6].pto_hours, 0.25);
  } finally { await s.srv.stop(); }
});

test('qa3 audit rows, DELETE reason (body / query), deleted admin, auth on every PTO endpoint', async () => {
  const s = await boot();
  try {
    const E = await s.emp('Ed', 'Echo', 'E');
    const r = await s.pto(E.id, { kind: 'add', date: '2026-01-02', hours: 3, note: 'start', reason: 'opening balance' });
    const id = r.data.pto_entry.id;
    await s.patch(id, { hours: 4, reason: 'fix' });
    await s.c.del(`/api/admin/pto/${id}?reason=${encodeURIComponent('dup entry')}`);
    const items = (await s.audit(`&entity_id=${id}`)).items;
    assert.deepEqual(items.map((i) => [i.action, i.reason]), [['pto.delete', 'dup entry'], ['pto.update', 'fix'], ['pto.create', 'opening balance']]);
    assert.equal(items[2].before, null);
    assert.equal(items[2].after.hours, 3);
    assert.deepEqual([items[1].before.hours, items[1].after.hours], [3, 4]);
    assert.equal(items[0].after, null);
    assert.deepEqual([items[0].before.hours, items[0].before.note, items[0].before.kind], [4, 'start', 'add']);
    const b = (await s.pto(E.id, { kind: 'add', date: '2026-01-02', hours: 1 })).data.pto_entry;
    await s.c.del(`/api/admin/pto/${b.id}`, { reason: 'body reason' });
    assert.equal((await s.audit(`&entity_id=${b.id}`)).items[0].reason, 'body reason');
    // a 409 or 400 writes nothing
    const n = (await s.audit()).total;
    await s.pto(E.id, { kind: 'use', date: '2026-01-05', hours: 8 });
    await s.pto(E.id, { kind: 'use', date: '2026-01-05', hours: 25, confirm: true });
    assert.equal((await s.audit()).total, n);
    // entries by a deleted admin keep working with created_by_username null
    await s.c.post('/api/admin/admins', { username: 'temp', password: 'password123' });
    const t = s.srv.client();
    await t.post('/api/admin/login', { username: 'temp', password: 'password123' });
    const tr = (await t.post(`/api/admin/employees/${E.id}/pto`, { kind: 'add', date: '2026-01-02', hours: 2 })).data.pto_entry;
    assert.equal(tr.created_by_username, 'temp');
    const tid = (await s.c.get('/api/admin/admins')).data.admins.find((x) => x.username === 'temp').id;
    assert.equal((await s.c.del(`/api/admin/admins/${tid}`)).status, 204);
    assert.equal((await s.list(E.id)).entries.find((x) => x.id === tr.id).created_by_username, null);
    assert.equal((await s.patch(tr.id, { hours: 3 })).status, 200);
    // auth
    const anon = s.srv.client();
    const body = { kind: 'add', date: '2026-01-02', hours: 1 };
    for (const [m, u] of [['get', `/api/admin/employees/${E.id}/pto`], ['post', `/api/admin/employees/${E.id}/pto`], ['patch', `/api/admin/pto/${tr.id}`], ['del', `/api/admin/pto/${tr.id}`]]) {
      for (const cl of [anon, t]) { // never logged in / session of the deleted admin
        const x = m === 'get' ? await cl.get(u) : await cl[m](u, body);
        assert.equal(x.status, 401, `${m} ${u}`);
      }
    }
    assert.equal((await s.list(E.id)).balance, 3, 'nothing changed by unauthenticated calls');
    // kiosk never exposes balances
    assert.doesNotMatch(JSON.stringify((await s.c.get('/api/kiosk/status')).data), /pto/i);
  } finally { await s.srv.stop(); }
});
