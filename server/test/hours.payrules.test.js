// Pay rules (API "Pay rules + Excel timesheet", 2026-12-02): end-of-day rounding of the day's last
// clock-out (only [close − grace, close) → close − grace; at or after closing paid as punched since
// 2026-12-18), then lunch deduction on days over lunch_after_hours (Fridays: over lunch_after_hours_friday,
// since 2026-12-21; before that Fridays had no lunch rule). Pure, TZ=America/Chicago.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPayRules, summarize, hoursOnDate, payRules } from '../src/lib/hours.js';
import { defaultSettings } from '../src/lib/settings.js';

const RULES = payRules(defaultSettings()); // 17:00 / Fri 14:30, grace 10, lunch 30 after 6 h (Fri 7 h)
const L = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).toISOString();
let nextId = 1;
const E = (a, b) => ({ id: nextId++, clock_in: a, clock_out: b });
// Mon Nov 30 2026 / Fri Dec 4 2026 helpers: [h, m] pairs → entry
const MON = (h1, m1, h2, m2) => E(L(2026, 11, 30, h1, m1), h2 === null ? null : L(2026, 11, 30, h2, m2));
const day = (entries, date = '2026-11-30', rules = RULES) => {
  const s = summarize({ entries, start: date, end: date, rules });
  return { ...s.weeks[0].days[0], paidOut: s.paidOut };
};

test('defaults are the documented rules', () => {
  assert.deepEqual(RULES, {
    close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30, lunch_after_hours: 6,
    lunch_after_hours_friday: 7, start_rule_enabled: true, early_start_time: '08:00', early_start_grace_minutes: 10, open_time: '08:30',
    late_window_minutes: 10,
  });
});

test('example: 8:00–12:00 + 12:20–16:55 → out 16:50, 20 min break → 10 min deducted', () => {
  const a = MON(8, 0, 12, 0), b = MON(12, 20, 16, 55);
  const d = day([a, b]);
  assert.deepEqual(d.clock_out_rounded, { entry_id: b.id, from: b.clock_out, to: L(2026, 11, 30, 16, 50) });
  assert.equal(d.lunch_deducted_minutes, 10);
  assert.equal(d.punched_hours, 8.58); // 4 h + 4h35m
  assert.equal(d.hours, 8.33); // 4 h + 4h30m − 10 min = 8h20m
  assert.equal(d.paidOut.get(a), a.clock_out); // earlier clock-outs unchanged
  assert.equal(d.paidOut.get(b), L(2026, 11, 30, 16, 50));
});

test('example: 8:00–17:12 single entry → paid as punched (2026-12-18: no cap at closing), 30 min deducted (8.7 h)', () => {
  const d = day([MON(8, 0, 17, 12)]);
  assert.equal(d.clock_out_rounded, null);
  assert.deepEqual([d.hours, d.punched_hours, d.lunch_deducted_minutes], [8.7, 9.2, 30]);
});

test('example: 8:00–16:40 → clock-out unchanged, 30 min deducted', () => {
  const d = day([MON(8, 0, 16, 40)]);
  assert.equal(d.clock_out_rounded, null);
  assert.deepEqual([d.hours, d.lunch_deducted_minutes], [8.17, 30]);
});

test('example: 8:00–12:00 half day → no deduction', () => {
  const d = day([MON(8, 0, 12, 0)]);
  assert.deepEqual([d.hours, d.lunch_deducted_minutes, d.clock_out_rounded], [4, 0, null]);
});

test('example: Friday 8:00–14:26 → out 14:20, under the 7 h Friday lunch threshold', () => {
  const e = E(L(2026, 12, 4, 8, 0), L(2026, 12, 4, 14, 26));
  const d = day([e], '2026-12-04');
  assert.deepEqual(d.clock_out_rounded, { entry_id: e.id, from: e.clock_out, to: L(2026, 12, 4, 14, 20) });
  assert.deepEqual([d.hours, d.lunch_deducted_minutes], [6.33, 0]);
  // A long Friday: out after 14:30 → paid as punched (2026-12-18); 6:00 in → 8:00 (start-of-day rule,
  // 2026-12-16); over 7 h → 30 min lunch (2026-12-21; was no lunch rule on Fridays: 10 and 12)
  assert.equal(day([E(L(2026, 12, 4, 6, 0), L(2026, 12, 4, 18, 0))], '2026-12-04').hours, 9.5);
  assert.equal(day([E(L(2026, 12, 4, 6, 0), L(2026, 12, 4, 18, 0))], '2026-12-04', { ...RULES, start_rule_enabled: false }).hours, 11.5);
});

