// QA (independent): hours math — rounding ties, midnight/week/period splits, DST, OT at the threshold,
// period anchor vs week_start_day. Judged against docs/SPEC.md "Business rules" + API "Reporting semantics".
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { roundToMinutes, periodFor, weekStart } from '../src/lib/time.js';
import { summarize, entryHours, splitOvertime } from '../src/lib/hours.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

const E = (a, b) => ({ clock_in: a.toISOString(), clock_out: b ? b.toISOString() : null });
const hm = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

describe('rounding (nearest N, ties up, local wall clock)', () => {
  test('exact ties round up for 5/6/15', () => {
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 7, 30), 15)), '8:15:00');
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 7, 29), 15)), '8:00:00');
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 2, 30), 5)), '8:05:00');
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 3, 0), 6)), '8:06:00');
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 2, 59), 6)), '8:00:00');
  });
  test('6-minute grid is anchored to the hour (tenths of an hour)', () => {
    // 8:57 → 9:00 (nearest tenth), not some UTC-epoch-anchored grid
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 57, 0), 6)), '9:00:00');
    assert.equal(hm(roundToMinutes(local(2026, 11, 30, 8, 56, 59), 6)), '8:54:00');
  });
  test('rounding across midnight moves the time to the next day', () => {
    const r = roundToMinutes(local(2026, 11, 29, 23, 53), 15);
    assert.equal(r.getTime(), local(2026, 11, 30, 0, 0).getTime());
  });
  test('rounding in the fall-back repeated hour keeps the correct instant', () => {
    // 2026-11-01 01:07 CST (second 1 AM) = 07:07Z → 01:00 CST = 07:00Z
    const d = new Date('2026-11-01T07:07:00Z');
    assert.equal(roundToMinutes(d, 15).toISOString(), '2026-11-01T07:00:00.000Z');
    // 01:53 CDT (first 1 AM) = 06:53Z → 02:00 CDT == 01:00 CST = 07:00Z
    assert.equal(roundToMinutes(new Date('2026-11-01T06:53:00Z'), 15).toISOString(), '2026-11-01T07:00:00.000Z');
  });
  test('raw duration under the step: 8:07 → 8:08 with 15 min rounding', () => {
    assert.equal(entryHours(E(local(2026, 11, 30, 8, 7), local(2026, 11, 30, 8, 8)), 15), 0.25);
    assert.equal(entryHours(E(local(2026, 11, 30, 8, 1), local(2026, 11, 30, 8, 2)), 15), 0);
  });
});

describe('DST shifts', () => {
  test('fall-back overnight shift = 9 real hours, split 2 / 7 across days and weeks (Sun start)', () => {
    // Sat Oct 31 22:00 CDT → Sun Nov 1 06:00 CST
    const e = E(local(2026, 10, 31, 22, 0), local(2026, 11, 1, 6, 0));
    assert.equal(entryHours(e), 9);
    const s = summarize({ entries: [e], start: '2026-10-25', end: '2026-11-07', weekStartDay: 0 });
    assert.equal(s.total, 9);
    assert.equal(s.weeks[0].total, 2);
    assert.equal(s.weeks[1].total, 7);
    assert.equal(s.weeks[0].days.at(-1).date, '2026-10-31');
    assert.equal(s.weeks[0].days.at(-1).hours, 2);
    assert.equal(s.weeks[1].days[0].date, '2026-11-01');
    assert.equal(s.weeks[1].days[0].hours, 7);
  });
  test('spring-forward overnight shift = 7 real hours', () => {
    const e = E(local(2026, 3, 7, 22, 0), local(2026, 3, 8, 6, 0));
    assert.equal(entryHours(e), 7);
    const s = summarize({ entries: [e], start: '2026-03-01', end: '2026-03-14', weekStartDay: 0 });
    assert.equal(s.weeks[0].total, 2);
    assert.equal(s.weeks[1].total, 5);
  });
  test('day shift on DST days is ordinary length', () => {
    assert.equal(entryHours(E(local(2026, 3, 8, 8, 0), local(2026, 3, 8, 17, 0))), 9);
    assert.equal(entryHours(E(local(2026, 11, 1, 8, 0), local(2026, 11, 1, 17, 0))), 9);
  });
});

