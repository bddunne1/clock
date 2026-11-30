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
 * Summarize entries over calendar range [start, end] (inclusive dates).
 * Hours outside the range are clipped off; weeks are work weeks (by weekStartDay)
 * intersected with the range; OT is computed per week on the in-range hours.
 */
export function summarize({ entries, start, end, weekStartDay = 0, threshold = 40, rounding = 0 }) {
  const byDay = msByDay(entries, rounding);
  const weeks = [];
  for (let ws = weekStart(start, weekStartDay); ws <= end; ws = addDays(ws, 7)) {
    const days = [];
    let ms = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ws, i);
      if (date < start || date > end) continue;
      const dms = byDay.get(date) || 0;
      ms += dms;
      days.push({ date, hours: round2(dms / HOUR_MS) });
    }
    weeks.push({ week_start: ws, ...splitOvertime(ms / HOUR_MS, threshold), days });
  }
  const sum = (k) => round2(weeks.reduce((a, w) => a + w[k], 0));
  return {
    weeks,
    regular: sum('regular'),
    overtime: sum('overtime'),
    total: sum('total'),
    open_entries: entries.filter((e) => !e.clock_out).length,
  };
}

/** Hours worked on one local date (rounded per settings), 2 dp. */
export function hoursOnDate(entries, date, rounding = 0) {
  return round2((msByDay(entries, rounding).get(date) || 0) / HOUR_MS);
}
