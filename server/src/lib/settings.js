// Settings defaults + validation (pure). Values are stored as JSON in the settings table.
import { parseHm, isYmd, dayOfWeek, mostRecentWeekday, ymd } from './time.js';
import { isValidAllowEntry } from './ip.js';

export const READ_ONLY_KEYS = new Set(['last_backup']);
/** Settings that no longer exist: removed from the DB at startup, never returned, PATCH → INVALID_SETTING. */
export const OBSOLETE_KEYS = ['rounding_minutes', 'late_penalty_minutes'];

export function defaultSettings(now = new Date()) {
  return {
    company_name: 'PunchClock',
    announcement: '',
    week_start_day: 0,
    pay_period_anchor: mostRecentWeekday(ymd(now), 0),
    ot_enabled: false,
    ot_weekly_threshold_hours: 40,
    close_time: '17:00',
    close_time_friday: '14:30',
    close_grace_minutes: 10,
    lunch_minutes: 30,
    lunch_after_hours: 6,
    lunch_after_hours_friday: 7,
    start_rule_enabled: true,
    early_start_time: '08:00',
    early_start_grace_minutes: 10,
    open_time: '08:30',
    late_window_minutes: 10,
    auto_clockout_time: '23:59',
    min_punch_interval_seconds: 60,
    kiosk_confirm_seconds: 4,
    kiosk_allowed_ips: ['127.0.0.1', '::1'],
    backup_dir: '',
    backup_time: '02:00',
    backup_keep: 30,
    last_backup: null,
  };
}

const str = (max, { min = 0 } = {}) => (v) => {
  if (typeof v !== 'string') return [null, 'must be text'];
  const s = v.trim();
  if (s.length < min) return [null, min === 1 ? 'is required' : `must be at least ${min} characters`];
  if (s.length > max) return [null, `must be at most ${max} characters`];
  return [s];
};

// Numbers: a JSON number, or a string of digits only (surrounding spaces allowed). No "", "0x10", "1e1", "1.5".
const toNumber = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && /^\d{1,9}$/.test(v.trim())) return Number(v.trim());
  return NaN;
};

const int = (lo, hi) => (v) => {
  const n = toNumber(v);
  if (!Number.isInteger(n) || n < lo || n > hi) return [null, `must be a whole number from ${lo} to ${hi}`];
  return [n];
};

/** Absolute path with nothing left to resolve: POSIX "/…"; Windows "C:\…" or UNC "\\server\share…". */
export function isAbsoluteDir(p, platform = process.platform) {
  if (platform === 'win32') return /^[a-zA-Z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/]+[\\/][^\\/]+/.test(p);
  return p.startsWith('/');
}

const backupDir = (v) => {
  const [s, err] = str(500)(v);
  if (err) return [null, err];
  if (s && !isAbsoluteDir(s)) return [null, 'must be a full folder path (for example D:\\Backups), or empty for the default'];
  return [s];
};

const bool = (v) => (typeof v === 'boolean' ? [v] : [null, 'must be true or false']);

const hm = (v) => (parseHm(v) ? [v] : [null, 'must be a time like 17:00 (24-hour HH:MM)']);

const VALIDATORS = {
  company_name: str(80, { min: 1 }),
  announcement: str(200),
  week_start_day: int(0, 6),
  pay_period_anchor: (v) => (isYmd(v) ? [v] : [null, 'must be a date YYYY-MM-DD']),
  ot_enabled: bool,
  ot_weekly_threshold_hours: int(1, 168),
  close_time: hm,
  close_time_friday: hm,
  close_grace_minutes: int(0, 120),
  lunch_minutes: int(0, 120),
  lunch_after_hours: int(0, 24),
  lunch_after_hours_friday: int(0, 24),
  start_rule_enabled: bool,
  early_start_time: hm,
  early_start_grace_minutes: int(0, 120),
  open_time: hm,
  late_window_minutes: int(0, 120),
  auto_clockout_time: hm,
  min_punch_interval_seconds: int(0, 3600),
  kiosk_confirm_seconds: int(1, 60),
  kiosk_allowed_ips: (v) => {
    const list = typeof v === 'string' ? v.split(/[\s,]+/) : v;
    if (!Array.isArray(list)) return [null, 'must be a list of IP addresses'];
    const clean = list.map((x) => (typeof x === 'string' ? x.trim() : x)).filter((x) => x !== '');
    if (!clean.length) return [null, 'must contain at least one IP address'];
    const bad = clean.find((x) => !isValidAllowEntry(x));
    if (bad !== undefined) return [null, `"${bad}" is not a valid IP address or IPv4 CIDR range`];
    return [clean];
  },
  backup_dir: backupDir,
  backup_time: hm,
  backup_keep: int(1, 365),
};

const START_FIELDS = ['early_start_time', 'early_start_grace_minutes', 'open_time'];

/** Minutes after midnight of an 'HH:MM' value. */
const hmMinutes = (v) => {
  const t = parseHm(v);
  return t ? t.h * 60 + t.m : NaN;
};

/**
 * Start-of-day cross-check on the merged settings (API "Start-of-day rule"): E + G < O, else the error
 * names the first of early_start_time, early_start_grace_minutes, open_time present in the PATCH body.
 * Only checked when the PATCH touches one of those three keys, so unrelated saves never fail on it.
 */
function checkStartRule(patch, merged) {
  const field = START_FIELDS.find((k) => Object.hasOwn(patch, k));
  if (!field) return null;
  const e = hmMinutes(merged.early_start_time);
  const o = hmMinutes(merged.open_time);
  if (e + merged.early_start_grace_minutes < o) return null;
  return {
    ok: false,
    field,
    message: 'early_start_time plus early_start_grace_minutes must be before open_time',
  };
}

/**
 * Validate a partial patch against current settings.
 * Returns { ok: true, values } or { ok: false, field, message }.
 * If week_start_day changes without an anchor, the anchor moves back to the nearest matching weekday.
 */
export function validatePatch(patch, current) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, field: null, message: 'Body must be an object of settings' };
  }
  const values = {};
  for (const [key, raw] of Object.entries(patch)) {
    const v = VALIDATORS[key];
    if (!v) {
      const why = READ_ONLY_KEYS.has(key) ? 'is read-only' : 'is not a known setting';
      return { ok: false, field: key, message: `${key} ${why}` };
    }
    const [val, err] = v(raw);
    if (err) return { ok: false, field: key, message: `${key} ${err}` };
    values[key] = val;
  }
  const startErr = checkStartRule(patch, { ...current, ...values });
  if (startErr) return startErr;
  const wsd = values.week_start_day ?? current.week_start_day;
  if ('pay_period_anchor' in values) {
    if (dayOfWeek(values.pay_period_anchor) !== wsd) {
      return { ok: false, field: 'pay_period_anchor', message: 'pay_period_anchor must fall on the week start day' };
    }
  } else if ('week_start_day' in values && dayOfWeek(current.pay_period_anchor) !== wsd) {
    values.pay_period_anchor = mostRecentWeekday(current.pay_period_anchor, wsd);
  }
  return { ok: true, values };
}
