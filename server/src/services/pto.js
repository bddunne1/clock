// PTO bank (API "PTO bank", SCHEMA 004_pto). One row = one change to an employee's bank, in hours.
// kind 'add' = signed credit/debit (never paid); kind 'use' = PTO taken on a date (paid, not in OT).
import { tx } from '../db/index.js';
import { isYmd } from '../lib/time.js';
import { round2, holidayEligible } from '../lib/hours.js';
import { audit } from './store.js';
import { fail, badRequest } from './http.js';
import { queryEntryRows } from './entries.js';

/** Signed effect of a row on the balance (SQL). */
export const PTO_SIGNED_SQL = "CASE WHEN kind = 'add' THEN hours ELSE -hours END";
const signed = (kind, hours) => (kind === 'add' ? hours : -hours);

const reasonOf = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
const invalid = (field, message) => fail(400, 'INVALID_PTO', message, { field });

const SELECT = `SELECT p.*, a.username AS created_by_username FROM pto_entries p
  LEFT JOIN admins a ON a.id = p.created_by`;

export const serializePto = (r) => ({
  id: r.id,
  employee_id: r.employee_id,
  kind: r.kind,
  date: r.date,
  hours: r.hours,
  note: r.note,
  created_by_username: r.created_by_username ?? null,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

function getRow(db, id) {
  const r = db.prepare(`${SELECT} WHERE p.id = ?`).get(id);
  if (!r) fail(404, 'NOT_FOUND', 'PTO entry not found');
  return r;
}

function getEmp(db, id) {
  const e = db.prepare('SELECT id, created_at, active, deactivated_at FROM employees WHERE id = ?').get(id);
  if (!e) fail(404, 'NOT_FOUND', 'Employee not found');
  return e;
}

/** Balance = adds − uses over all rows, any date (future-dated rows count). 2 dp. */
export function ptoBalance(db, employeeId) {
  const r = db.prepare(`SELECT COALESCE(SUM(${PTO_SIGNED_SQL}), 0) AS b FROM pto_entries WHERE employee_id = ?`).get(employeeId);
  return round2(r.b);
}

export function listPto(db, employeeId) {
  getEmp(db, employeeId);
  const entries = db.prepare(`${SELECT} WHERE p.employee_id = ? ORDER BY p.date DESC, p.id DESC`).all(employeeId).map(serializePto);
  return { balance: ptoBalance(db, employeeId), entries };
}

/** Summed PTO use per employee/date in [start, end]: [{employee_id, date, hours}]. */
export function ptoUseInRange(db, start, end, employeeId = null) {
  const sql = `SELECT employee_id, date, SUM(hours) AS hours FROM pto_entries
    WHERE kind = 'use' AND date >= ? AND date <= ? ${employeeId ? 'AND employee_id = ?' : ''}
    GROUP BY employee_id, date ORDER BY employee_id, date`;
  return db.prepare(sql).all(start, end, ...(employeeId ? [employeeId] : []))
    .map((r) => ({ employee_id: r.employee_id, date: r.date, hours: r.hours }));
}

function parseHours(v, kind) {
  let h = v;
  if (typeof h === 'string' && /^-?\d+(\.\d+)?$/.test(h.trim())) h = Number(h.trim());
  if (typeof h !== 'number' || !Number.isFinite(h) || Math.round(h * 4) !== h * 4) {
    invalid('hours', 'hours must be a number in steps of 0.25');
  }
  if (kind === 'use' && (h < 0.25 || h > 24)) invalid('hours', 'PTO used must be 0.25 to 24 hours');
  if (kind === 'add' && (h === 0 || h < -2000 || h > 2000)) invalid('hours', 'Hours added must be non-zero, between -2000 and 2000');
  return h;
}

/** Validate body → columns. `existing` = current row for PATCH (absent fields keep their value). */
function normalize(body, existing) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('Body must be a JSON object');
  const partial = !!existing;
  const out = {};
  let kind;
  if (partial) {
    if (body.kind !== undefined && body.kind !== existing.kind) invalid('kind', 'The kind of a PTO entry cannot be changed');
    kind = existing.kind;
  } else {
    if (body.kind !== 'add' && body.kind !== 'use') invalid('kind', "kind must be 'add' or 'use'");
    kind = out.kind = body.kind;
  }
  if (body.date !== undefined || !partial) {
    const d = body.date;
    if (!isYmd(d)) invalid('date', 'date must be a real calendar date YYYY-MM-DD');
    const y = Number(d.slice(0, 4));
    if (y < 2000 || y > 2100) invalid('date', 'date must be between 2000 and 2100');
    out.date = d;
  }
  if (body.hours !== undefined || !partial) out.hours = parseHours(body.hours, kind);
  if (body.note !== undefined) {
    if (body.note !== null && typeof body.note !== 'string') invalid('note', 'note must be text');
    const n = (body.note ?? '').trim();
    if (n.length > 200) invalid('note', 'note is too long (max 200)');
    out.note = n || null;
  } else if (!partial) out.note = null;
  return out;
}

/**
 * Check the row as it would be saved: combined-use limit (400) and warnings [{code,message}].
 * `row` = {employee_id, kind, date, hours}; `selfId` = id being edited (0 for new); `oldSigned` = its current effect.
 * `dayChecks` = false skips HOLIDAY/WORKED/SAME_DAY (PATCH that changes neither date nor hours).
 */
function evaluate(db, emp, row, selfId, oldSigned, dayChecks = true) {
  const warnings = [];
  const others = row.kind === 'use' && db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(hours), 0) AS h FROM pto_entries WHERE employee_id = ? AND kind = 'use' AND date = ? AND id != ?")
    .get(row.employee_id, row.date, selfId);
  if (others && others.h + row.hours > 24) invalid('hours', `PTO used on ${row.date} would total more than 24 hours`);
  if (others && dayChecks) {
    const hol = db.prepare('SELECT name, hours FROM holidays WHERE date = ?').get(row.date);
    if (hol && holidayEligible(row.date, { ...emp, active: !!emp.active })) {
      warnings.push({ code: 'HOLIDAY', message: `${row.date} is a paid holiday (${hol.name}, ${hol.hours} h)` });
    }
    if (queryEntryRows(db, { from: row.date, to: row.date, employeeId: row.employee_id }).length) {
      warnings.push({ code: 'WORKED', message: `This employee has time punches on ${row.date}` });
    }
    if (others.n > 0) warnings.push({ code: 'SAME_DAY', message: `This employee already has PTO used on ${row.date}` });
  }
  const delta = signed(row.kind, row.hours) - oldSigned;
  const balance = round2(ptoBalance(db, row.employee_id) + delta);
  if (delta < 0 && balance < 0) {
    warnings.unshift({ code: 'NEGATIVE_BALANCE', message: `This leaves the PTO balance at ${balance} hours` });
  }
  return warnings;
}

