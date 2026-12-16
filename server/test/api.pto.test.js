// P3.7 PTO bank: validation, warnings + confirm, PATCH/DELETE, balances, audit, timesheet + timesheet.xlsx PTO column, migration 004.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/index.js';
import { startServer, setupAdmin, local, iso, RULES_OFF, dayCore } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

let srv, c;
const E = {};
async function at(d) {
  srv.setTime(d);
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
}
const emp = async (first, last, code) => (await c.post('/api/admin/employees', { first_name: first, last_name: last, employee_code: code })).data.employee;
const off = (id) => c.patch(`/api/admin/employees/${id}`, { active: false });
const pto = (id, body) => c.post(`/api/admin/employees/${id}/pto`, body);
const patch = (id, body) => c.patch(`/api/admin/pto/${id}`, body);
const list = async (id) => (await c.get(`/api/admin/employees/${id}/pto`)).data;
const codes = (r) => r.data.warnings.map((w) => w.code);
const saved = (r, warn = []) => {
  assert.equal(r.status < 300, true, JSON.stringify(r.data));
  assert.deepEqual(codes(r), warn);
  return r.data;
};

const xlsx = async (q = 'start=2026-11-29&end=2026-12-12') => {
  const r = await c.get(`/api/admin/export/timesheet.xlsx?${q}`);
  assert.equal(r.status, 200);
  return readXlsx(r.data);
};
const cellOf = (x, name) => ([...x.cells].find(([, v]) => v.v === name) || [null])[0];
const rowOf = (x, name) => {
  const ref = cellOf(x, name);
  assert.ok(ref, name);
  return rowValues(x.cells, ref.replace(/^[A-Z]+/, ''));
};
// Total row (after n employee rows from row 5): every numeric column is a SUM with the column total cached.
function assertTotalRow(x, n) {
  const totalRow = 5 + n;
  const tot = rowValues(x.cells, totalRow);
  assert.equal(tot[0], 'Total');
  for (let i = 1; i < tot.length; i++) {
    let sum = 0;
    for (let r = 5; r < totalRow; r++) sum += rowValues(x.cells, r)[i] || 0;
    assert.equal(tot[i], Math.round(sum * 100) / 100, `column ${i}`);
  }
  const ptoCol = rowValues(x.cells, 4).indexOf('PTO');
  const letter = String.fromCharCode(65 + ptoCol);
  assert.equal(x.cells.get(`${letter}${totalRow}`).f, `SUM(${letter}5:${letter}${totalRow - 1})`);
}

before(async () => {
  srv = await startServer({ at: local(2026, 11, 20, 9, 0) });
  c = await setupAdmin(srv);
  await c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-11' }); // period Nov 29 – Dec 12
  await c.post('/api/admin/holidays', { date: '2026-11-26', name: 'Thanksgiving' });
  E.val = await emp('Val', 'Vance', 'V1');
  E.ann = await emp('Ann', 'Ames', 'A1');
  E.pat = await emp('Pat', 'Penn', 'P1');
  E.tim = await emp('Tim', 'Toms', 'T1');
  E.gone = await emp('Gus', 'Gone', 'G1');
  await at(local(2026, 11, 22, 9, 0));
  await off(E.gone.id); // deactivated before Thanksgiving → not paid it
  await at(local(2026, 12, 1, 9, 0));
  E.late = await emp('Lou', 'Late', 'L1'); // created after Thanksgiving
  E.ina = await emp('Ina', 'Idle', 'I1');
  E.zed = await emp('Zed', 'Zero', 'Z1');
  await off(E.ina.id);
  await off(E.zed.id);
});
after(() => srv.stop());

