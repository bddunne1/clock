// Holiday step of lib/hours.js summarize + eligibility (API "Holidays"). Pure, TZ=America/Chicago.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, holidayEligible, eligibleHolidays } from '../src/lib/hours.js';
import { dayCore } from './helpers/server.js';

const L = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
const E = (a, b) => ({ clock_in: a, clock_out: b });
// Mon–Fri Nov 2026 shifts starting on the given day (Sun-start weeks).
const days = (list, hours, y = 2026, mo = 11) => list.map((d) => E(L(y, mo, d, 8), L(y, mo, d, 8 + hours)));
const THANKS = { date: '2026-11-26', name: 'Thanksgiving', hours: 8 };
const opts = { start: '2026-11-22', end: '2026-11-28', weekStartDay: 0, threshold: 40 };

test('40 h worked in a holiday week → 40 reg, 0 OT, + 8 holiday; paid_total 48', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 27], 10), holidays: [THANKS] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.holiday, s.paid_total], [40, 0, 40, 8, 48]);
  const w = s.weeks[0];
  assert.deepEqual([w.regular, w.overtime, w.total, w.holiday], [40, 0, 40, 8]);
  assert.deepEqual(dayCore(w.days[4]), { date: '2026-11-26', hours: 0, holiday_hours: 8, holiday_name: 'Thanksgiving' });
  assert.deepEqual(dayCore(w.days[3]), { date: '2026-11-25', hours: 10, holiday_hours: 0, holiday_name: null });
  assert.deepEqual(w.days.map((d) => d.pto_hours), [0, 0, 0, 0, 0, 0, 0]);
});

test('36 h worked + 8 h holiday (44 paid) → 0 OT: holiday never counts toward the threshold', () => {
  const s = summarize({ ...opts, entries: [...days([23, 24, 25], 10), ...days([27], 6)], holidays: [THANKS] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.holiday, s.paid_total], [36, 0, 36, 8, 44]);
});

test('worked hours on the holiday count normally (no premium), OT only on worked > threshold', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 26, 27], 9), holidays: [THANKS] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.holiday, s.paid_total], [40, 5, 45, 8, 53]);
  assert.deepEqual(dayCore(s.weeks[0].days[4]), { date: '2026-11-26', hours: 9, holiday_hours: 8, holiday_name: 'Thanksgiving' });
});

test('holiday on a period boundary: start and end dates included, outside dates clipped', () => {
  const hs = [
    { date: '2026-11-14', name: 'Before', hours: 8 },
    { date: '2026-11-15', name: 'First day', hours: 4 },
    { date: '2026-11-28', name: 'Last day', hours: 7.5 },
    { date: '2026-11-29', name: 'After', hours: 8 },
  ];
  const s = summarize({ entries: [], start: '2026-11-15', end: '2026-11-28', weekStartDay: 0, threshold: 40, holidays: hs });
  assert.deepEqual(s.weeks.map((w) => w.holiday), [4, 7.5]);
  assert.equal(s.weeks[0].days[0].holiday_name, 'First day');
  assert.equal(s.weeks[1].days[6].holiday_name, 'Last day');
  assert.deepEqual([s.holiday, s.paid_total], [11.5, 11.5]);
  // Mid-week range start: partial week still gets the holiday
  const p = summarize({ entries: [], start: '2026-11-28', end: '2026-11-29', weekStartDay: 0, threshold: 40, holidays: hs });
  assert.deepEqual(p.weeks.map((w) => [w.week_start, w.holiday]), [['2026-11-22', 7.5], ['2026-11-29', 8]]);
});

test('DST-day holidays pay their configured hours (not 23/25-hour days)', () => {
  const spring = { date: '2026-03-08', name: 'Spring', hours: 8 };
  const fall = { date: '2026-11-01', name: 'Fall', hours: 8 };
  // Worked across the spring-forward gap: 00:00–08:00 wall clock = 7 real hours
  const s = summarize({ entries: [E(L(2026, 3, 8, 0), L(2026, 3, 8, 8))], start: '2026-03-08', end: '2026-03-14', holidays: [spring] });
  assert.deepEqual(dayCore(s.weeks[0].days[0]), { date: '2026-03-08', hours: 7, holiday_hours: 8, holiday_name: 'Spring' });
  assert.deepEqual([s.total, s.holiday, s.paid_total], [7, 8, 15]);
  const f = summarize({ entries: [E(L(2026, 11, 1, 0), L(2026, 11, 1, 8))], start: '2026-11-01', end: '2026-11-07', holidays: [fall] });
  assert.deepEqual(dayCore(f.weeks[0].days[0]), { date: '2026-11-01', hours: 9, holiday_hours: 8, holiday_name: 'Fall' });
});

test('no holidays → holiday 0 and paid_total = total', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 26, 27], 9) });
  assert.deepEqual([s.total, s.holiday, s.paid_total], [45, 0, 45]);
});

test('holidayEligible: created on/before, active that day (local dates)', () => {
  const d = '2026-11-26';
  assert.equal(holidayEligible(d, { created_at: L(2026, 11, 26, 23, 30), active: true }), true); // same local day (UTC next day)
  assert.equal(holidayEligible(d, { created_at: L(2026, 11, 27, 0, 30), active: true }), false); // created after
  assert.equal(holidayEligible(d, { created_at: L(2026, 1, 1), active: false, deactivated_at: L(2026, 11, 27, 0, 0) }), true);
  assert.equal(holidayEligible(d, { created_at: L(2026, 1, 1), active: false, deactivated_at: L(2026, 11, 26, 23, 59) }), false); // deactivated that day
  assert.equal(holidayEligible(d, { created_at: L(2026, 1, 1), active: false, deactivated_at: L(2026, 11, 20) }), false);
  assert.equal(holidayEligible(d, { created_at: L(2026, 1, 1), active: false, deactivated_at: null }), false);
  assert.equal(holidayEligible(d, { created_at: L(2026, 1, 1), active: 1, deactivated_at: null }), true);
  const list = [{ date: '2026-07-03', name: 'J', hours: 8 }, THANKS, { date: '2026-12-25', name: 'X', hours: 8 }];
  const emp = { created_at: L(2026, 8, 1), active: false, deactivated_at: L(2026, 12, 1) };
  assert.deepEqual(eligibleHolidays(list, emp).map((h) => h.name), ['Thanksgiving']);
});
