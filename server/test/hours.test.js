import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { round2, entryHours, splitByLocalDay, msByDay, splitOvertime, summarize, hoursOnDate } from '../src/lib/hours.js';

const RULES = { close_time: '17:00', close_time_friday: '14:30', close_grace_minutes: 10, lunch_minutes: 30, lunch_after_hours: 6, lunch_after_hours_friday: 7 };

const L = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).toISOString();
const E = (a, b) => ({ clock_in: a, clock_out: b });
const H = 3_600_000;

test('round2', () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(7.999), 8);
  assert.equal(round2(1 / 3), 0.33);
});

test('entryHours: raw punched hours; open → null; never negative', () => {
  const e = E(L(2026, 11, 30, 8, 7, 30), L(2026, 11, 30, 16, 52, 29));
  assert.equal(entryHours(e), 8.75); // 8h44m59s → 8.75
  assert.equal(entryHours(E(L(2026, 11, 30, 8), null)), null);
  assert.equal(entryHours(E(L(2026, 11, 30, 8, 7, 31), L(2026, 11, 30, 8, 7, 40))), 0);
  assert.equal(e.clock_in, L(2026, 11, 30, 8, 7, 30)); // stored values untouched
});

test('splitByLocalDay: same day, across midnight, multi-day', () => {
  assert.deepEqual(splitByLocalDay(new Date(L(2026, 11, 30, 8)), new Date(L(2026, 11, 30, 17))), [{ date: '2026-11-30', ms: 9 * H }]);
  assert.deepEqual(splitByLocalDay(new Date(L(2026, 11, 30, 22)), new Date(L(2026, 12, 1, 6))), [
    { date: '2026-11-30', ms: 2 * H },
    { date: '2026-12-01', ms: 6 * H },
  ]);
  const parts = splitByLocalDay(new Date(L(2026, 11, 30, 12)), new Date(L(2026, 12, 2, 12)));
  assert.deepEqual(parts.map((p) => [p.date, p.ms / H]), [['2026-11-30', 12], ['2026-12-01', 24], ['2026-12-02', 12]]);
  assert.deepEqual(splitByLocalDay(new Date(L(2026, 11, 30, 8)), new Date(L(2026, 11, 30, 8))), []);
});

test('DST spring forward: overnight shift is one hour shorter in real time', () => {
  // Sat Mar 7 22:00 CST → Sun Mar 8 06:00 CDT = 7 real hours (2 on Sat, 5 on Sun)
  const m = msByDay([E(L(2026, 3, 7, 22), L(2026, 3, 8, 6))]);
  assert.equal(m.get('2026-03-07') / H, 2);
  assert.equal(m.get('2026-03-08') / H, 5);
  assert.equal(entryHours(E(L(2026, 3, 8, 0), L(2026, 3, 8, 8)), 0), 7);
  // The whole spring-forward day is 23 hours long
  assert.equal(msByDay([E(L(2026, 3, 8, 0), L(2026, 3, 9, 0))]).get('2026-03-08') / H, 23);
});

test('DST fall back: overnight shift is one hour longer in real time', () => {
  const m = msByDay([E(L(2026, 10, 31, 22), L(2026, 11, 1, 6))]);
  assert.equal(m.get('2026-10-31') / H, 2);
  assert.equal(m.get('2026-11-01') / H, 7);
  assert.equal(entryHours(E(L(2026, 11, 1, 0), L(2026, 11, 1, 8)), 0), 9);
  assert.equal(msByDay([E(L(2026, 11, 1, 0), L(2026, 11, 2, 0))]).get('2026-11-01') / H, 25);
});

test('splitOvertime', () => {
  assert.deepEqual(splitOvertime(38.5, 40), { regular: 38.5, overtime: 0, total: 38.5 });
  assert.deepEqual(splitOvertime(40, 40), { regular: 40, overtime: 0, total: 40 });
  assert.deepEqual(splitOvertime(47.25, 40), { regular: 40, overtime: 7.25, total: 47.25 });
  assert.deepEqual(splitOvertime(0, 40), { regular: 0, overtime: 0, total: 0 });
});

