// Pure hours math: pay rules (start-of-day + end-of-day rounding + lunch), midnight/week splitting, weekly overtime.
// Entries are plain objects { id?, clock_in: ISO, clock_out: ISO|null }. Stored times are never changed.
import { HOUR_MS, MINUTE_MS, ymd, addDays, localMidnight, weekStart, dayOfWeek, atLocalTime } from './time.js';

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Raw (punched) hours of one entry, 2 dp; null when open. */
export function entryHours(entry) {
  if (!entry.clock_out) return null;
  return round2(Math.max(0, Date.parse(entry.clock_out) - Date.parse(entry.clock_in)) / HOUR_MS);
}

/** The pay-rule settings subset (API "Pay rules" + "Start-of-day rule"). */
export function payRules(s) {
  const { close_time, close_time_friday, close_grace_minutes, lunch_minutes, lunch_after_hours, lunch_after_hours_friday } = s;
  const { start_rule_enabled, early_start_time, early_start_grace_minutes, open_time, late_window_minutes } = s;
  return {
    close_time, close_time_friday, close_grace_minutes, lunch_minutes, lunch_after_hours, lunch_after_hours_friday,
    start_rule_enabled, early_start_time, early_start_grace_minutes, open_time, late_window_minutes,
  };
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

/** Raw milliseconds worked per local date (open entries ignored). */
export function msByDay(entries) {
  return applyPayRules(entries, null).paid;
}

const addTo = (map, k, v) => map.set(k, (map.get(k) || 0) + v);

/**
 * Rule 0 for the day's first entry: { to: Date, kind } when the paid clock-in differs from the punch,
 * else null. Compares the clock-in truncated to the minute (m): m < E → E (early); E ≤ m ≤ E + G →
 * unchanged; ≤ O → O (open); ≤ O + W → O + W (late, rounded to the end of the window; no late band when
 * W is 0); later unchanged. Never later than the entry's clock-out. Off unless rules.start_rule_enabled === true.
 */
function startOfDayTarget(date, entry, rules) {
  if (rules.start_rule_enabled !== true) return null;
  const inAt = new Date(entry.clock_in);
  const m = new Date(inAt.getTime());
  m.setSeconds(0, 0);
  const early = atLocalTime(date, rules.early_start_time);
  const graceEnd = new Date(early.getTime() + rules.early_start_grace_minutes * MINUTE_MS);
  const open = atLocalTime(date, rules.open_time);
  const lateEnd = new Date(open.getTime() + rules.late_window_minutes * MINUTE_MS);
  let to, kind;
  if (m < early) [to, kind] = [early, 'early'];
  else if (m <= graceEnd) return null; // grace band: paid as punched
  else if (m <= open) [to, kind] = [open, 'open'];
  else if (m <= lateEnd && rules.late_window_minutes > 0) [to, kind] = [lateEnd, 'late'];
  else return null;
  if (entry.clock_out && to > new Date(entry.clock_out)) to = new Date(entry.clock_out); // counts 0
  return to.getTime() === inAt.getTime() ? null : { to, kind };
}

/**
 * Rule 1 target for the day's last clock-out (paid clock-in `inAt`), or null when unchanged.
 * Only [close − grace, close) is rounded (back to close − grace). Clock-outs at or after close are paid
 * as punched (user 2026-12-18; auto clock-outs at 23:59 too), as are earlier ones.
 */
function endOfDayTarget(date, entry, inAt, rules) {
  const out = new Date(entry.clock_out);
  if (ymd(out) !== date) return null; // only clock-outs on the clock-in date are rounded
  if (!(rules.close_grace_minutes > 0)) return null;
  const close = atLocalTime(date, dayOfWeek(date) === 5 ? rules.close_time_friday : rules.close_time);
  const early = new Date(close.getTime() - rules.close_grace_minutes * MINUTE_MS);
  if (out < early || out >= close) return null;
  const to = early < inAt ? inAt : early; // started inside the grace before closing → counts 0
  return to.getTime() === out.getTime() ? null : to;
}

/** Rule 2 threshold in hours: lunch_after_hours_friday on Fridays (clock-in date), else lunch_after_hours. */
function lunchThreshold(date, rules) {
  return dayOfWeek(date) === 5 ? rules.lunch_after_hours_friday : rules.lunch_after_hours;
}

/**
 * Apply the pay rules (API "Pay rules", "Start-of-day rule") per employee per local clock-in day.
 * `rules: null` = raw hours.
 * 0. Start of day (when start_rule_enabled): the day's first entry (open or closed) gets a paid clock-in
 *    from its minute-truncated punch (see startOfDayTarget).
 * 1. End of day: the day's last clock-out (if the day has no open entry and it ends on that date) in
 *    [close − grace, close) → close − grace, never before that entry's paid clock-in; at or after close
 *    (incl. auto clock-outs) and earlier → paid as punched.
 * 2. Lunch (every day; user 2026-12-21, Fridays had none before): worked > threshold (lunch_after_hours_friday
 *    when the clock-in date is a Friday, else lunch_after_hours) → deduct (lunch_minutes − gaps between the
 *    day's consecutive entries), rounded to whole minutes, from the clock-in date (any remainder of a shift
 *    that crosses midnight comes off the following date).
 * Lunch gaps always use punched times.
 * Returns { paid, punched, lunch: Map(date → ms), rounded: Map(date → {entry_id, from, to}),
 *   started: Map(date → {entry_id, from, to, kind}), paidOut: Map(entry → ISO paid clock-out),
 *   paidIn: Map(entry → paid clock-in; the stored clock_in string when unchanged) }
 *   (open entries are absent from paidOut, present in paidIn).
 */
export function applyPayRules(entries, rules) {
  const paid = new Map(), punched = new Map(), lunch = new Map(), rounded = new Map(), paidOut = new Map();
  const started = new Map(), paidIn = new Map();
  const groups = new Map();
  for (const e of entries) {
    const d = ymd(new Date(e.clock_in));
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(e);
  }
  for (const [date, list] of groups) {
    list.sort((a, b) => Date.parse(a.clock_in) - Date.parse(b.clock_in) || (a.id || 0) - (b.id || 0));
    const closed = list.filter((e) => e.clock_out);
    const start = new Map(list.map((e) => [e, new Date(e.clock_in)]));
    for (const e of list) paidIn.set(e, e.clock_in);
    const first = rules && startOfDayTarget(date, list[0], rules);
    if (first) {
      start.set(list[0], first.to);
      paidIn.set(list[0], first.to.toISOString());
      started.set(date, {
        entry_id: list[0].id ?? null, from: new Date(list[0].clock_in).toISOString(), to: first.to.toISOString(), kind: first.kind,
      });
    }
    const end = new Map(closed.map((e) => [e, new Date(e.clock_out)]));
    if (rules && closed.length && closed.length === list.length) {
      const last = closed.reduce((m, e) => (Date.parse(e.clock_out) >= Date.parse(m.clock_out) ? e : m));
      const to = endOfDayTarget(date, last, start.get(last), rules);
      if (to) {
        end.set(last, to);
        rounded.set(date, { entry_id: last.id ?? null, from: new Date(last.clock_out).toISOString(), to: to.toISOString() });
      }
    }
    const own = new Map(); // this day's paid ms by local date (a shift may spill past midnight)
    let worked = 0;
    for (const e of closed) {
      const inAt = start.get(e);
      for (const { date: d, ms } of splitByLocalDay(new Date(e.clock_in), new Date(e.clock_out))) addTo(punched, d, ms);
      for (const { date: d, ms } of splitByLocalDay(inAt, end.get(e))) addTo(own, d, ms);
      worked += Math.max(0, end.get(e) - inAt);
      paidOut.set(e, end.get(e).toISOString());
    }
    if (rules && rules.lunch_minutes > 0 && worked > lunchThreshold(date, rules) * HOUR_MS) {
      let gaps = 0;
      for (let i = 1; i < list.length; i++) {
        if (list[i - 1].clock_out) gaps += Math.max(0, Date.parse(list[i].clock_in) - Date.parse(list[i - 1].clock_out));
      }
      let left = Math.round((rules.lunch_minutes * MINUTE_MS - gaps) / MINUTE_MS) * MINUTE_MS;
      for (const d of [...own.keys()].sort()) {
        if (left <= 0) break;
        const take = Math.min(left, own.get(d));
        own.set(d, own.get(d) - take);
        addTo(lunch, d, take);
        left -= take;
      }
    }
    for (const [d, ms] of own) addTo(paid, d, ms);
  }
  return { paid, punched, lunch, rounded, started, paidOut, paidIn };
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
 * Hours are paid hours after `rules` (null = raw); outside the range they are clipped off; weeks are
 * work weeks (by weekStartDay) intersected with the range; OT is computed per week on in-range paid
 * WORKED hours. Days also carry punched_hours, lunch_deducted_minutes, clock_in_rounded and
 * clock_out_rounded.
 * `holidays` = the employee's eligible paid holidays [{date,name,hours}]: added per day/week/period
 * as `holiday*`, never counted toward the OT threshold.
 * `pto` = the employee's PTO use [{date,hours}] (several rows per date allowed): per day `pto_hours`,
 * per week/period `pto`; paid, untouched by pay rules, never counted toward OT.
 * `vacation` = the employee's vacation use [{date,hours}] (hours = days × 8): per day `vacation_hours`,
 * per week/period `vacation`; paid like PTO, untouched by pay rules, never counted toward OT.
 * paid_total = regular + overtime + holiday + pto + vacation.
 * `threshold: null` = overtime off: regular = total, overtime 0 everywhere.
 * `paidOut`/`paidIn` (Map entry → ISO) are returned for the caller; they are not part of the API shape.
 */
export function summarize({ entries, start, end, weekStartDay = 0, threshold = 40, rules = null, holidays = [], pto = [], vacation = [] }) {
  const pr = applyPayRules(entries, rules);
  const hol = new Map(holidays.map((h) => [h.date, h]));
  const ptoByDay = new Map();
  for (const p of pto) ptoByDay.set(p.date, (ptoByDay.get(p.date) || 0) + p.hours);
  const vacByDay = new Map();
  for (const v of vacation) vacByDay.set(v.date, (vacByDay.get(v.date) || 0) + v.hours);
  const limit = threshold === null ? Infinity : threshold;
  const weeks = [];
  for (let ws = weekStart(start, weekStartDay); ws <= end; ws = addDays(ws, 7)) {
    const days = [];
    let ms = 0;
    let holiday = 0;
    let ptoWeek = 0;
    let vacWeek = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ws, i);
      if (date < start || date > end) continue;
      const dms = pr.paid.get(date) || 0;
      const h = hol.get(date);
      ms += dms;
      const ph = ptoByDay.get(date) || 0;
      holiday += h ? h.hours : 0;
      ptoWeek += ph;
      const vh = vacByDay.get(date) || 0;
      vacWeek += vh;
      days.push({
        date,
        hours: round2(dms / HOUR_MS),
        punched_hours: round2((pr.punched.get(date) || 0) / HOUR_MS),
        lunch_deducted_minutes: Math.round((pr.lunch.get(date) || 0) / MINUTE_MS),
        clock_in_rounded: pr.started.get(date) || null,
        clock_out_rounded: pr.rounded.get(date) || null,
        holiday_hours: h ? round2(h.hours) : 0,
        holiday_name: h ? h.name : null,
        pto_hours: round2(ph),
        vacation_hours: round2(vh),
      });
    }
    weeks.push({ week_start: ws, ...splitOvertime(ms / HOUR_MS, limit), holiday: round2(holiday), pto: round2(ptoWeek),
      vacation: round2(vacWeek), days });
  }
  const sum = (k) => round2(weeks.reduce((a, w) => a + w[k], 0));
  const regular = sum('regular');
  const overtime = sum('overtime');
  const holiday = sum('holiday');
  const ptoTotal = sum('pto');
  const vacTotal = sum('vacation');
  return {
    weeks,
    regular,
    overtime,
    total: sum('total'),
    holiday,
    pto: ptoTotal,
    vacation: vacTotal,
    paid_total: round2(regular + overtime + holiday + ptoTotal + vacTotal),
    open_entries: entries.filter((e) => !e.clock_out).length,
    paidOut: pr.paidOut,
    paidIn: pr.paidIn,
  };
}

/** Paid hours on one local date after the pay rules (null = raw), 2 dp. */
export function hoursOnDate(entries, date, rules = null) {
  return round2((applyPayRules(entries, rules).paid.get(date) || 0) / HOUR_MS);
}
