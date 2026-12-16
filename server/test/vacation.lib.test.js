// lib/vacation.js (API "Vacation bank", SCHEMA 005_vacation): pure vacation-year math. TZ=America/Chicago.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anniversary, vacationYearOf, followingYear, yearSummary, vacationBalance, vacationHours, signedDays, round1, VACATION_DAY_HOURS,
} from '../src/lib/vacation.js';

const Y = (start, end) => ({ start, end });

test('anniversary: same month/day; Feb 29 → Feb 28 in non-leap years (2100 is not leap, 2000 is)', () => {
  assert.equal(anniversary('2020-03-15', 2026), '2026-03-15');
  assert.equal(anniversary('2024-02-29', 2024), '2024-02-29');
  assert.equal(anniversary('2024-02-29', 2025), '2025-02-28');
  assert.equal(anniversary('2024-02-29', 2028), '2028-02-29');
  assert.equal(anniversary('1996-02-29', 2100), '2100-02-28');
  assert.equal(anniversary('1996-02-29', 2000), '2000-02-29');
  assert.throws(() => anniversary('2025-02-29', 2026), RangeError);
});

test('vacationYearOf: the day before the anniversary vs the day of it', () => {
  const hire = '2020-03-15';
  assert.deepEqual(vacationYearOf(hire, '2026-03-14'), Y('2025-03-15', '2026-03-14'));
  assert.deepEqual(vacationYearOf(hire, '2026-03-15'), Y('2026-03-15', '2027-03-14'));
  assert.deepEqual(vacationYearOf(hire, '2026-12-31'), Y('2026-03-15', '2027-03-14'));
  assert.deepEqual(vacationYearOf(hire, '2027-01-01'), Y('2026-03-15', '2027-03-14'));
  // Jan 1 and Dec 31 hire dates: years line up with / straddle the calendar year
  assert.deepEqual(vacationYearOf('2020-01-01', '2026-12-31'), Y('2026-01-01', '2026-12-31'));
  assert.deepEqual(vacationYearOf('2020-01-01', '2027-01-01'), Y('2027-01-01', '2027-12-31'));
  assert.deepEqual(vacationYearOf('2019-12-31', '2026-01-01'), Y('2025-12-31', '2026-12-30'));
  assert.deepEqual(vacationYearOf('2019-12-31', '2026-12-31'), Y('2026-12-31', '2027-12-30'));
});

test('vacationYearOf: hire date itself starts year one; before hire, no hire date, or a future hire date → null', () => {
  assert.deepEqual(vacationYearOf('2026-06-01', '2026-06-01'), Y('2026-06-01', '2027-05-31'));
  assert.equal(vacationYearOf('2026-06-01', '2026-05-31'), null);
  assert.equal(vacationYearOf('2027-01-04', '2026-12-16'), null); // hire date in the future
  assert.equal(vacationYearOf(null, '2026-12-16'), null);
  assert.equal(vacationYearOf(undefined, '2026-12-16'), null);
  assert.equal(vacationYearOf('', '2026-12-16'), null);
});

test('vacationYearOf: Feb 29 hire date (anniversary Feb 28 in non-leap years)', () => {
  const hire = '2024-02-29';
  assert.equal(vacationYearOf(hire, '2024-02-28'), null);
  assert.deepEqual(vacationYearOf(hire, '2024-02-29'), Y('2024-02-29', '2025-02-27'));
  assert.deepEqual(vacationYearOf(hire, '2025-02-27'), Y('2024-02-29', '2025-02-27'));
  assert.deepEqual(vacationYearOf(hire, '2025-02-28'), Y('2025-02-28', '2026-02-27'));
  assert.deepEqual(vacationYearOf(hire, '2025-03-01'), Y('2025-02-28', '2026-02-27'));
  assert.deepEqual(vacationYearOf(hire, '2027-02-28'), Y('2027-02-28', '2028-02-28')); // next anniversary is Feb 29
  assert.deepEqual(vacationYearOf(hire, '2028-02-28'), Y('2027-02-28', '2028-02-28'));
  assert.deepEqual(vacationYearOf(hire, '2028-02-29'), Y('2028-02-29', '2029-02-27'));
  // Every day from 2024-02-29 to 2032-03-01 falls in exactly one year, years are contiguous
  let prev = null;
  for (let t = Date.UTC(2024, 1, 29); t <= Date.UTC(2032, 2, 1); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const y = vacationYearOf(hire, d);
    assert.ok(y.start <= d && d <= y.end, d);
    if (prev && prev.start !== y.start) assert.deepEqual(followingYear(hire, prev), y, d);
    prev = y;
  }
});

