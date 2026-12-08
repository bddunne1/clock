// Kiosk punch: identify employee (badge or PIN), toggle IN/OUT, enforce debounce + PIN lockout.
import { tx } from '../db/index.js';
import { hmacPin, isValidPinFormat } from '../lib/auth.js';
import { hoursOnDate, payRules } from '../lib/hours.js';
import { ymd, addDays } from '../lib/time.js';
import { loadSettings } from './store.js';
import { queryEntryRows } from './entries.js';
import { fail, badRequest } from './http.js';

/** Returns { emp, source } where source is how the employee was identified ('badge' | 'pin'). */
function identify(ctx, method, value, ip) {
  const { db } = ctx;
  if (method === 'badge') {
    const badge = value.trim();
    const emp = badge && db.prepare('SELECT * FROM employees WHERE badge_id = ?').get(badge);
    if (emp) return { emp, source: 'badge' };
    // A fast typist's PIN + Enter looks like a badge scan: retry 4–6 digit unknown badges as a PIN.
    if (!isValidPinFormat(badge)) fail(404, 'UNKNOWN_BADGE', 'Badge not recognized. Please see your manager.');
  }
  const wait = ctx.pinLimiter.blockedFor(ip);
  if (wait) fail(429, 'LOCKED_OUT', `Too many wrong PINs. Try again in ${wait} seconds.`, { retry_after: wait });
  const pin = value.trim();
  const emp = isValidPinFormat(pin) ? db.prepare('SELECT * FROM employees WHERE pin_hmac = ?').get(hmacPin(ctx.secret, pin)) : null;
  if (!emp) {
    const locked = ctx.pinLimiter.fail(ip);
    if (locked) fail(429, 'LOCKED_OUT', `Too many wrong PINs. Try again in ${locked} seconds.`, { retry_after: locked });
    fail(401, 'WRONG_PIN', 'Wrong PIN. Please try again.');
  }
  // A correct PIN does not erase earlier failures (else an own PIN could be interleaved to guess freely).
  return { emp, source: 'pin' };
}

export function punch(ctx, body, ip) {
  const { method, value } = body || {};
  if (!['badge', 'pin'].includes(method) || typeof value !== 'string' || !value.trim() || value.length > 200) {
    badRequest('Expected { method: "badge"|"pin", value: string }');
  }
  const { db } = ctx;
  const { emp, source } = identify(ctx, method, value, ip);
  if (!emp.active) fail(403, 'INACTIVE', 'This employee is inactive. Please see your manager.');

  const settings = loadSettings(db);
  const now = ctx.now();
  const ts = now.toISOString();

  return tx(db, () => {
    const lastPunch = db.prepare(`SELECT MAX(CASE WHEN clock_out IS NOT NULL AND out_source != 'auto'
      THEN clock_out ELSE clock_in END) AS t FROM time_entries
      WHERE employee_id = ? AND deleted_at IS NULL`).get(emp.id)?.t;
    if (lastPunch) {
      const elapsed = (now - new Date(lastPunch)) / 1000;
      const min = settings.min_punch_interval_seconds;
      if (elapsed >= 0 && elapsed < min) {
        const retry = Math.ceil(min - elapsed);
        fail(409, 'TOO_SOON', `You just punched. Please wait ${retry} seconds.`, { retry_after: retry });
      }
    }
    const open = db.prepare(`SELECT id FROM time_entries WHERE employee_id = ? AND clock_out IS NULL
      AND deleted_at IS NULL`).get(emp.id);
    let action, entryId;
    if (open) {
      db.prepare('UPDATE time_entries SET clock_out = ?, out_source = ?, updated_at = ? WHERE id = ?').run(ts, source, ts, open.id);
      action = 'OUT';
      entryId = open.id;
    } else {
      const r = db.prepare(`INSERT INTO time_entries (employee_id, clock_in, in_source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)`).run(emp.id, ts, source, ts, ts);
      action = 'IN';
      entryId = Number(r.lastInsertRowid);
    }
    const today = ymd(now);
    // From yesterday so a shift that crossed midnight is evaluated as a whole day (pay rules).
    const rows = queryEntryRows(db, { from: addDays(today, -1), to: today, employeeId: emp.id, overlap: true });
    return {
      action,
      time: ts,
      entry_id: entryId,
      employee: { id: emp.id, first_name: emp.first_name, last_name: emp.last_name },
      message: emp.message || null,
      announcement: settings.announcement || null,
      hours_today: hoursOnDate(rows, today, payRules(settings)),
    };
  });
}
