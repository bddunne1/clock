import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ymd, formatLocal, parseYmd, addDays, daysBetween, dayOfWeek, localMidnight, weekStart, periodFor,
  periodLabel, parseHm, atLocalTime, roundToMinutes, toIso, localRangeToIso, nextDailyRun,
} from '../src/lib/time.js';

const L = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s);

test('timezone is America/Chicago for tests', () => {
  assert.equal(new Date('2026-07-01T12:00:00Z').getHours(), 7); // CDT
  assert.equal(new Date('2026-01-15T12:00:00Z').getHours(), 6); // CST
});

test('ymd/formatLocal use local time', () => {
  const t = new Date('2026-12-01T03:30:00Z'); // Nov 30 21:30 CST
  assert.equal(ymd(t), '2026-11-30');
  assert.equal(formatLocal(t), '2026-11-30 21:30');
});

test('parseYmd validates real dates', () => {
  assert.deepEqual(parseYmd('2028-02-29'), { y: 2028, m: 2, d: 29 });
  assert.equal(parseYmd('2026-02-29'), null);
  assert.equal(parseYmd('2026-13-01'), null);
  assert.equal(parseYmd('2026-1-01'), null);
  assert.equal(parseYmd(20260101), null);
});

test('addDays / daysBetween are DST-proof', () => {
  assert.equal(addDays('2026-03-07', 1), '2026-03-08');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-10-31', 2), '2026-11-02');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(daysBetween('2026-03-01', '2026-03-15'), 14);
  assert.equal(daysBetween('2026-10-25', '2026-11-08'), 14);
  assert.equal(daysBetween('2026-11-08', '2026-10-25'), -14);
});

test('dayOfWeek', () => {
  assert.equal(dayOfWeek('2026-11-29'), 0); // Sunday
  assert.equal(dayOfWeek('2026-11-30'), 1);
  assert.equal(dayOfWeek('2026-03-08'), 0);
});

test('localMidnight on DST days', () => {
  assert.equal(localMidnight('2026-03-08').toISOString(), '2026-03-08T06:00:00.000Z');
  assert.equal(localMidnight('2026-03-09').toISOString(), '2026-03-09T05:00:00.000Z');
  assert.equal(localMidnight('2026-11-01').toISOString(), '2026-11-01T05:00:00.000Z');
  assert.equal(localMidnight('2026-11-02').toISOString(), '2026-11-02T06:00:00.000Z');
});

test('weekStart for each start day', () => {
  assert.equal(weekStart('2026-11-30', 0), '2026-11-29');
  assert.equal(weekStart('2026-11-29', 0), '2026-11-29');
  assert.equal(weekStart('2026-11-30', 1), '2026-11-30');
  assert.equal(weekStart('2026-11-29', 1), '2026-11-23');
  assert.equal(weekStart('2026-12-04', 6), '2026-11-28');
});

test('periodFor: biweekly from anchor, before and after anchor, across DST', () => {
  const anchor = '2026-01-04'; // Sunday
  assert.deepEqual(periodFor('2026-01-04', anchor), { start: '2026-01-04', end: '2026-01-17' });
  assert.deepEqual(periodFor('2026-01-17', anchor), { start: '2026-01-04', end: '2026-01-17' });
  assert.deepEqual(periodFor('2026-01-18', anchor), { start: '2026-01-18', end: '2026-01-31' });
  assert.deepEqual(periodFor('2026-01-03', anchor), { start: '2025-12-21', end: '2026-01-03' });
  assert.deepEqual(periodFor('2026-03-10', anchor), { start: '2026-03-01', end: '2026-03-14' });
  assert.deepEqual(periodFor('2026-11-01', anchor), { start: '2026-10-25', end: '2026-11-07' });
});

test('periodLabel', () => {
  assert.equal(periodLabel('2026-11-29', '2026-12-12'), 'Nov 29 – Dec 12, 2026');
  assert.equal(periodLabel('2026-12-27', '2027-01-09'), 'Dec 27, 2026 – Jan 9, 2027');
});