describe('weekly OT', () => {
  test('exactly 40 h → 40 regular / 0 OT; 40 h + 1 min → 0.02 OT', () => {
    // Mon Nov 30 … Fri Dec 4: 5 × 8 h (week starts Sun Nov 29)
    const week = [30, 1, 2, 3, 4].map((d, i) => E(local(2026, i ? 12 : 11, d, 9, 0), local(2026, i ? 12 : 11, d, 17, 0)));
    let s = summarize({ entries: week, start: '2026-11-29', end: '2026-12-05', threshold: 40 });
    assert.deepEqual([s.regular, s.overtime, s.total], [40, 0, 40]);
    week.push(E(local(2026, 12, 5, 9, 0), local(2026, 12, 5, 9, 1)));
    s = summarize({ entries: week, start: '2026-11-29', end: '2026-12-05', threshold: 40 });
    assert.deepEqual([s.regular, s.overtime, s.total], [40, 0.02, 40.02]);
  });
  test('OT is per week, not per period (35 + 45 → 75 reg / 5 OT)', () => {
    const entries = [];
    for (const d of [1, 2, 3, 4, 5]) entries.push(E(local(2026, 11, d, 8, 0), local(2026, 11, d, 15, 0))); // 35
    for (const d of [8, 9, 10, 11, 12]) entries.push(E(local(2026, 11, d, 8, 0), local(2026, 11, d, 17, 0))); // 45
    const s = summarize({ entries, start: '2026-11-01', end: '2026-11-14', threshold: 40 });
    assert.deepEqual([s.regular, s.overtime, s.total], [75, 5, 80]);
  });
  test('shift crossing the week boundary: hours go to the week they were worked in', () => {
    // 36 h Mon–Fri + Sat 20:00 → Sun 08:00 (12 h: 4 Sat, 8 Sun of next week)
    const entries = [1, 2, 3, 4].map((d) => E(local(2026, 11, d + 1, 8, 0), local(2026, 11, d + 1, 17, 0)));
    entries.push(E(local(2026, 11, 7, 20, 0), local(2026, 11, 8, 8, 0)));
    const s = summarize({ entries, start: '2026-11-01', end: '2026-11-14', threshold: 40 });
    assert.deepEqual([s.weeks[0].total, s.weeks[0].overtime], [40, 0]);
    assert.deepEqual([s.weeks[1].total, s.weeks[1].overtime], [8, 0]);
  });
  test('splitOvertime float noise', () => {
    assert.deepEqual(splitOvertime(40.000000001, 40), { regular: 40, overtime: 0, total: 40 });
  });
});

describe('periods + anchor', () => {
  test('periodFor before the anchor (negative offsets)', () => {
    assert.deepEqual(periodFor('2026-11-28', '2026-11-29'), { start: '2026-11-15', end: '2026-11-28' });
    assert.deepEqual(periodFor('2026-11-29', '2026-11-29'), { start: '2026-11-29', end: '2026-12-12' });
    assert.deepEqual(periodFor('2026-12-13', '2026-11-29'), { start: '2026-12-13', end: '2026-12-26' });
  });
  test('weekStart for every week_start_day', () => {
    for (let w = 0; w < 7; w++) {
      const ws = weekStart('2026-11-30', w); // Monday
      assert.equal(new Date(`${ws}T12:00:00Z`).getUTCDay(), w);
    }
  });
});

