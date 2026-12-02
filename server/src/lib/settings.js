// Settings defaults + validation (pure). Values are stored as JSON in the settings table.
import { parseHm, isYmd, dayOfWeek, mostRecentWeekday, ymd } from './time.js';
import { isValidAllowEntry } from './ip.js';

export const READ_ONLY_KEYS = new Set(['last_backup']);

export function defaultSettings(now = new Date()) {
  return {
    company_name: 'PunchClock',
    announcement: '',
    week_start_day: 0,
    pay_period_anchor: mostRecentWeekday(ymd(now), 0),
    ot_enabled: false,
    ot_weekly_threshold_hours: 40,
    rounding_minutes: 0,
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

const hm = (v) => (parseHm(v) ? [v] : [null, 'must be a time like 23:59']);

const VALIDATORS = {
  company_name: str(80, { min: 1 }),
  announcement: str(200),
  week_start_day: int(0, 6),
  pay_period_anchor: (v) => (isYmd(v) ? [v] : [null, 'must be a date YYYY-MM-DD']),
  ot_enabled: (v) => (typeof v === 'boolean' ? [v] : [null, 'must be true or false']),
  ot_weekly_threshold_hours: int(1, 168),
  rounding_minutes: (v) => {
    const n = toNumber(v);
    return [0, 5, 6, 15].includes(n) ? [n] : [null, 'must be 0, 5, 6 or 15'];
  },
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