test('validation: INVALID_PTO + field; edges accepted; 24 h per day; 404/401', async () => {
  const D = '2026-12-07';
  const bad = [
    [{ date: D, hours: 8 }, 'kind'], [{ kind: 'USE', date: D, hours: 8 }, 'kind'],
    [{ kind: 'use', hours: 8 }, 'date'], [{ kind: 'use', date: '2026-02-30', hours: 8 }, 'date'],
    [{ kind: 'use', date: '12/07/2026', hours: 8 }, 'date'], [{ kind: 'use', date: '1999-12-31', hours: 8 }, 'date'],
    [{ kind: 'use', date: '2101-01-01', hours: 8 }, 'date'],
    ...[undefined, 0, 0.2, 24.25, -8, '8h', null, true, ''].map((h) => [{ kind: 'use', date: D, hours: h }, 'hours']),
    ...[0, '0', 0.3, 2000.25, -2000.25, '--1'].map((h) => [{ kind: 'add', date: D, hours: h }, 'hours']),
    [{ kind: 'add', date: D, hours: 1, note: 'x'.repeat(201) }, 'note'], [{ kind: 'add', date: D, hours: 1, note: 5 }, 'note'],
  ];
  for (const [body, field] of bad) {
    const r = await pto(E.val.id, { ...body, confirm: true });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_PTO', field], JSON.stringify(body));
  }
  assert.deepEqual((await list(E.val.id)).entries, []);

  let r = saved(await pto(E.val.id, { kind: 'add', date: '2000-01-01', hours: 2000, note: '   ' }));
  assert.deepEqual([r.pto_entry.note, r.pto_entry.hours, r.balance], [null, 2000, 2000]);
  r = saved(await pto(E.val.id, { kind: 'add', date: '2100-12-31', hours: '-2000' })); // balance 0, not < 0 → no warning
  assert.deepEqual([r.pto_entry.hours, r.balance], [-2000, 0]);
  r = saved(await pto(E.val.id, { kind: 'use', date: D, hours: '7.75', note: ` ${'n'.repeat(200)} `, confirm: true }), ['NEGATIVE_BALANCE']);
  assert.deepEqual([r.pto_entry.hours, r.pto_entry.note.length, r.balance], [7.75, 200, -7.75]);
  saved(await pto(E.val.id, { kind: 'use', date: D, hours: 16.25, confirm: true }), ['NEGATIVE_BALANCE', 'SAME_DAY']); // = 24
  r = await pto(E.val.id, { kind: 'use', date: D, hours: 0.25, confirm: true });
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_PTO', 'hours']);
  saved(await pto(E.val.id, { kind: 'add', date: D, hours: 24 })); // adds don't count toward the 24 h day limit

  for (const u of ['/api/admin/employees/9999/pto', '/api/admin/employees/abc/pto']) {
    assert.equal((await c.get(u)).status, 404);
    assert.equal((await c.post(u, { kind: 'add', date: D, hours: 1 })).data.error, 'NOT_FOUND');
  }
  assert.equal((await srv.client().get(`/api/admin/employees/${E.val.id}/pto`)).status, 401);
  assert.equal((await srv.client().post(`/api/admin/employees/${E.val.id}/pto`, { kind: 'add', date: D, hours: 1 })).status, 401);
});

