// Friday lunch rule (API "Pay rules" rule 2, user 2026-12-21): Fridays get the lunch rule only when the day's
// worked (paid) time is MORE than lunch_after_hours_friday (default 7 h); other days use lunch_after_hours.
// Before 2026-12-21 Fridays had no lunch rule. Pure, TZ=America/Chicago. Fri Dec 4 2026 / Thu Dec 3 / Mon Nov 30.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, hoursOnDate, payRules } from '../src/lib/hours.js';
import { defaultSettings } from '../src/lib/settings.js';

const RULES = payRules(defaultSettings()); // start rule on, close 17:00 / Fri 14:30, lunch 30 after 6 h / Fri 7 h
const L = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
let nextId = 1;
const at = (d) => (h1, m1, h2, m2) => ({ id: nextId++, clock_in: L(2026, 12, d, h1, m1), clock_out: L(2026, 12, d, h2, m2) });
const FRI = at(4), THU = at(3);
const MON = (h1, m1, h2, m2) => ({ id: nextId++, clock_in: L(2026, 11, 30, h1, m1), clock_out: L(2026, 11, 30, h2, m2) });
const day = (entries, date = '2026-12-04', rules = RULES) => {
  const d = summarize({ entries, start: date, end: date, rules }).weeks[0].days[0];
  return [d.hours, d.lunch_deducted_minutes];
};

test('payRules includes lunch_after_hours_friday (default 7)', () => {
  assert.equal(RULES.lunch_after_hours_friday, 7);
  assert.equal(payRules({ ...defaultSettings(), lunch_after_hours_friday: 9 }).lunch_after_hours_friday, 9);
});

test('normal Fridays untouched: 8:00–2:30 = 6.5, 8:30–2:30 = 6, 8:00–2:40 = 6h40, 8:00–2:26 → 2:20', () => {
  assert.deepEqual(day([FRI(8, 0, 14, 30)]), [6.5, 0]);
  assert.deepEqual(day([FRI(8, 30, 14, 30)]), [6, 0]);
  assert.deepEqual(day([FRI(8, 0, 14, 40)]), [6.67, 0]);
  assert.deepEqual(day([FRI(8, 0, 14, 26)]), [6.33, 0]);
});

test('Friday exactly 7:00 h → not deducted; 7:01 → 30 min deducted', () => {
  assert.deepEqual(day([FRI(8, 0, 15, 0)]), [7, 0]);
  assert.deepEqual(day([FRI(8, 0, 15, 1)]), [6.52, 30]); // 7h01 − 30 = 6h31
  // the threshold is on PAID time: 7:45 in → 8:00 (start rule), out 15:00 = 7 h paid (7h15 punched) → none
  assert.deepEqual(day([FRI(7, 45, 15, 0)]), [7, 0]);
});

test('Friday 8:30–5:00 no break (Christmas party) → 8.00 paid, 30 min deducted', () => {
  assert.deepEqual(day([FRI(8, 30, 17, 0)]), [8, 30]);
});

test('Friday 8:30–12:00 + 12:20–5:00 → 20 min break, 10 min deducted (8.00)', () => {
  assert.deepEqual(day([FRI(8, 30, 12, 0), FRI(12, 20, 17, 0)]), [8, 10]);
});

test('Friday with a break of 30 min or more → nothing deducted', () => {
  assert.deepEqual(day([FRI(8, 30, 12, 0), FRI(12, 30, 17, 0)]), [8, 0]);
  assert.deepEqual(day([FRI(8, 0, 12, 0), FRI(12, 45, 17, 30)]), [8.75, 0]);
});