function weekOf(startDay, hoursPerDay, days = 5, inHour = 8) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(2026, 10, startDay + i, inHour);
    const end = new Date(d.getTime() + hoursPerDay * H);
    out.push(E(d.toISOString(), end.toISOString()));
  }
  return out;
}

test('summarize: biweekly period with OT in one week only', () => {
  // Period Sun Nov 15 – Sat Nov 28 2026; week 1: 5×9h = 45h, week 2: 5×8h = 40h
  const entries = [...weekOf(16, 9), ...weekOf(23, 8)];
  const s = summarize({ entries, start: '2026-11-15', end: '2026-11-28', weekStartDay: 0, threshold: 40 });
  assert.equal(s.weeks.length, 2);
  assert.deepEqual(s.weeks.map((w) => [w.week_start, w.regular, w.overtime, w.total]), [
    ['2026-11-15', 40, 5, 45],
    ['2026-11-22', 40, 0, 40],
  ]);
  assert.equal(s.weeks[0].days.length, 7);
  const raw = { punched_hours: 9, lunch_deducted_minutes: 0, clock_in_rounded: null, clock_out_rounded: null };
  assert.deepEqual(s.weeks[0].days[0], { date: '2026-11-15', hours: 0, ...raw, punched_hours: 0, holiday_hours: 0, holiday_name: null, pto_hours: 0, vacation_hours: 0 });
  assert.deepEqual(s.weeks[0].days[1], { date: '2026-11-16', hours: 9, ...raw, holiday_hours: 0, holiday_name: null, pto_hours: 0, vacation_hours: 0 });
  assert.deepEqual([s.regular, s.overtime, s.total], [80, 5, 85]);
  assert.equal(s.open_entries, 0);
});

test('summarize: OT is per week, not averaged over period', () => {
  // 50h then 30h = 80h total, but 10h OT (week 1)
  const entries = [...weekOf(16, 10), ...weekOf(23, 6)];
  const s = summarize({ entries, start: '2026-11-15', end: '2026-11-28', weekStartDay: 0, threshold: 40 });
  assert.deepEqual([s.regular, s.overtime, s.total], [70, 10, 80]);
});

test('summarize: shift across the week boundary is split between weeks', () => {
  // Sat Nov 21 20:00 → Sun Nov 22 04:00 (week starts Sunday)
  const entries = [...weekOf(16, 8), E(L(2026, 11, 21, 20), L(2026, 11, 22, 4))];
  const s = summarize({ entries, start: '2026-11-15', end: '2026-11-28', weekStartDay: 0, threshold: 40 });
  assert.deepEqual([s.weeks[0].total, s.weeks[0].overtime], [44, 4]);
  assert.deepEqual([s.weeks[1].total, s.weeks[1].overtime], [4, 0]);
  assert.equal(s.weeks[1].days[0].hours, 4);
});

test('summarize: Monday week start changes week buckets', () => {
  const entries = [E(L(2026, 11, 22, 8), L(2026, 11, 22, 16))]; // a Sunday
  const s = summarize({ entries, start: '2026-11-16', end: '2026-11-29', weekStartDay: 1, threshold: 40 });
  assert.deepEqual(s.weeks.map((w) => w.week_start), ['2026-11-16', '2026-11-23']);
  assert.equal(s.weeks[0].total, 8);
  assert.equal(s.weeks[0].days[6].date, '2026-11-22');
});

test('summarize: hours outside range are clipped; open entries excluded but counted', () => {
  const entries = [
    E(L(2026, 11, 14, 20), L(2026, 11, 15, 2)), // straddles period start
    E(L(2026, 11, 28, 22), L(2026, 11, 29, 3)), // straddles period end
    E(L(2026, 11, 20, 8), null),
  ];
  const s = summarize({ entries, start: '2026-11-15', end: '2026-11-28' });
  assert.equal(s.total, 4); // 2h on Nov 15 + 2h on Nov 28
  assert.equal(s.open_entries, 1);
});