test('warnings: each code, 409 saves nothing, confirm must be literally true', async () => {
  const id = E.ann.id;
  let r = await pto(id, { kind: 'use', date: '2026-12-02', hours: 8 });
  assert.deepEqual([r.status, r.data.error, codes(r)], [409, 'PTO_WARNINGS', ['NEGATIVE_BALANCE']]);
  assert.match(r.data.warnings[0].message, /-8/);
  assert.deepEqual(await list(id), { balance: 0, entries: [] });
  for (const confirm of ['true', 1, 'yes']) assert.equal((await pto(id, { kind: 'use', date: '2026-12-02', hours: 8, confirm })).status, 409);
  r = saved(await pto(id, { kind: 'use', date: '2026-12-02', hours: 8, confirm: true }), ['NEGATIVE_BALANCE']);
  assert.equal(r.balance, -8);
  assert.deepEqual({ ...r.pto_entry, id: 0 }, {
    id: 0, employee_id: id, kind: 'use', date: '2026-12-02', hours: 8, note: null, created_by_username: 'boss',
    created_at: srv.now().toISOString(), updated_at: srv.now().toISOString(),
  });

  assert.equal(saved(await pto(id, { kind: 'add', date: '2026-12-01', hours: 40 })).balance, 32);
  assert.equal(saved(await pto(id, { kind: 'add', date: '2026-12-01', hours: -4 })).balance, 28); // stays ≥ 0
  assert.deepEqual(codes(await pto(id, { kind: 'add', date: '2026-12-01', hours: -40 })), ['NEGATIVE_BALANCE']);

  // HOLIDAY: only when the employee is paid that holiday
  r = await pto(id, { kind: 'use', date: '2026-11-26', hours: 4 });
  assert.deepEqual([r.status, codes(r)], [409, ['HOLIDAY']]);
  assert.match(r.data.warnings[0].message, /Thanksgiving/);
  saved(await pto(id, { kind: 'use', date: '2026-11-26', hours: 4, confirm: true }), ['HOLIDAY']);
  assert.deepEqual(codes(await pto(E.late.id, { kind: 'use', date: '2026-11-26', hours: 4 })), ['NEGATIVE_BALANCE']);
  assert.deepEqual(codes(await pto(E.gone.id, { kind: 'use', date: '2026-11-26', hours: 4 })), ['NEGATIVE_BALANCE']);
  saved(await pto(E.gone.id, { kind: 'use', date: '2026-11-26', hours: 4, confirm: true }), ['NEGATIVE_BALANCE']); // inactive OK

  // WORKED: by clock-in local date (23:30 → 01:00 counts for Nov 24 only); soft-deleted entries ignored
  assert.equal((await c.post('/api/admin/entries', { employee_id: id, clock_in: iso(2026, 11, 24, 23, 30), clock_out: iso(2026, 11, 25, 1, 0), reason: 'seed' })).status, 201);
  const gone = (await c.post('/api/admin/entries', { employee_id: id, clock_in: iso(2026, 11, 23, 9), clock_out: iso(2026, 11, 23, 17), reason: 'seed' })).data.entry;
  assert.equal((await c.del(`/api/admin/entries/${gone.id}`, { reason: 'dup' })).status, 204);
  assert.deepEqual(codes(await pto(id, { kind: 'use', date: '2026-11-24', hours: 2 })), ['WORKED']);
  // PATCH re-checks HOLIDAY/WORKED/SAME_DAY only when date or hours change value
  const w = saved(await pto(id, { kind: 'use', date: '2026-11-24', hours: 2, confirm: true }), ['WORKED']).pto_entry;
  let p = saved(await patch(w.id, { note: 'flu' }));
  assert.deepEqual([p.pto_entry.note, p.warnings], ['flu', []]);
  saved(await patch(w.id, { date: '2026-11-24', hours: '2', note: 'flu, half day' })); // same date/hours → no warnings
  assert.deepEqual(codes(await patch(w.id, { hours: 2.5 })), ['WORKED']); // hours increase → re-checked
  p = saved(await patch(w.id, { hours: 1.5 })); // lowering hours on the same date never re-raises them
  assert.equal(p.pto_entry.hours, 1.5);
  // All values equal to current → full no-op: no write, no audit row, updated_at unchanged
  srv.advance(60_000);
  const auditN = (await c.get('/api/admin/audit?entity=pto')).data.total;
  p = saved(await patch(w.id, { date: '2026-11-24', hours: '1.50', note: '  flu, half day ', confirm: true, reason: 'noop' }));
  assert.deepEqual([p.pto_entry.updated_at, p.pto_entry.note], [p.pto_entry.created_at, 'flu, half day']);
  assert.equal((await c.get('/api/admin/audit?entity=pto')).data.total, auditN);
  assert.equal((await c.del(`/api/admin/pto/${w.id}`)).status, 204);
  assert.equal(saved(await pto(id, { kind: 'use', date: '2026-11-25', hours: 2 })).balance, 22);
  assert.equal(saved(await pto(id, { kind: 'use', date: '2026-11-23', hours: 3 })).balance, 19);

  // SAME_DAY, and every code at once in a fixed order
  assert.deepEqual(codes(await pto(id, { kind: 'use', date: '2026-12-02', hours: 2 })), ['SAME_DAY']);
  const hol = (await list(id)).entries.find((e) => e.date === '2026-11-26');
  saved(await patch(hol.id, { note: 'long weekend' })); // HOLIDAY not re-raised by a note-only edit
  r = await pto(id, { kind: 'use', date: '2026-11-26', hours: 20 });
  assert.deepEqual(codes(r), ['NEGATIVE_BALANCE', 'HOLIDAY', 'SAME_DAY']);
  await c.post('/api/admin/entries', { employee_id: id, clock_in: iso(2026, 11, 26, 9), clock_out: iso(2026, 11, 26, 10), reason: 'seed' });
  assert.deepEqual(codes(await pto(id, { kind: 'use', date: '2026-11-26', hours: 20 })), ['NEGATIVE_BALANCE', 'HOLIDAY', 'WORKED', 'SAME_DAY']);
  assert.equal((await list(id)).balance, 19);
});