test('parseHm / atLocalTime incl. DST gap', () => {
  assert.deepEqual(parseHm('23:59'), { h: 23, m: 59 });
  assert.equal(parseHm('24:00'), null);
  assert.equal(parseHm('7:00'), null);
  assert.equal(atLocalTime('2026-11-30', '23:59').toISOString(), '2026-12-01T05:59:00.000Z');
  assert.equal(atLocalTime('2026-07-01', '23:59').toISOString(), '2026-07-02T04:59:00.000Z');
  // 02:30 doesn't exist on spring-forward day → moves forward to 03:30 CDT
  assert.equal(atLocalTime('2026-03-08', '02:30').toISOString(), '2026-03-08T08:30:00.000Z');
});

test('roundToMinutes: nearest, ties up, 0 = none', () => {
  const r = (h, m, s, n) => formatLocal(roundToMinutes(L(2026, 11, 30, h, m, s), n)) + (n ? '' : `:${s}`);
  assert.equal(r(8, 7, 29, 15), '2026-11-30 08:00');
  assert.equal(r(8, 7, 30, 15), '2026-11-30 08:15'); // tie → up
  assert.equal(r(8, 52, 31, 15), '2026-11-30 09:00');
  assert.equal(r(8, 2, 29, 5), '2026-11-30 08:00');
  assert.equal(r(8, 2, 30, 5), '2026-11-30 08:05');
  assert.equal(r(8, 3, 0, 6), '2026-11-30 08:06');
  assert.equal(r(8, 2, 59, 6), '2026-11-30 08:00');
  assert.equal(r(23, 53, 0, 15), '2026-12-01 00:00'); // rounds into next day
  const exact = L(2026, 11, 30, 8, 3, 17);
  assert.equal(roundToMinutes(exact, 0).getTime(), exact.getTime());
});

test('roundToMinutes across DST changes', () => {
  // Fall back: 01:53 CDT rounds up 7 real minutes to 07:00Z (= 01:00 CST).
  const t = new Date('2026-11-01T06:53:00Z'); // 01:53 CDT
  assert.equal(roundToMinutes(t, 15).toISOString(), '2026-11-01T07:00:00.000Z');
  const t2 = new Date('2026-03-08T07:53:00Z'); // 01:53 CST, next quarter-hour is 03:00 CDT
  assert.equal(roundToMinutes(t2, 15).toISOString(), '2026-03-08T08:00:00.000Z');
});

test('toIso normalizes and rejects garbage', () => {
  assert.equal(toIso('2026-11-30T08:00:00-06:00'), '2026-11-30T14:00:00.000Z');
  assert.equal(toIso('nope'), null);
  assert.equal(toIso(''), null);
  assert.equal(toIso(null), null);
});

test('localRangeToIso inclusive bounds', () => {
  assert.deepEqual(localRangeToIso('2026-11-01', '2026-11-01'), {
    from: '2026-11-01T05:00:00.000Z', to: '2026-11-02T06:00:00.000Z',
  });
});

test('nextDailyRun', () => {
  const now = L(2026, 11, 30, 10, 0);
  // Slot (02:00) passed and never ran → due now
  assert.equal(nextDailyRun(now, '02:00', null).getTime(), L(2026, 11, 30, 2, 0).getTime());
  // Already ran today after slot → tomorrow
  assert.equal(nextDailyRun(now, '02:00', L(2026, 11, 30, 2, 0, 5).toISOString()).getTime(), L(2026, 12, 1, 2, 0).getTime());
  // Ran yesterday, slot still ahead today
  assert.equal(nextDailyRun(L(2026, 11, 30, 1, 0), '02:00', L(2026, 11, 29, 2, 0).toISOString()).getTime(), L(2026, 11, 30, 2, 0).getTime());
  // Manual run before slot doesn't skip the scheduled one
  assert.equal(nextDailyRun(now, '02:00', L(2026, 11, 30, 1, 0).toISOString()).getTime(), L(2026, 11, 30, 2, 0).getTime());
});
