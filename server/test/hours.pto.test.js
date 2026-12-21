// PTO step of lib/hours.js summarize (API "PTO bank"): paid, never in OT. Pure, TZ=America/Chicago.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, payRules } from '../src/lib/hours.js';
import { defaultSettings } from '../src/lib/settings.js';
import { dayCore } from './helpers/server.js';

const L = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
const E = (a, b) => ({ clock_in: a, clock_out: b });
const days = (list, hours, y = 2026, mo = 11) => list.map((d) => E(L(y, mo, d, 8), L(y, mo, d, 8 + hours)));
const core = (d) => ({ ...dayCore(d), pto_hours: d.pto_hours });
const RULES = payRules(defaultSettings()); // 17:00 / Fri 14:30, grace 10, lunch 30 after 6 h
const opts = { start: '2026-11-22', end: '2026-11-28', weekStartDay: 0, threshold: 40 };

test('45 h worked + 8 h PTO → 40 reg, 5 OT (PTO not in OT), pto 8, paid_total 53', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 26, 27], 9), pto: [{ date: '2026-11-28', hours: 8 }] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.pto, s.paid_total], [40, 5, 45, 8, 53]);
  assert.deepEqual([s.weeks[0].overtime, s.weeks[0].pto], [5, 8]);
  assert.deepEqual(core(s.weeks[0].days[6]), { date: '2026-11-28', hours: 0, holiday_hours: 0, holiday_name: null, pto_hours: 8 });
});

test('32 h worked + 16 h PTO → 0 OT even though paid hours exceed the threshold', () => {
  const s = summarize({ ...opts, entries: days([23, 24, 25, 26], 8), pto: [{ date: '2026-11-27', hours: 8 }, { date: '2026-11-28', hours: 8 }] });
  assert.deepEqual([s.regular, s.overtime, s.total, s.pto, s.paid_total], [32, 0, 32, 16, 48]);
});

test('several rows on one date are summed; rows outside the range are ignored; per-week pto', () => {
  const pto = [
    { date: '2026-11-21', hours: 8 }, // before range
    { date: '2026-11-24', hours: 2.5 }, { date: '2026-11-24', hours: 1.25 },
    { date: '2026-12-01', hours: 4 }, // week 2
    { date: '2026-12-06', hours: 8 }, // after range
  ];
  const s = summarize({ ...opts, end: '2026-12-05', entries: [], pto });
  assert.equal(s.weeks[0].days[2].pto_hours, 3.75);
  assert.deepEqual(s.weeks.map((w) => w.pto), [3.75, 4]);
  assert.deepEqual([s.pto, s.paid_total, s.total], [7.75, 7.75, 0]);
});

test('holiday and PTO on the same day are both paid; neither counts toward OT', () => {
  const s = summarize({
    ...opts, entries: days([23, 24, 25, 27], 10),
    holidays: [{ date: '2026-11-26', name: 'Thanksgiving', hours: 8 }], pto: [{ date: '2026-11-26', hours: 4 }],
  });
  assert.deepEqual([s.regular, s.overtime, s.holiday, s.pto, s.paid_total], [40, 0, 8, 4, 52]);
  assert.deepEqual(core(s.weeks[0].days[4]), { date: '2026-11-26', hours: 0, holiday_hours: 8, holiday_name: 'Thanksgiving', pto_hours: 4 });
});

test('PTO on a DST-change day pays its entered hours; no PTO → pto 0 and paid_total = total', () => {
  const s = summarize({ start: '2026-03-08', end: '2026-03-08', entries: [], pto: [{ date: '2026-03-08', hours: 8 }] });
  assert.deepEqual([s.weeks[0].days[0].pto_hours, s.pto, s.paid_total], [8, 8, 8]);
  const n = summarize({ ...opts, entries: days([23, 24, 25, 26, 27], 9) });
  assert.deepEqual([n.pto, n.paid_total, n.total], [0, 45, 45]);
});

test('pay rules change worked hours only: PTO hours are never rounded or lunch-deducted', () => {
  // Mon 8:00–16:55 → 16:50 (grace) − 30 min lunch = 8h20m paid; Fri 8:00–14:35 paid as punched
  // (2026-12-18), under the 7 h Friday lunch threshold = 6h35m.
  const entries = [E(L(2026, 11, 23, 8), L(2026, 11, 23, 16, 55)), E(L(2026, 11, 27, 8), L(2026, 11, 27, 14, 35))];
  const pto = [{ date: '2026-11-23', hours: 0.5 }, { date: '2026-11-27', hours: 1.25 }, { date: '2026-11-24', hours: 7.9 }];
  const s = summarize({ ...opts, entries, rules: RULES, pto });
  const d = s.weeks[0].days;
  assert.deepEqual([d[1].hours, d[1].punched_hours, d[1].lunch_deducted_minutes, d[1].pto_hours], [8.33, 8.92, 30, 0.5]);
  assert.deepEqual([d[5].hours, d[5].pto_hours, d[2].hours, d[2].pto_hours], [6.58, 1.25, 0, 7.9]);
  assert.deepEqual([s.total, s.pto, s.paid_total], [14.92, 9.65, 24.57]);
});

test('overtime off (threshold null): regular = worked, OT 0, paid_total = regular + holiday + pto', () => {
  const s = summarize({
    ...opts, threshold: null, entries: days([23, 24, 25, 27], 12),
    holidays: [{ date: '2026-11-26', name: 'Thanksgiving', hours: 8 }], pto: [{ date: '2026-11-28', hours: 6 }],
  });
  assert.deepEqual([s.regular, s.overtime, s.total, s.holiday, s.pto, s.paid_total], [48, 0, 48, 8, 6, 62]);
  assert.deepEqual([s.weeks[0].regular, s.weeks[0].overtime, s.weeks[0].pto], [48, 0, 6]);
});