test('balance: adds − uses over all dates (future rows count); list/detail pto_balance; sort order', async () => {
  const id = E.ann.id;
  saved(await pto(id, { kind: 'add', date: '2027-06-01', hours: 5, note: 'future grant' }));
  const { balance, entries } = await list(id);
  assert.equal(balance, 24);
  assert.deepEqual(entries.map((e) => [e.date, e.kind, e.hours]), [
    ['2027-06-01', 'add', 5], ['2026-12-02', 'use', 8], ['2026-12-01', 'add', -4], ['2026-12-01', 'add', 40],
    ['2026-11-26', 'use', 4], ['2026-11-25', 'use', 2], ['2026-11-23', 'use', 3],
  ]);
  assert.equal((await c.get(`/api/admin/employees/${id}`)).data.employee.pto_balance, 24);
  const all = (await c.get('/api/admin/employees')).data.employees;
  for (const e of all) assert.equal(e.pto_balance, (await list(e.id)).balance, e.first_name);
  const by = Object.fromEntries(all.map((e) => [e.employee_code, e.pto_balance]));
  assert.deepEqual([by.A1, by.V1, by.G1, by.Z1], [24, 0, -4, 0]);
  assert.equal((await c.get('/api/admin/employees?active=0')).data.employees.find((e) => e.id === E.gone.id).pto_balance, -4);
});

test('PATCH: kind locked, per-kind validation, warnings on the saved row, 24 h excludes self; DELETE; audit', async () => {
  const id = E.pat.id;
  const a1 = saved(await pto(id, { kind: 'add', date: '2026-12-01', hours: 10, reason: 'opening balance' })).pto_entry;
  const u1 = saved(await pto(id, { kind: 'use', date: '2026-12-09', hours: 4 })).pto_entry;
  let r = await patch(u1.id, { kind: 'add' });
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_PTO', 'kind']);
  r = saved(await patch(u1.id, { kind: 'use', note: '  dentist  ' })); // same kind is fine; SAME_DAY ignores itself
  assert.deepEqual([r.pto_entry.note, r.pto_entry.kind, r.balance], ['dentist', 'use', 6]);
  for (const [eid, body, field] of [[u1.id, { hours: 0 }, 'hours'], [u1.id, { hours: -2 }, 'hours'], [a1.id, { hours: 0 }, 'hours'],
    [a1.id, { date: '2026-13-01' }, 'date'], [a1.id, { note: 'x'.repeat(201) }, 'note']]) {
    r = await patch(eid, body);
    assert.deepEqual([r.status, r.data.field], [400, field], JSON.stringify(body));
  }
  r = await patch(a1.id, { hours: -5 });
  assert.deepEqual([r.status, codes(r)], [409, ['NEGATIVE_BALANCE']]);
  assert.equal(saved(await patch(a1.id, { hours: -5, confirm: true }), ['NEGATIVE_BALANCE']).balance, -9);
  assert.equal(saved(await patch(a1.id, { hours: 2 })).balance, -2); // raises the balance → no warning while still < 0
  assert.equal(saved(await patch(u1.id, { hours: 3 })).balance, -1);
  assert.deepEqual(codes(await patch(u1.id, { hours: 5 })), ['NEGATIVE_BALANCE']);
  assert.deepEqual(codes(await patch(u1.id, { date: '2026-11-26' })), ['HOLIDAY']);
  saved(await pto(id, { kind: 'use', date: '2026-12-10', hours: 8, confirm: true }), ['NEGATIVE_BALANCE']);
  r = saved(await patch(u1.id, { date: '2026-12-10', hours: 16, note: '', confirm: true, reason: 'moved' }), ['NEGATIVE_BALANCE', 'SAME_DAY']);
  assert.deepEqual([r.pto_entry.date, r.pto_entry.hours, r.pto_entry.note, r.balance], ['2026-12-10', 16, null, -22]);
  assert.equal((await patch(u1.id, { hours: 16.25, confirm: true })).data.field, 'hours');
  r = await patch(u1.id, {});
  assert.deepEqual([r.status, r.data.warnings, r.data.balance], [200, [], -22]);
  assert.equal((await patch(9999, { note: 'x' })).status, 404);

  assert.equal((await c.del(`/api/admin/pto/${a1.id}?reason=typo`)).status, 204); // no warnings check
  assert.equal((await list(id)).balance, -24);
  assert.equal((await c.del(`/api/admin/pto/${a1.id}`)).status, 404);
  assert.equal((await srv.client().del(`/api/admin/pto/${u1.id}`)).status, 401);

  const items = (await c.get('/api/admin/audit?entity=pto&limit=500')).data.items.filter((i) => [a1.id, u1.id].includes(i.entity_id));
  const acts = (eid) => items.filter((i) => i.entity_id === eid).map((i) => i.action).reverse();
  assert.deepEqual(acts(a1.id), ['pto.create', 'pto.update', 'pto.update', 'pto.delete']);
  assert.deepEqual(acts(u1.id), ['pto.create', 'pto.update', 'pto.update', 'pto.update']); // 409s and empty PATCH not audited
  const create = items.find((i) => i.action === 'pto.create' && i.entity_id === a1.id);
  assert.deepEqual([create.entity, create.reason, create.admin_username, create.before, create.after.hours], ['pto', 'opening balance', 'boss', null, 10]);
  const del = items.find((i) => i.action === 'pto.delete');
  assert.deepEqual([del.reason, del.before.hours, del.before.kind, del.after], ['typo', 2, 'add', null]);
  const moved = items.find((i) => i.reason === 'moved');
  assert.deepEqual([moved.before.date, moved.before.hours, moved.after.date, moved.after.hours], ['2026-12-09', 3, '2026-12-10', 16]);
});