test('summarize: partial range not aligned to week start', () => {
  const s = summarize({ entries: weekOf(16, 8), start: '2026-11-18', end: '2026-11-19' });
  assert.equal(s.weeks.length, 1);
  assert.equal(s.weeks[0].week_start, '2026-11-15');
  assert.deepEqual(s.weeks[0].days.map((d) => d.date), ['2026-11-18', '2026-11-19']);
  assert.equal(s.total, 16);
});

test('summarize: pay rules applied before OT; rules null = raw', () => {
  // Mon–Thu 08:00 → 17:12 (9h12m): paid as punched (2026-12-18), − 30 min lunch = 8.7; Fri 08:00 → 14:26:
  // out → 14:20 = 6h20m.
  const entries = [];
  for (let i = 0; i < 4; i++) entries.push(E(L(2026, 11, 16 + i, 8), L(2026, 11, 16 + i, 17, 12)));
  entries.push(E(L(2026, 11, 20, 8), L(2026, 11, 20, 14, 26)));
  const raw = summarize({ entries, start: '2026-11-15', end: '2026-11-21', rules: null });
  const paid = summarize({ entries, start: '2026-11-15', end: '2026-11-21', rules: RULES });
  assert.equal(raw.total, round2((4 * (9 * 60 + 12) + 6 * 60 + 26) / 60)); // 43.23
  assert.equal(raw.overtime, round2(raw.total - 40));
  assert.deepEqual([paid.total, paid.regular, paid.overtime], [41.13, 40, 1.13]); // 34.8 + 6h20m
  assert.deepEqual(paid.weeks[0].days[1], {
    date: '2026-11-16', hours: 8.7, punched_hours: 9.2, lunch_deducted_minutes: 30,
    clock_in_rounded: null, // 8:00:00 is paid as punched (start-of-day grace band)
    clock_out_rounded: null, // after closing: paid as punched
    holiday_hours: 0, holiday_name: null, pto_hours: 0, vacation_hours: 0,
  });
  assert.equal(paid.paidOut.get(entries[4]), L(2026, 11, 20, 14, 20));
});

test('summarize: DST week totals use real elapsed time', () => {
  // Week of Sun Mar 8 2026: overnight Sat→Sun spanning spring forward, plus 40h of day shifts
  const entries = [E(L(2026, 3, 8, 0), L(2026, 3, 8, 8))]; // 7 real hours
  for (let i = 9; i <= 13; i++) entries.push(E(L(2026, 3, i, 8), L(2026, 3, i, 16)));
  const s = summarize({ entries, start: '2026-03-08', end: '2026-03-21', threshold: 40 });
  assert.deepEqual([s.weeks[0].total, s.weeks[0].regular, s.weeks[0].overtime], [47, 40, 7]);
  const f = summarize({ entries: [E(L(2026, 11, 1, 0), L(2026, 11, 1, 8))], start: '2026-11-01', end: '2026-11-07' });
  assert.equal(f.total, 9);
});

test('custom OT threshold', () => {
  const s = summarize({ entries: weekOf(16, 8), start: '2026-11-15', end: '2026-11-21', threshold: 37.5 });
  assert.deepEqual([s.regular, s.overtime, s.total], [37.5, 2.5, 40]);
});

test('hoursOnDate (raw and with pay rules)', () => {
  const entries = [E(L(2026, 11, 29, 22), L(2026, 11, 30, 2)), E(L(2026, 11, 30, 8), L(2026, 11, 30, 12, 30))];
  assert.equal(hoursOnDate(entries, '2026-11-30'), 6.5);
  assert.equal(hoursOnDate(entries, '2026-11-30', RULES), 6.5); // Mon's own day: 4.5 h worked → no lunch
  assert.equal(hoursOnDate([E(L(2026, 11, 30, 8), L(2026, 11, 30, 17, 5))], '2026-11-30', RULES), 8.58); // as punched − 30
  assert.equal(hoursOnDate(entries, '2026-11-29'), 2);
  assert.equal(hoursOnDate(entries, '2026-12-01'), 0);
});