test('example: an entry 17:30–18:00 as the day\'s last is paid as punched (2026-12-18; was 0 h)', () => {
  const late = MON(17, 30, 18, 0);
  let d = day([late]);
  assert.deepEqual([d.hours, d.clock_out_rounded], [0.5, null]);
  assert.equal(d.paidOut.get(late), late.clock_out);
  // After a normal day: 8 h + 0.5 h; the 1.5 h gap is the break (no deduction).
  d = day([MON(8, 0, 16, 0), MON(17, 30, 18, 0)]);
  assert.deepEqual([d.hours, d.lunch_deducted_minutes, d.punched_hours], [8.5, 0, 8.5]);
  // Started inside the grace window: 16:52 → 16:55 still counts 0 (paid out never before its clock-in).
  assert.equal(day([MON(16, 52, 16, 55)]).hours, 0);
});

test('open entries are untouched: no end-of-day rounding while the day has an open entry', () => {
  const open = MON(12, 20, null, null);
  const closed = MON(8, 0, 16, 55);
  const d = day([closed, MON(17, 0, null, null)]);
  assert.equal(d.clock_out_rounded, null); // day not finished
  assert.equal(d.paidOut.get(closed), closed.clock_out);
  assert.equal(day([MON(8, 0, 12, 0), open]).hours, 4);
  assert.equal(day([MON(8, 0, 12, 0), open]).paidOut.has(open), false);
  // The gap before an open entry counts as break: 8–15 (7 h) then in again at 15:20 → 10 min deducted.
  const d2 = day([MON(8, 0, 15, 0), MON(15, 20, null, null)]);
  assert.deepEqual([d2.hours, d2.lunch_deducted_minutes], [6.83, 10]);
});

test('lunch rule: exactly lunch_after_hours is not "more than"; settings 0 turn rules off', () => {
  assert.equal(day([MON(8, 0, 14, 0)]).hours, 6);
  assert.equal(day([MON(8, 0, 16, 55)], '2026-11-30', { ...RULES, close_grace_minutes: 0, lunch_minutes: 0 }).hours, 8.92);
  assert.equal(day([MON(8, 0, 13, 0)], '2026-11-30', { ...RULES, lunch_after_hours: 0 }).hours, 4.5);
  // Break seconds: deduction is rounded to whole minutes
  const d = day([MON(8, 0, 12, 0), E(L(2026, 11, 30, 12, 20, 40), L(2026, 11, 30, 16, 0))]);
  assert.equal(d.lunch_deducted_minutes, 9); // 30 − 20m40s = 9m20s → 9
});

test('custom close times apply per weekday (Fri vs other days)', () => {
  const rules = { ...RULES, close_time: '16:00', close_time_friday: '12:00', close_grace_minutes: 15 };
  assert.equal(day([MON(9, 0, 15, 50)], '2026-11-30', rules).clock_out_rounded.to, L(2026, 11, 30, 15, 45));
  assert.equal(day([E(L(2026, 12, 4, 8, 0), L(2026, 12, 4, 11, 50))], '2026-12-04', rules).clock_out_rounded.to, L(2026, 12, 4, 11, 45));
  assert.equal(day([E(L(2026, 12, 4, 8, 0), L(2026, 12, 4, 12, 30))], '2026-12-04', rules).hours, 4.5); // after close: as punched
  assert.equal(day([E(L(2026, 12, 5, 8, 0), L(2026, 12, 5, 15, 50))], '2026-12-05', rules).clock_out_rounded.to, L(2026, 12, 5, 15, 45)); // Saturday uses close_time
  assert.equal(day([E(L(2026, 12, 5, 8, 0), L(2026, 12, 5, 16, 30))], '2026-12-05', rules).hours, 8); // 8.5 − 30 lunch
});