function gate(warnings, confirm) {
  if (warnings.length && confirm !== true) {
    fail(409, 'PTO_WARNINGS', 'Please confirm: ' + warnings.map((w) => w.message).join('; '), { warnings });
  }
}

export function createPto(ctx, employeeId, body, adminId) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    const emp = getEmp(db, employeeId);
    const cols = normalize(body, null);
    const warnings = evaluate(db, emp, { employee_id: employeeId, ...cols }, 0, 0);
    gate(warnings, body.confirm);
    const { lastInsertRowid } = db
      .prepare('INSERT INTO pto_entries (employee_id, kind, date, hours, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(employeeId, cols.kind, cols.date, cols.hours, cols.note, adminId ?? null, ts, ts);
    const entry = serializePto(getRow(db, Number(lastInsertRowid)));
    audit(db, { ts, adminId, action: 'pto.create', entity: 'pto', entityId: entry.id, after: entry, reason: reasonOf(body.reason) });
    return { pto_entry: entry, balance: ptoBalance(db, employeeId), warnings };
  });
}

export function updatePto(ctx, id, body, adminId) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    const cur = getRow(db, id);
    const before = serializePto(cur);
    const cols = normalize(body, cur);
    // Fields equal to the current value (after normalizing: "16" == 16, note trimmed/empty→null) are not changes.
    for (const k of Object.keys(cols)) if (cols[k] === cur[k]) delete cols[k];
    const keys = Object.keys(cols);
    if (!keys.length) return { pto_entry: before, balance: ptoBalance(db, cur.employee_id), warnings: [] };
    const emp = getEmp(db, cur.employee_id);
    const row = { employee_id: cur.employee_id, kind: cur.kind, date: cur.date, hours: cur.hours, ...cols };
    // Day warnings only when the date changes or hours increase (note-only edits and lowering hours never raise them).
    const dayChanged = cols.date !== undefined || (cols.hours !== undefined && cols.hours > cur.hours);
    const warnings = evaluate(db, emp, row, id, signed(cur.kind, cur.hours), dayChanged);
    gate(warnings, body.confirm);
    db.prepare(`UPDATE pto_entries SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => cols[k]), ts, id);
    const after = serializePto(getRow(db, id));
    audit(db, { ts, adminId, action: 'pto.update', entity: 'pto', entityId: id, before, after, reason: reasonOf(body.reason) });
    return { pto_entry: after, balance: ptoBalance(db, cur.employee_id), warnings };
  });
}

export function deletePto(ctx, id, adminId, reason) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  tx(db, () => {
    const before = serializePto(getRow(db, id));
    db.prepare('DELETE FROM pto_entries WHERE id = ?').run(id);
    audit(db, { ts, adminId, action: 'pto.delete', entity: 'pto', entityId: id, before, reason: reasonOf(reason) });
  });
}