test('Friday threshold setting: 6 → like other days; 0 → any worked time; 24 → never', () => {
  const r6 = { ...RULES, lunch_after_hours_friday: 6 };
  assert.deepEqual(day([FRI(8, 0, 14, 40)], '2026-12-04', r6), [6.17, 30]);
  assert.deepEqual(day([FRI(8, 0, 14, 30)], '2026-12-04', r6), [6, 30]);
  assert.deepEqual(day([FRI(8, 0, 14, 0)], '2026-12-04', r6), [6, 0]); // exactly 6 h
  // with 6 a Friday matches a Monday with the same punches (closing aside: 14:40 is before Monday's 16:50)
  assert.deepEqual(day([FRI(8, 0, 14, 40)], '2026-12-04', r6), day([MON(8, 0, 14, 40)], '2026-11-30'));
  assert.deepEqual(day([FRI(8, 0, 12, 0)], '2026-12-04', { ...RULES, lunch_after_hours_friday: 0 }), [3.5, 30]);
  const r24 = { ...RULES, lunch_after_hours_friday: 24 };
  assert.deepEqual(day([FRI(8, 30, 17, 0)], '2026-12-04', r24), [8.5, 0]);
  assert.deepEqual(day([FRI(8, 0, 23, 59)], '2026-12-04', r24), [15.98, 0]); // e.g. an auto clock-out
});

test('lunch_minutes 0 turns the rule off on Fridays too; lunch_minutes 45 → 45 − break', () => {
  assert.deepEqual(day([FRI(8, 30, 17, 0)], '2026-12-04', { ...RULES, lunch_minutes: 0 }), [8.5, 0]);
  assert.deepEqual(day([FRI(8, 30, 12, 0), FRI(12, 20, 17, 0)], '2026-12-04', { ...RULES, lunch_minutes: 45 }), [7.75, 25]); // 8h10 − 25
});

test('weekdays unchanged: lunch_after_hours (6) only, whatever the Friday threshold', () => {
  for (const fri of [0, 7, 24]) {
    const r = { ...RULES, lunch_after_hours_friday: fri };
    assert.deepEqual(day([MON(8, 0, 14, 40)], '2026-11-30', r), [6.17, 30], `fri=${fri}`);
    assert.deepEqual(day([MON(8, 0, 14, 0)], '2026-11-30', r), [6, 0], `fri=${fri}`);
    assert.deepEqual(day([THU(8, 30, 17, 0)], '2026-12-03', r), [8, 30], `fri=${fri}`);
  }
  // ...and lunch_after_hours does not touch Fridays
  assert.deepEqual(day([FRI(8, 30, 17, 0)], '2026-12-04', { ...RULES, lunch_after_hours: 24 }), [8, 30]);
  assert.deepEqual(day([FRI(8, 0, 14, 40)], '2026-12-04', { ...RULES, lunch_after_hours: 0 }), [6.67, 0]);
});

test('the day of week is the clock-in date (overnight shifts)', () => {
  // Thu 22:00 → Fri 05:00 = 7 h: a Thursday day (> 6) → 30 min off Thursday's 2 h
  let s = summarize({ entries: [THU(22, 0, 29, 0)], start: '2026-12-03', end: '2026-12-04', rules: RULES });
  assert.deepEqual(s.weeks[0].days.map((d) => [d.date, d.hours, d.lunch_deducted_minutes]), [['2026-12-03', 1.5, 30], ['2026-12-04', 5, 0]]);
  // Fri 22:00 → Sat 05:00 = 7 h: a Friday day, exactly 7 → nothing; Fri 20:00 → Sat 03:30 = 7.5 h → 30 off Friday's 4 h
  const fri = (h, m, h2, m2) => ({ id: nextId++, clock_in: L(2026, 12, 4, h, m), clock_out: L(2026, 12, 5, h2, m2) });
  s = summarize({ entries: [fri(22, 0, 5, 0)], start: '2026-12-04', end: '2026-12-05', rules: RULES });
  assert.deepEqual(s.weeks[0].days.map((d) => [d.hours, d.lunch_deducted_minutes]), [[2, 0], [5, 0]]);
  s = summarize({ entries: [fri(20, 0, 3, 30)], start: '2026-12-04', end: '2026-12-05', rules: RULES });
  assert.deepEqual(s.weeks[0].days.map((d) => [d.hours, d.lunch_deducted_minutes]), [[3.5, 30], [3.5, 0]]);
});

test('kiosk hours_today (hoursOnDate) reflects a Friday deduction', () => {
  assert.equal(hoursOnDate([FRI(8, 30, 17, 0)], '2026-12-04', RULES), 8);
  assert.equal(hoursOnDate([FRI(8, 30, 12, 0), FRI(12, 20, 17, 0)], '2026-12-04', RULES), 8);
  assert.equal(hoursOnDate([FRI(8, 0, 14, 30)], '2026-12-04', RULES), 6.5);
});