describe('timesheet API: lunch, midnight, DST, anchor changes', () => {
  let srv, admin, emp;
  before(async () => {
    srv = await startServer({ at: local(2026, 12, 20, 9, 0) });
    admin = await setupAdmin(srv);
    emp = (await admin.post('/api/admin/employees', { first_name: 'Lin', last_name: 'Ho', employee_code: 'E1' })).data.employee;
    await admin.patch('/api/admin/settings', { pay_period_anchor: '2026-10-18' });
  });
  after(() => srv.stop());

  const add = (a, b) => admin.post('/api/admin/entries', { employee_id: emp.id, clock_in: a, clock_out: b, reason: 'qa' });

  test('lunch out/in on the same day totals both entries', async () => {
    assert.equal((await add(iso(2026, 11, 30, 8, 0), iso(2026, 11, 30, 12, 0))).status, 201);
    assert.equal((await add(iso(2026, 11, 30, 12, 30), iso(2026, 11, 30, 17, 0))).status, 201);
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${emp.id}`)).data;
    const e = t.employees[0];
    assert.equal(e.total, 8.5);
    assert.equal(e.weeks[0].days.find((d) => d.date === '2026-11-30').hours, 8.5);
    assert.equal(e.entries.length, 2);
  });

  test('fall-back night shift via API = 9 h, hours split into the two pay-period weeks', async () => {
    assert.equal((await add(iso(2026, 10, 31, 22, 0), iso(2026, 11, 1, 6, 0))).status, 201);
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-10-18&end=2026-10-31&employee_id=${emp.id}`)).data.employees[0];
    assert.equal(t.total, 2); // clipped to the period
    const t2 = (await admin.get(`/api/admin/reports/timesheet?start=2026-11-01&end=2026-11-14&employee_id=${emp.id}`)).data.employees[0];
    assert.equal(t2.total, 7);
    // Entry list shows it in the period where it started only
    assert.equal(t.entries.length, 1);
    assert.equal(t2.entries.length, 0);
  });

  test('changing week_start_day moves the anchor back; periods/weeks follow; mismatched anchor → 400', async () => {
    let r = await admin.patch('/api/admin/settings', { week_start_day: 1 });
    assert.equal(r.status, 200);
    assert.equal(r.data.settings.pay_period_anchor, '2026-10-12'); // Monday on/before Sun Oct 18
    const periods = (await admin.get('/api/admin/periods?count=3')).data.periods;
    for (const p of periods) assert.equal(new Date(`${p.start}T12:00:00Z`).getUTCDay(), 1);
    assert.ok(periods[0].current);
    assert.ok(periods[0].start <= '2026-12-20' && periods[0].end >= '2026-12-20');
    const t = (await admin.get(`/api/admin/reports/timesheet?start=${periods[0].start}&end=${periods[0].end}&employee_id=${emp.id}`)).data;
    assert.equal(new Date(`${t.employees[0].weeks[0].week_start}T12:00:00Z`).getUTCDay(), 1);
    r = await admin.patch('/api/admin/settings', { pay_period_anchor: '2026-11-29' });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'INVALID_SETTING');
    assert.equal(r.data.field, 'pay_period_anchor');
    r = await admin.patch('/api/admin/settings', { week_start_day: 0, pay_period_anchor: '2026-11-29' });
    assert.equal(r.status, 200);
  });

  test('rounding applies to entry.hours and timesheet; raw times untouched', async () => {
    await admin.patch('/api/admin/settings', { rounding_minutes: 15 });
    const r = await add(iso(2026, 12, 7, 8, 7, 30), iso(2026, 12, 7, 16, 52, 29));
    assert.equal(r.status, 201);
    assert.equal(r.data.entry.hours, 8.5); // 8:15 → 16:45
    assert.equal(r.data.entry.clock_in, iso(2026, 12, 7, 8, 7, 30));
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-12-06&end=2026-12-06&employee_id=${emp.id}`)).data;
    assert.equal(t.rounding_minutes, 15);
    await admin.patch('/api/admin/settings', { rounding_minutes: 0 });
  });
});
