// Pure vacation-year math (API "Vacation bank", SCHEMA 005_vacation). No DB/HTTP.
// A vacation year runs from an anniversary of the hire date through the day before the next one
// (a Feb 29 hire date's anniversary is Feb 28 in non-leap years). Each year's balance =
// allowance + adjust days − use days dated in that year; nothing carries over.
import { parseYmd, addDays } from './time.js';

/** Paid hours of one full vacation day (a half day is half of it). */
export const VACATION_DAY_HOURS = 8;

export const round1 = (n) => Math.round((n + Number.EPSILON) * 10) / 10;

const pad = (n, w = 2) => String(n).padStart(w, '0');
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The hire date's anniversary in calendar year `year` ('YYYY-MM-DD'). Feb 29 → Feb 28 in non-leap years. */
export function anniversary(hireDate, year) {
  const h = parseYmd(hireDate);
  if (!h) throw new RangeError(`Invalid hire date: ${hireDate}`);
  const d = h.m === 2 && h.d === 29 && !isLeap(year) ? 28 : h.d;
  return `${pad(year, 4)}-${pad(h.m)}-${pad(d)}`;
}

/** Vacation year { start, end } (inclusive dates) containing `date`; null without a hire date or before it. */
export function vacationYearOf(hireDate, date) {
  if (!hireDate || !date || date < hireDate) return null;
  const y = Number(date.slice(0, 4));
  const startYear = anniversary(hireDate, y) <= date ? y : y - 1;
  return { start: anniversary(hireDate, startYear), end: addDays(anniversary(hireDate, startYear + 1), -1) };
}

/** The vacation year right after `year` ({ start, end }). */
export function followingYear(hireDate, year) {
  return vacationYearOf(hireDate, addDays(year.end, 1));
}

/** Signed effect of a row on its year's balance (days). */
export const signedDays = (kind, days) => (kind === 'adjust' ? days : -days);

/**
 * Year object (API "Vacation bank"): { start, end, allowance_days, used_days, adjust_days, balance_days }.
 * `rows` = [{ kind, date, days }] of one employee (any dates; only those inside the year count).
 */
export function yearSummary(year, allowanceDays, rows) {
  let used = 0;
  let adjust = 0;
  for (const r of rows) {
    if (r.date < year.start || r.date > year.end) continue;
    if (r.kind === 'use') used += r.days;
    else adjust += r.days;
  }
  return {
    start: year.start,
    end: year.end,
    allowance_days: round1(allowanceDays),
    used_days: round1(used),
    adjust_days: round1(adjust),
    balance_days: round1(allowanceDays + adjust - used),
  };
}

/** Balance (days) of the vacation year containing `today`; null without a hire date or before it. */
export function vacationBalance(hireDate, allowanceDays, rows, today) {
  const year = vacationYearOf(hireDate, today);
  return year ? yearSummary(year, allowanceDays, rows).balance_days : null;
}

/** Paid hours of a use row (days × 8); adjust rows are never paid. */
export const vacationHours = (kind, days) => (kind === 'use' ? days * VACATION_DAY_HOURS : 0);
