// Time entry queries + admin edits (every change audited with a reason).
import { tx } from '../db/index.js';
import { entryHours } from '../lib/hours.js';
import { toIso, localRangeToIso, isYmd } from '../lib/time.js';
import { audit, loadSettings } from './store.js';
import { fail, badRequest, requireReason } from './http.js';

const SELECT = `SELECT t.*, e.first_name, e.last_name, e.employee_code FROM time_entries t
  JOIN employees e ON e.id = t.employee_id`;

export function serializeEntry(r, rounding = 0) {
  return {
    id: r.id,
    employee_id: r.employee_id,
    employee_name: `${r.first_name} ${r.last_name}`,
    clock_in: r.clock_in,
    clock_out: r.clock_out,
    in_source: r.in_source,
    out_source: r.out_source,
    auto_closed: !!r.auto_closed,
    flagged: !!r.flagged,
    flag_reason: r.flag_reason,
    hours: entryHours(r, rounding),
  };
}

/** Raw rows. Filters by clock_in local date (inclusive) unless overlap=true (any overlap with range). */
export function queryEntryRows(db, { from, to, employeeId, flagged, overlap = false, newestFirst = false } = {}) {
  const where = ['t.deleted_at IS NULL'];
  const params = [];
  const r = localRangeToIso(from, to);
  if (overlap) {
    if (r.to) { where.push('t.clock_in < ?'); params.push(r.to); }
    if (r.from) { where.push('(t.clock_out IS NULL OR t.clock_out > ?)'); params.push(r.from); }
  } else {
    if (r.from) { where.push('t.clock_in >= ?'); params.push(r.from); }
    if (r.to) { where.push('t.clock_in < ?'); params.push(r.to); }
  }
  if (employeeId) { where.push('t.employee_id = ?'); params.push(employeeId); }
  if (flagged) where.push('t.flagged = 1');
  return db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${newestFirst ? 't.clock_in DESC, t.id DESC' : 't.clock_in, t.id'}`).all(...params);
}

export function listEntries(db, query) {
  const { from, to } = query;
  if ((from && !isYmd(from)) || (to && !isYmd(to))) badRequest('from/to must be dates YYYY-MM-DD');
  const employeeId = query.employee_id ? Number(query.employee_id) : null;
  const rounding = loadSettings(db).rounding_minutes;
  const flagged = query.flagged === '1' || query.flagged === 'true';
  // The review queue (flagged, no range) lists every flagged entry, newest first.
  const newestFirst = flagged && !from && !to;
  return queryEntryRows(db, { from, to, employeeId, flagged, newestFirst }).map((r) => serializeEntry(r, rounding));
}

function getRow(db, id) {
  const r = db.prepare(`${SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`).get(id);
  if (!r) fail(404, 'NOT_FOUND', 'Time entry not found');
  return r;
}

export function getEntry(db, id) {
  return serializeEntry(getRow(db, id), loadSettings(db).rounding_minutes);
}

/** Validate a proposed interval for employeeId (excluding entry selfId). */
function checkInterval(ctx, employeeId, clockIn, clockOut, selfId = 0) {
  const { db } = ctx;
  // Compare numerically: ISO strings with expanded years ('+010000-…') don't sort lexically.
  const inMs = Date.parse(clockIn);
  const outMs = clockOut ? Date.parse(clockOut) : null;
  if (clockOut && outMs <= inMs) fail(400, 'INVALID_RANGE', 'Clock-out must be after clock-in');
  const limit = ctx.now().getTime() + 60_000;
  if (inMs > limit || (clockOut && outMs > limit)) fail(400, 'INVALID_RANGE', 'Times cannot be in the future');
  if (!clockOut) {
    const open = db.prepare(`SELECT id FROM time_entries WHERE employee_id = ? AND clock_out IS NULL
      AND deleted_at IS NULL AND id != ?`).get(employeeId, selfId);
    if (open) fail(409, 'ALREADY_OPEN', 'This employee already has an open entry (still clocked in)');
  }
  const hit = db.prepare(`SELECT id FROM time_entries WHERE employee_id = ? AND deleted_at IS NULL AND id != ?
      AND clock_in < ? AND (clock_out IS NULL OR clock_out > ?)`)
    .get(employeeId, selfId, clockOut || '9999-12-31T00:00:00.000Z', clockIn);
  if (hit) fail(409, 'OVERLAP', 'This overlaps another time entry for the same employee', { entry_id: hit.id });
}

const ISO_DATETIME = /^(\d{4}|[+-]\d{6})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;

/** Strict ISO-8601 date-time check (no rollover: no Feb 30, no 24:00). */
function isIsoDateTime(s) {
  const m = ISO_DATETIME.exec(s);
  if (!m) return false;
  const [y, mo, d, h] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const dim = new Date(Date.UTC(2000, mo, 0)).getUTCDate() - (mo === 2 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 1 : 0);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= dim && h <= 23;
}

function parseTime(v, field, { nullable = false } = {}) {
  if (v === null || v === '') {
    if (nullable) return null;
    badRequest(`${field} is required`, { field });
  }
  // Full ISO-8601 date + time only; Date.parse alone accepts things like "1" or "Dec 4".
  const iso = typeof v === 'string' && isIsoDateTime(v.trim()) ? toIso(v.trim()) : null;
  if (!iso) badRequest(`${field} must be a full ISO-8601 date and time, e.g. 2026-11-30T14:00:00.000Z`, { field });
  // Keeps stored ISO strings 4-digit-year so SQL (lexical) range/overlap queries stay correct.
  const year = new Date(iso).getUTCFullYear();
  if (year < 2000 || year > 2100) fail(400, 'INVALID_RANGE', `${field} must be between the years 2000 and 2100`, { field });
  return iso;
}

export function createEntry(ctx, body, adminId) {
  const { db } = ctx;
  const reason = requireReason(body);
  const employeeId = Number(body.employee_id);
  if (!Number.isInteger(employeeId) || !db.prepare('SELECT id FROM employees WHERE id = ?').get(employeeId)) {
    badRequest('employee_id must be an existing employee', { field: 'employee_id' });
  }
  const clockIn = parseTime(body.clock_in, 'clock_in');
  const clockOut = body.clock_out === undefined ? null : parseTime(body.clock_out, 'clock_out', { nullable: true });
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    checkInterval(ctx, employeeId, clockIn, clockOut);
    const { lastInsertRowid } = db.prepare(`INSERT INTO time_entries
      (employee_id, clock_in, clock_out, in_source, out_source, created_at, updated_at)
      VALUES (?, ?, ?, 'admin', ?, ?, ?)`).run(employeeId, clockIn, clockOut, clockOut ? 'admin' : null, ts, ts);
    const entry = getEntry(db, Number(lastInsertRowid));
    audit(db, { ts, adminId, action: 'entry.create', entity: 'entry', entityId: entry.id, after: entry, reason });
    return entry;
  });
}

export function updateEntry(ctx, id, body, adminId) {
  const { db } = ctx;
  const reason = requireReason(body);
  const row = getRow(db, id);
  const before = getEntry(db, id);
  const clockIn = body.clock_in === undefined ? row.clock_in : parseTime(body.clock_in, 'clock_in');
  const clockOut = body.clock_out === undefined ? row.clock_out : parseTime(body.clock_out, 'clock_out', { nullable: true });
  const keepFlag = body.keep_flag === true;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    checkInterval(ctx, row.employee_id, clockIn, clockOut, id);
    const inSource = clockIn !== row.clock_in ? 'admin' : row.in_source;
    const outSource = clockOut === null ? null : clockOut !== row.clock_out ? 'admin' : row.out_source;
    db.prepare(`UPDATE time_entries SET clock_in = ?, clock_out = ?, in_source = ?, out_source = ?,
      flagged = ?, updated_at = ? WHERE id = ?`)
      .run(clockIn, clockOut, inSource, outSource, keepFlag ? row.flagged : 0, ts, id);
    const after = getEntry(db, id);
    audit(db, { ts, adminId, action: 'entry.update', entity: 'entry', entityId: id, before, after, reason });
    return after;
  });
}

export function deleteEntry(ctx, id, body, adminId) {
  const { db } = ctx;
  const reason = requireReason(body);
  const before = getEntry(db, id);
  const ts = ctx.now().toISOString();
  tx(db, () => {
    db.prepare('UPDATE time_entries SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
    audit(db, { ts, adminId, action: 'entry.delete', entity: 'entry', entityId: id, before, reason });
  });
}

export function resolveEntry(ctx, id, body, adminId) {
  const { db } = ctx;
  const before = getEntry(db, id);
  const ts = ctx.now().toISOString();
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : null;
  return tx(db, () => {
    db.prepare('UPDATE time_entries SET flagged = 0, updated_at = ? WHERE id = ?').run(ts, id);
    const after = getEntry(db, id);
    audit(db, { ts, adminId, action: 'entry.resolve', entity: 'entry', entityId: id, before, after, reason });
    return after;
  });
}
