// QA (independent): hours math — pay-rule boundaries, midnight/week/period splits, DST, OT at the threshold,
// period anchor vs week_start_day. Judged against docs/SPEC.md "Business rules" + API "Reporting semantics".
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { periodFor, weekStart } from '../src/lib/time.js';
import { summarize, entryHours, splitOvertime, hoursOnDate } from '../src/lib/hours.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

const E = (a, b) => ({ clock_in: a.toISOString(), clock_out: b ? b.toISOString() : null });
const hm = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

const RULES = { close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30, lunch_after_hours: 6, lunch_after_hours_friday: 7 };
const paidOn = (entries, d) => hoursOnDate(entries, d, RULES);

describe('pay rules: boundaries (Mon Nov 30 2026; Fri Dec 4)', () => {
  test('end of day: grace window is [close − grace, close); seconds count', () => {
    const out = (h, m, s = 0) => paidOn([E(local(2026, 11, 30, 12, 0), local(2026, 11, 30, h, m, s))], '2026-11-30');
    assert.equal(out(16, 49, 59), 4.83); // just before the window: unchanged (4h49m59s)
    assert.equal(out(16, 50, 0), 4.83); // window start: stays 16:50
    assert.equal(out(16, 59, 59), 4.83); // → 16:50
    assert.equal(out(17, 0, 0), 5); // closing: 17:00, as punched
    // At or after closing: paid as punched (2026-12-18; was capped at 17:00)
    assert.equal(out(17, 0, 30), 5.01); // 5h00m30s
    assert.equal(out(23, 59, 0), 11.48); // 11h59 > 6 h, no break → − 30
  });
  test('lunch: only when worked is MORE than lunch_after_hours (after end-of-day rounding)', () => {
    assert.equal(paidOn([E(local(2026, 11, 30, 8, 0), local(2026, 11, 30, 14, 0))], '2026-11-30'), 6); // exactly 6 h
    assert.equal(paidOn([E(local(2026, 11, 30, 8, 0), local(2026, 11, 30, 14, 1))], '2026-11-30'), 5.52); // 6h01 − 30
    // 10:50 → 16:55 = 6h05 raw, but 16:55 → 16:50 makes it exactly 6 h: no lunch
    assert.equal(paidOn([E(local(2026, 11, 30, 10, 50), local(2026, 11, 30, 16, 55))], '2026-11-30'), 6);
  });
  test('lunch: break ≥ lunch_minutes → nothing deducted; several gaps add up', () => {
    const day = (gaps) => {
      const es = [];
      let t = local(2026, 11, 30, 8, 0).getTime();
      for (const g of [...gaps, null]) {
        es.push(E(new Date(t), new Date(t + 2.5 * 3_600_000)));
        t += 2.5 * 3_600_000 + (g || 0) * 60_000;
      }
      return paidOn(es, '2026-11-30');
    };
    assert.equal(day([30, 0]), 7.5); // 7.5 h worked, 30 min break → no deduction
    assert.equal(day([10, 15]), 7.42); // 25 min break → 5 min deducted
    assert.equal(day([0, 0]), 7); // no break → 30 min
  });
  test('Friday: closes 14:30, lunch only over 7 h (2026-12-21; was no lunch rule: 9 and 7.33)', () => {
    assert.equal(paidOn([E(local(2026, 12, 4, 7, 0), local(2026, 12, 4, 16, 0))], '2026-12-04'), 8.5); // after 14:30: as punched, 9 h − 30
    assert.equal(paidOn([E(local(2026, 12, 4, 7, 0), local(2026, 12, 4, 14, 22))], '2026-12-04'), 6.83); // → 14:20 = 7h20 − 30
    assert.equal(paidOn([E(local(2026, 12, 4, 7, 30), local(2026, 12, 4, 14, 22))], '2026-12-04'), 6.83); // → 14:20 = 6h50: no lunch
  });
  test('entry.hours stays punched (rules are report-only)', () => {
    assert.equal(entryHours(E(local(2026, 11, 30, 8, 0), local(2026, 11, 30, 17, 12))), 9.2);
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

  test('fall-back night shift via API = 9 h − lunch, hours split into the two pay-period weeks', async () => {
    assert.equal((await add(iso(2026, 10, 31, 22, 0), iso(2026, 11, 1, 6, 0))).status, 201);
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-10-18&end=2026-10-31&employee_id=${emp.id}`)).data.employees[0];
    // Clipped to the period. Pay rules: ends on another date → not rounded; 9 h worked > 6 → 30 min lunch
    // comes off the clock-in date (Sat) → 2 − 0.5.
    assert.equal(t.total, 1.5);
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

  test('pay rules apply to the timesheet only; entry.hours and stored times untouched', async () => {
    const r = await add(iso(2026, 12, 7, 8, 7, 30), iso(2026, 12, 7, 16, 52, 29));
    assert.equal(r.status, 201);
    assert.equal(r.data.entry.hours, 8.75); // punched 8h44m59s
    assert.equal(r.data.entry.clock_out, iso(2026, 12, 7, 16, 52, 29));
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-12-07&end=2026-12-07&employee_id=${emp.id}`)).data;
    const day = t.employees[0].weeks[0].days[0];
    // 16:52:29 → 16:50 (8h42m30s), then 30 min lunch → 8h12m30s
    assert.deepEqual([day.punched_hours, day.hours, day.lunch_deducted_minutes], [8.75, 8.21, 30]);
    assert.equal(day.clock_out_rounded.to, iso(2026, 12, 7, 16, 50));
    assert.equal(t.employees[0].entries[0].paid_clock_out, iso(2026, 12, 7, 16, 50));
    assert.equal(t.employees[0].entries[0].clock_out, iso(2026, 12, 7, 16, 52, 29));
  });
});
