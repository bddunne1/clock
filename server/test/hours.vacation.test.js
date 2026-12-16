// Vacation step of lib/hours.js summarize (API "Vacation bank"): paid at days × 8, never in OT. Pure, TZ=America/Chicago.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, payRules } from '../src/lib/hours.js';
import { defaultSettings } from '../src/lib/settings.js';

const L = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
const E = (a, b) => ({ clock_in: a, clock_out: b });
const days = (list, hours) => list.map((d) => E(L(2026, 11, d, 8), L(2026, 11, d, 8 + hours)));
const V = (date, hours) => ({ date, hours });
const RULES = payRules(defaultSettings());
const opts = { start: '2026-11-22', end: '2026-11-28', weekStartDay: 0, threshold: 40 };

test('45 h worked + 8 h vacation → 40 reg, 5 OT (vacation not in OT), paid_total 53', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 26, 27], 9), vacation: [V('2026-11-28', 8)] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.vacation, s.pto, s.paid_total], [40, 5, 45, 8, 0, 53]);
  assert.deepEqual([s.weeks[0].overtime, s.weeks[0].vacation], [5, 8]);
  assert.deepEqual([s.weeks[0].days[6].vacation_hours, s.weeks[0].days[5].vacation_hours], [8, 0]);
});

test('32 h worked + 2 vacation days → no OT although paid hours exceed the threshold', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 26], 8), vacation: [V('2026-11-27', 8), V('2026-11-28', 8)] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.vacation, s.paid_total], [32, 0, 32, 16, 48]);
});

test('half days, rows outside the range ignored, per-week vacation, with holiday and PTO', () => {
  const s = summarize({
    ...opts, end: '2026-12-05', entries: [],
    vacation: [V('2026-11-21', 8), V('2026-11-24', 4), V('2026-11-24', 4), V('2026-12-01', 4), V('2026-12-06', 8)],
    holidays: [{ date: '2026-11-26', name: 'Thanksgiving', hours: 8 }], pto: [{ date: '2026-11-25', hours: 2 }],
  });
  assert.equal(s.weeks[0].days[2].vacation_hours, 8);
  assert.deepEqual(s.weeks.map((w) => w.vacation), [8, 4]);
  assert.deepEqual([s.vacation, s.holiday, s.pto, s.paid_total, s.total], [12, 8, 2, 22, 0]);
});

test('pay rules never change vacation hours; OT off → paid_total = regular + holiday + pto + vacation', () => {
  // Mon 8:00–16:55 → 16:50 − 30 min lunch = 8.33; vacation half day that Mon stays 4
  const entries = [E(L(2026, 11, 23, 8), L(2026, 11, 23, 16, 55))];
  const s = summarize({ ...opts, threshold: null, entries, rules: RULES, vacation: [V('2026-11-23', 4), V('2026-11-27', 8)] });
  const d = s.weeks[0].days;
  assert.deepEqual([d[1].hours, d[1].lunch_deducted_minutes, d[1].vacation_hours, d[5].vacation_hours], [8.33, 30, 4, 8]);
  assert.deepEqual([s.regular, s.overtime, s.vacation, s.paid_total], [8.33, 0, 12, 20.33]);
});

test('vacation on a DST-change day pays 8 h; no vacation → 0 everywhere', () => {
  const s = summarize({ start: '2026-11-01', end: '2026-11-01', entries: [], vacation: [V('2026-11-01', 8)] });
  assert.deepEqual([s.weeks[0].days[0].vacation_hours, s.vacation, s.paid_total], [8, 8, 8]);
  const n = summarize({ ...opts, entries: days([23], 8) });
  assert.deepEqual([n.vacation, n.weeks[0].vacation, n.weeks[0].days[0].vacation_hours, n.paid_total], [0, 0, 0, 8]);
});
