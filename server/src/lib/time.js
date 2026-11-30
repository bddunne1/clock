// Pure local-time helpers. All "dates" are local calendar dates as 'YYYY-MM-DD'
// strings; all instants are Date objects. Day arithmetic on date strings is
// done in UTC component space so DST never shifts a calendar day.

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Local calendar date of an instant → 'YYYY-MM-DD'. */
export function ymd(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local 'YYYY-MM-DD HH:mm'. */
export function formatLocal(date) {
  return `${ymd(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Parse 'YYYY-MM-DD' (must be a real calendar date) → {y,m,d} or null. */
export function parseYmd(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

export const isYmd = (s) => parseYmd(s) !== null;

function utcDayNumber(s) {
  const p = parseYmd(s);
  if (!p) throw new RangeError(`Invalid date: ${s}`);
  return Date.UTC(p.y, p.m - 1, p.d) / 86_400_000;
}

function fromUtcDayNumber(n) {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

export function addDays(s, n) {
  return fromUtcDayNumber(utcDayNumber(s) + n);
}

/** Whole calendar days from a to b (b − a). */
export function daysBetween(a, b) {
  return utcDayNumber(b) - utcDayNumber(a);
}

/** Day of week (0=Sun…6=Sat) of a calendar date. */
export function dayOfWeek(s) {
  return new Date(utcDayNumber(s) * 86_400_000).getUTCDay();
}

/** Local midnight (start of day) of a calendar date → Date. */
export function localMidnight(s) {
  const p = parseYmd(s);
  if (!p) throw new RangeError(`Invalid date: ${s}`);
  return new Date(p.y, p.m - 1, p.d, 0, 0, 0, 0);
}

/** Start date of the work week containing date s. */
export function weekStart(s, weekStartDay) {
  const back = (dayOfWeek(s) - weekStartDay + 7) % 7;
  return addDays(s, -back);
}

/** Most recent date on or before s that falls on weekday. */
export const mostRecentWeekday = weekStart;

/** Biweekly pay period containing s, given an anchor period start. */
export function periodFor(s, anchor) {
  const k = Math.floor(daysBetween(anchor, s) / 14);
  const start = addDays(anchor, k * 14);
  return { start, end: addDays(start, 13) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'Nov 22 – Dec 5, 2026' (year shown on start too when it differs). */
export function periodLabel(start, end) {
  const a = parseYmd(start), b = parseYmd(end);
  const left = `${MONTHS[a.m - 1]} ${a.d}${a.y !== b.y ? `, ${a.y}` : ''}`;
  return `${left} – ${MONTHS[b.m - 1]} ${b.d}, ${b.y}`;
}

/** Parse 'HH:mm' (24 h) → {h, m} or null. */
export function parseHm(s) {
  if (typeof s !== 'string') return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? { h: Number(m[1]), m: Number(m[2]) } : null;
}

/** Instant of local wall time 'HH:mm' on calendar date s. Nonexistent (DST gap) times move forward. */
export function atLocalTime(s, hm) {
  const p = parseYmd(s);
  const t = typeof hm === 'string' ? parseHm(hm) : hm;
  if (!p || !t) throw new RangeError(`Invalid date/time: ${s} ${hm}`);
  return new Date(p.y, p.m - 1, p.d, t.h, t.m, 0, 0);
}

/**
 * First instant strictly after `after` whose local wall clock reads hm. DST-aware: on a fall-back day
 * both occurrences of a repeated time count (the first one after `after` wins); a time inside a
 * spring-forward gap fires at the shifted instant atLocalTime gives (e.g. 02:30 → 03:30).
 */
export function nextLocalTime(after, hm) {
  const t = typeof hm === 'string' ? parseHm(hm) : hm;
  let day = ymd(after);
  for (let i = 0; i < 3; i++, day = addDays(day, 1)) {
    const base = atLocalTime(day, t);
    const cands = [base];
    for (const dm of [-60, -30, 30, 60]) {
      const c = new Date(base.getTime() + dm * 60_000);
      if (c.getHours() === t.h && c.getMinutes() === t.m && ymd(c) === day) cands.push(c);
    }
    const hit = cands.filter((c) => c > after).sort((a, b) => a - b)[0];
    if (hit) return hit;
  }
  throw new RangeError('nextLocalTime: no occurrence found');
}

/**
 * Round an instant to the nearest N minutes of local wall-clock time (ties round up).
 * minutes = 0 → unchanged.
 */
export function roundToMinutes(date, minutes) {
  if (!minutes) return new Date(date.getTime());
  const step = minutes * MINUTE_MS;
  const offset = date.getTimezoneOffset() * MINUTE_MS; // local = utc − offset
  const local = date.getTime() - offset;
  const roundedLocal = Math.floor((local + step / 2) / step) * step;
  return new Date(roundedLocal + offset);
}

/** Normalize anything Date-parsable to a canonical UTC ISO string, or null if invalid. */
export function toIso(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** UTC ISO bounds [from, to) covering local calendar dates fromDate..toDate inclusive. */
export function localRangeToIso(fromDate, toDate) {
  return {
    from: fromDate ? localMidnight(fromDate).toISOString() : null,
    to: toDate ? localMidnight(addDays(toDate, 1)).toISOString() : null,
  };
}

/**
 * Next time a daily local 'HH:mm' job should run.
 * lastRunIso: when it last ran (or null). Returns a Date (may be <= now when overdue).
 */
export function nextDailyRun(now, hm, lastRunIso) {
  const today = ymd(now);
  const slot = atLocalTime(today, hm);
  const last = lastRunIso ? new Date(lastRunIso) : null;
  if (slot > now) return slot;
  if (last && last >= slot) return atLocalTime(addDays(today, 1), hm);
  return slot; // due now
}
