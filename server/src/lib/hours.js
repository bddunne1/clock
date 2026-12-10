// Pure hours math: rounding, midnight/week splitting, weekly overtime.
// Entries are plain objects { clock_in: ISO, clock_out: ISO|null }.
import { HOUR_MS, ymd, addDays, localMidnight, weekStart, roundToMinutes } from './time.js';

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Rounded [start, end] of a closed entry, or null if open. end never precedes start. */
export function roundedInterval(entry, roundingMinutes = 0) {
  if (!entry.clock_out) return null;
  const start = roundToMinutes(new Date(entry.clock_in), roundingMinutes);
  let end = roundToMinutes(new Date(entry.clock_out), roundingMinutes);
  if (end < start) end = start;
  return { start, end };
}

/** Hours of one entry (after rounding), 2 dp; null when open. */
export function entryHours(entry, roundingMinutes = 0) {
  const iv = roundedInterval(entry, roundingMinutes);
  return iv ? round2((iv.end - iv.start) / HOUR_MS) : null;
}

/** Split [start, end) at local midnights → [{ date, ms }]. */
export function splitByLocalDay(start, end) {
  const parts = [];
  let cur = new Date(start.getTime());
  while (cur < end) {
    const date = ymd(cur);
    const nextMidnight = localMidnight(addDays(date, 1));
    const segEnd = nextMidnight < end ? nextMidnight : end;
    parts.push({ date, ms: segEnd - cur });
    cur = segEnd;
  }
  return parts;
}

/** Milliseconds worked per local date for a set of entries (open entries ignored). */
export function msByDay(entries, roundingMinutes = 0) {
  const map = new Map();
  for (const e of entries) {
    const iv = roundedInterval(e, roundingMinutes);
    if (!iv) continue;
    for (const { date, ms } of splitByLocalDay(iv.start, iv.end)) {
      map.set(date, (map.get(date) || 0) + ms);
    }
  }
  return map;
}

/** Weekly OT split on an hours total. */
export function splitOvertime(totalHours, threshold) {
  const total = round2(totalHours);
  const regular = round2(Math.min(total, threshold));
  return { regular, overtime: round2(total - regular), total };
}

/**
 * Holiday eligibility (API "Holidays"): created on/before the holiday's local date AND active that
 * day (active now, or deactivated on a later local date). `holidayDate` is 'YYYY-MM-DD'.
 */
export function holidayEligible(holidayDate, { created_at, active, deactivated_at }) {
  if (!created_at || ymd(new Date(created_at)) > holidayDate) return false;
  if (active) return true;
  return !!deactivated_at && ymd(new Date(deactivated_at)) > holidayDate;
}

/** Holidays this employee is paid for: [{date,name,hours}] filtered by holidayEligible. */
export function eligibleHolidays(holidays, employee) {
  return holidays.filter((h) => holidayEligible(h.date, employee));
}

/**
 * Summarize entries over calendar range [start, end] (inclusive dates).
 * Hours outside the range are clipped off; weeks are work weeks (by weekStartDay)
 * intersected with the range; OT is computed per week on the in-range WORKED hours.
 * `holidays` = the employee's eligible paid holidays [{date,name,hours}]: added per day/week/period
 * as `holiday*`, never counted toward the OT threshold.
 * `pto` = the employee's PTO use [{date,hours}] (several rows per date allowed): per day `pto_hours`,
 * per week/period `pto`; paid, never counted toward OT. paid_total = regular + overtime + holiday + pto.
 */
export function summarize({ entries, start, end, weekStartDay = 0, threshold = 40, rounding = 0, holidays = [], pto = [] }) {
  const byDay = msByDay(entries, rounding);
  const hol = new Map(holidays.map((h) => [h.date, h]));
  const ptoByDay = new Map();
  for (const p of pto) ptoByDay.set(p.date, (ptoByDay.get(p.date) || 0) + p.hours);
  const weeks = [];
  for (let ws = weekStart(start, weekStartDay); ws <= end; ws = addDays(ws, 7)) {
    const days = [];
    let ms = 0;
    let holiday = 0;
    let ptoWeek = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ws, i);
      if (date < start || date > end) continue;
      const dms = byDay.get(date) || 0;
      const h = hol.get(date);
      ms += dms;
      const ph = ptoByDay.get(date) || 0;
      holiday += h ? h.hours : 0;
      ptoWeek += ph;
      days.push({
        date, hours: round2(dms / HOUR_MS), holiday_hours: h ? round2(h.hours) : 0, holiday_name: h ? h.name : null,
        pto_hours: round2(ph),
      });
    }
    weeks.push({ week_start: ws, ...splitOvertime(ms / HOUR_MS, threshold), holiday: round2(holiday), pto: round2(ptoWeek), days });
  }
  const sum = (k) => round2(weeks.reduce((a, w) => a + w[k], 0));
  const regular = sum('regular');
  const overtime = sum('overtime');
  const holiday = sum('holiday');
  const ptoTotal = sum('pto');
  return {
    weeks,
    regular,
    overtime,
    total: sum('total'),
    holiday,
    pto: ptoTotal,
    paid_total: round2(regular + overtime + holiday + ptoTotal),
    open_entries: entries.filter((e) => !e.clock_out).length,
  };
}

/** Hours worked on one local date (rounded per settings), 2 dp. */
export function hoursOnDate(entries, date, rounding = 0) {
  return round2((msByDay(entries, rounding).get(date) || 0) / HOUR_MS);
}
