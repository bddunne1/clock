// QA round 5 — vacation pay, black-box against docs/API.md "Vacation bank" (Paid, never OT; Excel timesheet).
// Timesheet vacation_hours / vacation / paid_total with OT on and off, inclusion of inactive and vacation-only
// employees, pay rules never touching vacation hours, range edges, timesheet.xlsx Vacation column + totals.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso, RULES_OFF } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

async function boot(at = local(2026, 1, 2, 9, 0)) {
  const srv = await startServer({ at });
  const s = { srv, c: await setupAdmin(srv) };
  s.at = async (d) => { srv.setTime(d); s.c = srv.client(); assert.equal((await s.c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200); };
  s.emp = async (first, last, code, extra = { hire_date: '2020-01-01', vacation_days_per_year: 20 }) =>
    (await s.c.post('/api/admin/employees', { first_name: first, last_name: last, employee_code: code, ...extra })).data.employee;
  s.vac = async (id, kind, date, days) => {
    const r = await s.c.post(`/api/admin/employees/${id}/vacation`, { kind, date, days, confirm: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.vacation_entry;
  };
  s.entry = async (employee_id, a, b) => {
    const r = await s.c.post('/api/admin/entries', { employee_id, clock_in: iso(...a), clock_out: b ? iso(...b) : null, reason: 'qa' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  };
  s.ts = async (q) => (await s.c.get(`/api/admin/reports/timesheet?${q}`)).data;
  return s;
}
async function sheetRows(s, q) {
  const r = await s.c.get(`/api/admin/export/timesheet.xlsx?${q}`);
  assert.equal(r.status, 200);
  const x = readXlsx(r.data);
  const out = { head: rowValues(x.cells, 4), cells: x.cells };
  for (let r2 = 5; x.cells.has(`A${r2}`); r2++) out[x.cells.get(`A${r2}`).v] = { row: r2, v: rowValues(x.cells, r2) };
  return out;
}

test('qa5 pay: vacation paid at 8 h/day, never in OT (OT on), paid_total, adjust never paid, inclusion rules', async () => {
  const s = await boot();
  try {
    await s.c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-04', ot_enabled: true, ...RULES_OFF });
    await s.c.post('/api/admin/holidays', { date: '2026-01-19', name: 'MLK' });
    const A = await s.emp('Al', 'Alpha', 'A');
    const B = await s.emp('Bo', 'Beta', 'B');
    const I = await s.emp('In', 'Idle', 'I');
    const K = await s.emp('Ki', 'Kilo', 'K');
    const V = await s.emp('Va', 'Vaca', 'V', {}); // no hire date, vacation only, active
    await s.at(local(2026, 1, 30, 12));
    for (const d of [20, 21, 22, 23]) await s.entry(A.id, [2026, 1, d, 7], [2026, 1, d, 18]); // 44 h worked
    await s.vac(A.id, 'use', '2026-01-19', 0.5); // on the holiday
    await s.vac(A.id, 'use', '2026-01-24', 1);
    await s.vac(A.id, 'use', '2026-01-17', 1); // before the range
    await s.vac(A.id, 'adjust', '2026-01-20', 5); // never paid
    await s.c.post(`/api/admin/employees/${A.id}/pto`, { kind: 'use', date: '2026-01-24', hours: 2, confirm: true });
    for (const d of [19, 20, 21, 22]) await s.entry(B.id, [2026, 1, d, 8], [2026, 1, d, 17, 30]); // 38 h
    await s.vac(B.id, 'use', '2026-01-23', 1); // 38 + 8 = 46 paid, but OT must stay 0
    await s.vac(B.id, 'use', '2026-01-26', 0.5);
    await s.vac(B.id, 'use', '2026-01-26', 0.5);
    for (const e of [I, K]) await s.c.patch(`/api/admin/employees/${e.id}`, { active: false });
    await s.vac(I.id, 'use', '2026-01-28', 0.5); // inactive, use in range
    await s.vac(K.id, 'adjust', '2026-01-28', 3); // inactive, adjust only
    await s.vac(V.id, 'use', '2026-01-29', 1);

    const ts = await s.ts('start=2026-01-18&end=2026-01-31');
    const by = Object.fromEntries(ts.employees.map((e) => [e.employee_code, e]));
    const a = by.A;
    assert.deepEqual([a.regular, a.overtime, a.total, a.holiday, a.pto, a.vacation, a.paid_total], [40, 4, 44, 8, 2, 12, 66]);
    assert.deepEqual([a.weeks[0].week_start, a.weeks[0].regular, a.weeks[0].overtime, a.weeks[0].vacation], ['2026-01-18', 40, 4, 12]);
    assert.deepEqual(a.weeks[0].days.map((d) => d.vacation_hours), [0, 4, 0, 0, 0, 0, 8]);
    assert.deepEqual(a.weeks[1].days.map((d) => d.vacation_hours), [0, 0, 0, 0, 0, 0, 0]);
    assert.equal(a.weeks[1].vacation, 0);
    const b = by.B;
    assert.deepEqual([b.regular, b.overtime, b.vacation, b.paid_total], [38, 0, 16, 8 + 38 + 16], 'vacation never pushes into OT');
    assert.deepEqual([b.weeks[0].overtime, b.weeks[0].vacation, b.weeks[1].vacation], [0, 8, 8]);
    assert.equal(b.weeks[1].days[1].vacation_hours, 8, 'two halves on one date = 8 h');
    assert.ok(by.I, 'inactive employee with vacation use in range is included');
    assert.deepEqual([by.I.vacation, by.I.paid_total], [4, 4 + by.I.holiday]);
    assert.ok(by.V, 'active vacation-only employee (no hire date) is included');
    assert.deepEqual([by.V.vacation, by.V.total, by.V.holiday, by.V.paid_total], [8, 0, 8, 16]); // + MLK
    // K has only an adjust row in range: included only because of the MLK holiday; a range after it excludes K
    const ts2 = await s.ts('start=2026-01-25&end=2026-01-31');
    assert.deepEqual(ts2.employees.map((e) => e.employee_code).sort(), ['A', 'B', 'I', 'V']);
    assert.equal(ts2.employees.find((e) => e.employee_code === 'A').vacation, 0);
    // range starting mid-week counts only vacation inside the range; employee filter
    const one = (await s.ts(`start=2026-01-20&end=2026-01-24&employee_id=${A.id}`)).employees;
    assert.equal(one.length, 1);
    assert.equal(one[0].vacation, 8);
    // per-employee figures add up
    for (const e of ts.employees) {
      assert.equal(e.vacation, e.weeks.reduce((n, w) => n + w.vacation, 0), e.employee_code);
      for (const w of e.weeks) assert.equal(w.vacation, w.days.reduce((n, d) => n + d.vacation_hours, 0));
      assert.equal(Math.round((e.regular + e.overtime + e.holiday + e.pto + e.vacation) * 100) / 100, e.paid_total, e.employee_code);
    }

    // xlsx (OT on): ... Regular, Overtime, Holiday, PTO, Vacation, Total
    const x = await sheetRows(s, 'start=2026-01-18&end=2026-01-31');
    assert.deepEqual(x.head.slice(15), ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']);
    assert.deepEqual(x['Alpha, Al'].v.slice(15), [40, 4, 8, 2, 12, 66]);
    assert.deepEqual(x['Beta, Bo'].v.slice(15), [38, 0, 8, 0, 16, 62]);
    assert.deepEqual(x['Vaca, Va'].v.slice(15), [0, 0, 8, 0, 8, 16]);
    assert.equal(x['Kilo, Ki'].v[19], 0, 'Vacation 0, not blank');
    assert.equal(x['Alpha, Al'].v[7], null, 'vacation-only Saturday: day cell stays worked hours (blank)');
    const names = Object.keys(x).filter((k) => !['head', 'cells', 'Total'].includes(k));
    const sum = names.reduce((n, k) => n + (x[k].v[19] || 0), 0);
    assert.equal(x.Total.v[19], sum);
    assert.equal(x.Total.v[20], names.reduce((n, k) => n + x[k].v[20], 0));
    const r5 = x['Alpha, Al'].row;
    assert.equal(x.cells.get(`T${r5}`).s, x.cells.get(`S${r5}`).s, 'Vacation cells use the same number style as PTO');
    assert.equal(x.cells.get(`T4`).s, x.cells.get(`S4`).s, 'Vacation header styled like PTO');
    const tcell = x.cells.get(`T${x.Total.row}`);
    assert.ok(tcell.f && /SUM\(T5:T\d+\)/i.test(tcell.f), `Total row Vacation is a SUM formula: ${tcell.f}`);

    // OT off: paid_total = regular + holiday + pto + vacation; xlsx Worked, Holiday, PTO, Vacation, Total
    await s.c.patch('/api/admin/settings', { ot_enabled: false });
    const off = (await s.ts('start=2026-01-18&end=2026-01-31')).employees.find((e) => e.employee_code === 'A');
    assert.deepEqual([off.regular, off.overtime, off.vacation, off.paid_total], [44, 0, 12, 66]);
    const x2 = await sheetRows(s, 'start=2026-01-18&end=2026-01-31');
    assert.deepEqual(x2.head.slice(15), ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total']);
    assert.deepEqual(x2['Alpha, Al'].v.slice(15), [44, 8, 2, 12, 66]);
    // deleting a use row removes its pay
    const row = (await s.c.get(`/api/admin/employees/${V.id}/vacation`)).data.entries[0];
    await s.c.del(`/api/admin/vacation/${row.id}`);
    assert.equal((await s.ts('start=2026-01-25&end=2026-01-31')).employees.find((e) => e.employee_code === 'V').vacation, 0);
  } finally { await s.srv.stop(); }
});

test('qa5 pay rules never change vacation hours (default rules: start-of-day, closing, lunch, Friday)', async () => {
  const s = await boot();
  try {
    await s.c.patch('/api/admin/settings', { pay_period_anchor: '2026-01-04' }); // default pay rules on, OT off
    const P = await s.emp('Pa', 'Pay', 'P');
    await s.at(local(2026, 1, 30, 12));
    await s.entry(P.id, [2026, 1, 19, 8, 20], [2026, 1, 19, 11, 0]); // Mon: start rule → 8:30; 2.5 h worked; + half day
    await s.vac(P.id, 'use', '2026-01-19', 0.5);
    await s.entry(P.id, [2026, 1, 20, 7, 0], [2026, 1, 20, 16, 55]); // Tue: 8:00 → 16:50 = 8.83 − 0.5 lunch = 8.33
    await s.vac(P.id, 'use', '2026-01-21', 1); // Wed vacation only
    await s.entry(P.id, [2026, 1, 23, 8, 0], [2026, 1, 23, 14, 25]); // Fri: → 14:20 = 6.33 (≤ 7 h: no Friday lunch)
    await s.vac(P.id, 'use', '2026-01-23', 0.5);
    const e = (await s.ts(`start=2026-01-18&end=2026-01-24&employee_id=${P.id}`)).employees[0];
    const d = Object.fromEntries(e.weeks[0].days.map((x) => [x.date, x]));
    assert.deepEqual([d['2026-01-19'].hours, d['2026-01-19'].vacation_hours, d['2026-01-19'].lunch_deducted_minutes || 0], [2.5, 4, 0],
      'Mon: 2.5 h worked + 4 h vacation = 6.5 h — vacation must not trigger the lunch deduction');
    assert.deepEqual([d['2026-01-20'].hours, d['2026-01-20'].vacation_hours], [8.33, 0]);
    assert.deepEqual([d['2026-01-21'].hours, d['2026-01-21'].vacation_hours], [0, 8]);
    assert.deepEqual([d['2026-01-23'].hours, d['2026-01-23'].vacation_hours], [6.33, 4]);
    assert.deepEqual([e.vacation, e.total, e.paid_total], [16, 17.17, 33.17]);
  } finally { await s.srv.stop(); }
});

test('qa5 pay: DST weeks and week_start_day=1 keep vacation on the right date', async () => {
  const s = await boot(local(2026, 3, 1, 9));
  try {
    await s.c.patch('/api/admin/settings', { week_start_day: 1, ...RULES_OFF });
    const D = await s.emp('Di', 'Delta', 'D');
    for (const day of ['2026-03-07', '2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02']) await s.vac(D.id, 'use', day, 0.5);
    const e = (await s.ts(`start=2026-03-02&end=2026-03-15&employee_id=${D.id}`)).employees[0];
    assert.deepEqual(e.weeks.map((w) => [w.week_start, w.vacation]), [['2026-03-02', 8], ['2026-03-09', 4]]);
    const f = (await s.ts(`start=2026-10-26&end=2026-11-08&employee_id=${D.id}`)).employees[0];
    assert.deepEqual(f.weeks.map((w) => w.days.filter((x) => x.vacation_hours).map((x) => x.date)), [['2026-11-01'], ['2026-11-02']]);
  } finally { await s.srv.stop(); }
});

test('qa5 kiosk unchanged: no vacation data in kiosk status or punch responses', async () => {
  const s = await boot(local(2026, 1, 5, 8));
  try {
    const K = await s.emp('Ki', 'Osk', 'K');
    await s.c.patch(`/api/admin/employees/${K.id}`, { pin: '4321' });
    await s.vac(K.id, 'use', '2026-01-05', 0.5);
    const kiosk = s.srv.client();
    const st = await kiosk.get('/api/kiosk/status');
    const pu = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '4321' });
    assert.equal(st.status, 200);
    assert.equal(pu.status, 200, JSON.stringify(pu.data));
    assert.doesNotMatch(JSON.stringify(st.data) + JSON.stringify(pu.data), /vacation|hire/i);
  } finally { await s.srv.stop(); }
});