test('followingYear: the next anniversary through the day before the one after', () => {
  assert.deepEqual(followingYear('2020-03-15', Y('2026-03-15', '2027-03-14')), Y('2027-03-15', '2028-03-14'));
  assert.deepEqual(followingYear('2024-02-29', Y('2026-02-28', '2027-02-27')), Y('2027-02-28', '2028-02-28'));
});

test('yearSummary: allowance + adjust − use for rows dated in the year only; 1 decimal', () => {
  const year = Y('2026-03-15', '2027-03-14');
  const rows = [
    { kind: 'use', date: '2026-03-14', days: 1 }, // day before: previous year
    { kind: 'use', date: '2026-03-15', days: 1 }, // anniversary: counts
    { kind: 'use', date: '2026-07-03', days: 0.5 },
    { kind: 'adjust', date: '2026-08-01', days: 2.5 },
    { kind: 'adjust', date: '2026-09-01', days: -1 },
    { kind: 'use', date: '2027-03-14', days: 0.5 }, // last day: counts
    { kind: 'use', date: '2027-03-15', days: 1 }, // next year
  ];
  assert.deepEqual(yearSummary(year, 10, rows), {
    start: '2026-03-15', end: '2027-03-14', allowance_days: 10, used_days: 2, adjust_days: 1.5, balance_days: 9.5,
  });
  assert.deepEqual(yearSummary(year, 0, []), { start: year.start, end: year.end, allowance_days: 0, used_days: 0, adjust_days: 0, balance_days: 0 });
  assert.equal(yearSummary(year, 1, [{ kind: 'use', date: '2026-04-01', days: 1 }, { kind: 'use', date: '2026-04-02', days: 0.5 }]).balance_days, -0.5);
});

test('vacationBalance: refills to the full allowance on the anniversary, nothing carries over', () => {
  const hire = '2020-03-15';
  const rows = [
    { kind: 'use', date: '2025-06-01', days: 1 }, { kind: 'use', date: '2025-06-02', days: 1 },
    { kind: 'adjust', date: '2025-12-01', days: -0.5 },
    { kind: 'use', date: '2026-03-20', days: 0.5 }, // dated in the next year
  ];
  assert.equal(vacationBalance(hire, 10, rows, '2026-03-14'), 7.5); // 10 − 2 − 0.5
  assert.equal(vacationBalance(hire, 10, rows, '2026-03-15'), 9.5); // refilled to 10; the future row counts there
  assert.equal(vacationBalance(hire, 10, [], '2026-03-15'), 10);
  // unused days do not carry over: an untouched year still starts at the allowance
  assert.equal(vacationBalance(hire, 10, [{ kind: 'adjust', date: '2025-04-01', days: 5 }], '2026-03-15'), 10);
  assert.equal(vacationBalance(hire, 10, [{ kind: 'adjust', date: '2025-04-01', days: 5 }], '2026-03-14'), 15);
  // overspent year does not borrow from the next
  assert.equal(vacationBalance(hire, 1, [{ kind: 'use', date: '2025-04-01', days: 1 }, { kind: 'use', date: '2025-04-02', days: 1 }], '2026-03-15'), 1);
  assert.equal(vacationBalance(null, 10, rows, '2026-03-15'), null);
  assert.equal(vacationBalance('2027-01-04', 10, rows, '2026-12-16'), null);
});

test('hours, signs, rounding', () => {
  assert.equal(VACATION_DAY_HOURS, 8);
  assert.deepEqual([vacationHours('use', 1), vacationHours('use', 0.5), vacationHours('adjust', 3)], [8, 4, 0]);
  assert.deepEqual([signedDays('use', 1), signedDays('adjust', -2.5), signedDays('adjust', 2)], [-1, -2.5, 2]);
  assert.deepEqual([round1(0.1 + 0.2), round1(2.25), round1(-0.5)], [0.3, 2.3, -0.5]);
});