test('midnight: a shift ending on the next date is not rounded; lunch comes off the clock-in date first', () => {
  // Mon 23:50 → Tue 07:00 = 7h10m: 10 min on Mon, 7 h on Tue; 30 min lunch = 10 from Mon + 20 from Tue.
  const e = E(L(2026, 11, 30, 23, 50), L(2026, 12, 1, 7, 0));
  const s = summarize({ entries: [e], start: '2026-11-30', end: '2026-12-01', rules: RULES });
  const [mon, tue] = s.weeks[0].days;
  assert.deepEqual([mon.hours, mon.lunch_deducted_minutes, mon.clock_out_rounded], [0, 10, null]);
  assert.deepEqual([tue.hours, tue.lunch_deducted_minutes, tue.punched_hours], [6.67, 20, 7]);
  assert.equal(s.total, 6.67);
  assert.equal(s.paidOut.get(e), e.clock_out);
  // hoursOnDate (kiosk) sees the same split when given the previous day's entry too
  assert.equal(hoursOnDate([e], '2026-12-01', RULES), 6.67);
});

test('DST: day shifts round on wall-clock closing time; overnight shifts use real elapsed time', () => {
  // Fall back Sun Nov 1 2026: 8:00–16:55 → 16:50 = 8h50 − 30 lunch; 8:00–17:05 paid as punched (9h05 − 30).
  assert.equal(day([E(L(2026, 11, 1, 8), L(2026, 11, 1, 16, 55))], '2026-11-01').clock_out_rounded.to, L(2026, 11, 1, 16, 50));
  assert.equal(day([E(L(2026, 11, 1, 8), L(2026, 11, 1, 16, 55))], '2026-11-01').hours, 8.33);
  assert.equal(day([E(L(2026, 11, 1, 8), L(2026, 11, 1, 17, 5))], '2026-11-01').hours, 8.58);
  // Sat Oct 31 22:00 CDT → Sun 06:00 CST = 9 real hours; not rounded; 30 min lunch off Saturday.
  let s = summarize({ entries: [E(L(2026, 10, 31, 22), L(2026, 11, 1, 6))], start: '2026-10-31', end: '2026-11-01', rules: RULES });
  assert.deepEqual(s.weeks.flatMap((w) => w.days).map((d) => d.hours), [1.5, 7]);
  // Spring forward: Sat Mar 7 22:00 CST → Sun 06:00 CDT = 7 real hours.
  s = summarize({ entries: [E(L(2026, 3, 7, 22), L(2026, 3, 8, 6))], start: '2026-03-07', end: '2026-03-08', rules: RULES });
  assert.deepEqual(s.weeks.flatMap((w) => w.days).map((d) => d.hours), [1.5, 5]);
  // Spring-forward Sunday day shift: 8:00–17:20 paid as punched = 9h20 − 30; 16:58 → 16:50.
  assert.equal(day([E(L(2026, 3, 8, 8), L(2026, 3, 8, 17, 20))], '2026-03-08').hours, 8.83);
  assert.equal(day([E(L(2026, 3, 8, 8), L(2026, 3, 8, 16, 58))], '2026-03-08').clock_out_rounded.to, L(2026, 3, 8, 16, 50));
});

test('rules null = raw (applyPayRules returns punched = paid, nothing rounded)', () => {
  const pr = applyPayRules([MON(8, 0, 17, 12)], null);
  assert.equal(pr.paid.get('2026-11-30'), pr.punched.get('2026-11-30'));
  assert.equal(pr.rounded.size + pr.lunch.size, 0);
});

test('weekly OT and holidays use paid hours', () => {
  // Mon–Thu 8:00–17:30 (as punched since 2026-12-18, − 30 = 9) ×4 = 36 + Fri 6:00–15:00 (in → 8:00 by the
  // start-of-day rule, out as punched = 7) = 43; holiday hours separate.
  const entries = [];
  for (let d = 16; d <= 19; d++) entries.push(E(L(2026, 11, d, 8), L(2026, 11, d, 17, 30)));
  entries.push(E(L(2026, 11, 20, 6), L(2026, 11, 20, 15)));
  const s = summarize({ entries, start: '2026-11-15', end: '2026-11-21', threshold: 40, rules: RULES,
    holidays: [{ date: '2026-11-21', name: 'Sat holiday', hours: 8 }] });
  assert.deepEqual([s.total, s.regular, s.overtime, s.holiday, s.paid_total], [43, 40, 3, 8, 51]);
});
