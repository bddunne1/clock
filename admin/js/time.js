// Local-time formatting and date helpers. API: UTC ISO for instants, local YYYY-MM-DD for dates.

const pad = (n) => String(n).padStart(2, '0');

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local Date → 'YYYY-MM-DD'. */
export function dateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' → local Date at midnight. */
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateStr(d);
}

/** Most recent date (≤ today) that falls on weekday `startDay`. */
export function weekStart(s, startDay = 0) {
  const d = parseDate(s);
  const diff = (d.getDay() - startDay + 7) % 7;
  return addDays(s, -diff);
}

export function fmtTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function fmtDate(isoOrDate, opts = {}) {
  if (!isoOrDate) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate) ? parseDate(isoOrDate) : new Date(isoOrDate);
  return d.toLocaleDateString([], { weekday: opts.weekday === false ? undefined : (opts.weekday ?? 'short'), month: 'short', day: 'numeric', year: opts.year ? 'numeric' : undefined });
}

export function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} ${fmtTime(iso)}`;
}

/** UTC ISO → local date 'YYYY-MM-DD'. */
export function localDateOf(iso) {
  return dateStr(new Date(iso));
}

/** UTC ISO → value for <input type="datetime-local">. */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${dateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> value → UTC ISO (or null if empty/invalid). */
export function fromLocalInput(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : d.toISOString();
}

export function fmtHours(n) {
  if (n === null || n === undefined || n === '') return '';
  return Number(n).toFixed(2);
}

/** Duration between two instants as 'Xh Ym'. */
export function fmtDuration(fromIso, toMs = Date.now()) {
  const mins = Math.max(0, Math.floor((toMs - new Date(fromIso).getTime()) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${pad(mins % 60)}m` : `${mins}m`;
}

/** Date range label: 'Nov 16 – Nov 29, 2026'. */
export function fmtRange(start, end) {
  const s = parseDate(start), e = parseDate(end);
  const o = { month: 'short', day: 'numeric' };
  return `${s.toLocaleDateString([], o)} – ${e.toLocaleDateString([], { ...o, year: 'numeric' })}`;
}