test('timesheet + xlsx (OT on, rules off): PTO paid per day/week/period, not in OT; inactive with PTO use listed', async () => {
  await at(local(2026, 12, 14, 9, 0));
  assert.equal((await c.patch('/api/admin/settings', { ot_enabled: true, ...RULES_OFF })).status, 200);
  const t = E.tim.id;
  const work = (d, h0, h1) => c.post('/api/admin/entries', { employee_id: t, clock_in: iso(2026, d < 20 ? 12 : 11, d, h0), clock_out: iso(2026, d < 20 ? 12 : 11, d, h1), reason: 'seed' });
  for (const d of [30, 1, 2, 3]) assert.equal((await work(d, 7, 17)).status, 201); // 40 h Mon–Thu
  await work(5, 8, 10); // Sat 2 h → 42 worked
  saved(await pto(t, { kind: 'add', date: '2026-11-01', hours: 80 }));
  saved(await pto(t, { kind: 'use', date: '2026-12-04', hours: 8 }));
  saved(await pto(t, { kind: 'use', date: '2026-12-07', hours: 4 }));
  saved(await pto(t, { kind: 'use', date: '2026-12-07', hours: 4, confirm: true }), ['SAME_DAY']);
  saved(await pto(t, { kind: 'add', date: '2026-12-08', hours: 10 })); // adds are never paid
  saved(await pto(t, { kind: 'use', date: '2026-11-28', hours: 8 })); // outside range
  saved(await pto(t, { kind: 'use', date: '2026-12-13', hours: 8 })); // outside range
  saved(await pto(E.ina.id, { kind: 'use', date: '2026-12-09', hours: 8, confirm: true }), ['NEGATIVE_BALANCE']);
  saved(await pto(E.zed.id, { kind: 'add', date: '2026-12-09', hours: 8 }));

  const ts = (await c.get('/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12')).data;
  const by = Object.fromEntries(ts.employees.map((e) => [e.employee_code, e]));
  const tim = by.T1;
  assert.deepEqual([tim.regular, tim.overtime, tim.total, tim.holiday, tim.pto, tim.paid_total], [40, 2, 42, 0, 16, 58]);
  assert.deepEqual(tim.weeks.map((w) => [w.regular, w.overtime, w.pto]), [[40, 2, 8], [0, 0, 8]]);
  assert.deepEqual({ ...dayCore(tim.weeks[0].days[5]), pto_hours: tim.weeks[0].days[5].pto_hours }, { date: '2026-12-04', hours: 0, holiday_hours: 0, holiday_name: null, pto_hours: 8 });
  assert.deepEqual(tim.weeks[1].days.slice(1, 3).map((d) => [d.date, d.pto_hours]), [['2026-12-07', 8], ['2026-12-08', 0]]);
  assert.deepEqual([by.I1.total, by.I1.pto, by.I1.paid_total], [0, 8, 8]);
  assert.equal(by.Z1, undefined); // inactive, only an add in range
  assert.equal(by.G1, undefined); // inactive, PTO use outside range
  const one = (await c.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${E.ina.id}`)).data.employees;
  assert.deepEqual(one.map((e) => [e.employee_code, e.pto]), [['I1', 8]]);

  const x = await xlsx();
  const head = rowValues(x.cells, 4);
  assert.deepEqual([head[1], head[14], ...head.slice(15)], ['Sun 11/29', 'Sat 12/12', 'Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']);
  const timRow = rowOf(x, 'Toms, Tim');
  // Day cells stay worked hours: Mon 11/30 = 10, Fri 12/4 (PTO only) blank, Mon 12/7 (PTO only) blank
  assert.deepEqual([timRow[2], timRow[6], timRow[7], timRow[9]], [10, null, 2, null]);
  assert.deepEqual(timRow.slice(15), [40, 2, 0, 16, 0, 58]);
  assert.deepEqual(rowOf(x, 'Idle, Ina'), ['Idle, Ina', ...Array(14).fill(null), 0, 0, 0, 8, 0, 8]); // inactive, PTO only
  assert.deepEqual([cellOf(x, 'Zero, Zed'), cellOf(x, 'Gone, Gus')], [null, null]);
  assertTotalRow(x, ts.employees.length);
  assert.equal((await c.get('/api/admin/export/payroll.csv?start=2026-11-29&end=2026-12-12')).status, 404);
});

test('timesheet + xlsx (OT off, default pay rules): PTO untouched by rules; paid_total = regular + holiday + pto', async () => {
  await at(local(2026, 12, 14, 9, 0));
  const defaults = { close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30 };
  assert.equal((await c.patch('/api/admin/settings', { ot_enabled: false, ...defaults })).status, 200);
  const ts = (await c.get('/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12')).data;
  assert.equal(ts.ot_enabled, false);
  const tim = ts.employees.find((e) => e.employee_code === 'T1');
  // Mon–Thu 7:00–17:00 = 10 h − 30 min lunch = 9.5 (×4) + Sat 2 h = 40 worked; PTO 16 unchanged by the rules
  assert.deepEqual([tim.regular, tim.overtime, tim.total, tim.holiday, tim.pto, tim.paid_total], [40, 0, 40, 0, 16, 56]);
  assert.deepEqual(tim.weeks[0].days[1].lunch_deducted_minutes, 30);
  assert.deepEqual(tim.weeks.map((w) => [w.regular, w.overtime, w.pto]), [[40, 0, 8], [0, 0, 8]]);
  for (const e of ts.employees) assert.equal(e.paid_total, Math.round((e.regular + e.holiday + e.pto) * 100) / 100, e.name);
  const x = await xlsx();
  assert.deepEqual(rowValues(x.cells, 4).slice(15), ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total']);
  const timRow = rowOf(x, 'Toms, Tim');
  assert.deepEqual([timRow[2], timRow[6]], [9.5, null]);
  assert.deepEqual(timRow.slice(15), [40, 0, 16, 0, 56]);
  assert.deepEqual(rowOf(x, 'Idle, Ina').slice(15), [0, 0, 8, 0, 8]);
  assertTotalRow(x, ts.employees.length);
});

test('migration 004: pto_entries table, index, kind CHECK, employee FK', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  const cols = db.prepare('PRAGMA table_info(pto_entries)').all().map((x) => x.name);
  assert.deepEqual(cols, ['id', 'employee_id', 'kind', 'date', 'hours', 'note', 'created_by', 'created_at', 'updated_at']);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_pto_emp_date'").get());
  db.exec("INSERT INTO employees (id, first_name, last_name, active, created_at, updated_at) VALUES (1, 'a', 'b', 1, 't', 't')");
  assert.throws(() => db.exec("INSERT INTO pto_entries (employee_id, kind, date, hours, created_at, updated_at) VALUES (1, 'gift', '2026-01-01', 1, 't', 't')"), /CHECK/);
  assert.throws(() => db.exec("INSERT INTO pto_entries (employee_id, kind, date, hours, created_at, updated_at) VALUES (2, 'add', '2026-01-01', 1, 't', 't')"), /FOREIGN KEY/);
  db.close();
});
