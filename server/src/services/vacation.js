// Vacation bank (API "Vacation bank", SCHEMA 005_vacation). Separate from PTO; counted in days.
// kind 'use' = vacation taken on a date (0.5 or 1 day, paid at days × 8 h, not in OT);
// kind 'adjust' = signed manual change to the balance of the vacation year the row is dated in (never paid).
import { tx } from '../db/index.js';
import { isYmd } from '../lib/time.js';
import { holidayEligible } from '../lib/hours.js';
import { vacationYearOf, followingYear, yearSummary, vacationBalance, vacationHours } from '../lib/vacation.js';
import { audit } from './store.js';
import { fail, badRequest } from './http.js';
import { queryEntryRows } from './entries.js';

const reasonOf = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
const invalid = (field, message) => fail(400, 'INVALID_VACATION', message, { field });
const dayWord = (n) => `${n} day${n === 1 ? '' : 's'}`;

const SELECT = `SELECT v.*, a.username AS created_by_username FROM vacation_entries v
  LEFT JOIN admins a ON a.id = v.created_by`;

export const serializeVacation = (r) => ({
  id: r.id,
  employee_id: r.employee_id,
  kind: r.kind,
  date: r.date,
  days: r.days,
  hours: vacationHours(r.kind, r.days),
  note: r.note,
  created_by_username: r.created_by_username ?? null,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

function getRow(db, id) {
  const r = db.prepare(`${SELECT} WHERE v.id = ?`).get(id);
  if (!r) fail(404, 'NOT_FOUND', 'Vacation entry not found');
  return r;
}

function getEmp(db, id) {
  const e = db.prepare(`SELECT id, created_at, active, deactivated_at, hire_date, vacation_days_per_year
    FROM employees WHERE id = ?`).get(id);
  if (!e) fail(404, 'NOT_FOUND', 'Employee not found');
  return e;
}

const rowsOf = (db, employeeId) =>
  db.prepare('SELECT id, kind, date, days FROM vacation_entries WHERE employee_id = ?').all(employeeId);

/** Year object for the vacation year containing `date` (null without hire date or before it). */
function yearFor(emp, date, rows) {
  const year = vacationYearOf(emp.hire_date, date);
  return year && yearSummary(year, emp.vacation_days_per_year, rows);
}

/** `today` = the server's local date (YYYY-MM-DD). */
export function listVacation(db, employeeId, today) {
  const emp = getEmp(db, employeeId);
  const rows = rowsOf(db, employeeId);
  const year = yearFor(emp, today, rows);
  let nextYear = null;
  if (year) {
    const next = followingYear(emp.hire_date, year);
    if (rows.some((r) => r.date >= next.start && r.date <= next.end)) nextYear = yearSummary(next, emp.vacation_days_per_year, rows);
  }
  const entries = db.prepare(`${SELECT} WHERE v.employee_id = ? ORDER BY v.date DESC, v.id DESC`).all(employeeId).map(serializeVacation);
  return { year, next_year: nextYear, entries };
}

/**
 * Current-year balance per employee: Map(id → days | null). `emps` = [{ id, hire_date, vacation_days_per_year }].
 * One query over the union of the employees' current years.
 */
export function vacationBalances(db, emps, today) {
  const years = new Map(emps.map((e) => [e.id, vacationYearOf(e.hire_date, today)]));
  const spans = [...years.values()].filter(Boolean);
  const rowsBy = new Map();
  if (spans.length) {
    const from = spans.reduce((m, y) => (y.start < m ? y.start : m), spans[0].start);
    const to = spans.reduce((m, y) => (y.end > m ? y.end : m), spans[0].end);
    for (const r of db.prepare('SELECT employee_id, kind, date, days FROM vacation_entries WHERE date >= ? AND date <= ?').all(from, to)) {
      if (!rowsBy.has(r.employee_id)) rowsBy.set(r.employee_id, []);
      rowsBy.get(r.employee_id).push(r);
    }
  }
  return new Map(emps.map((e) => [e.id, vacationBalance(e.hire_date, e.vacation_days_per_year, rowsBy.get(e.id) || [], today)]));
}

/** Summed vacation use per employee/date in [start, end]: [{ employee_id, date, days, hours }]. */
export function vacationUseInRange(db, start, end, employeeId = null) {
  const sql = `SELECT employee_id, date, SUM(days) AS days FROM vacation_entries
    WHERE kind = 'use' AND date >= ? AND date <= ? ${employeeId ? 'AND employee_id = ?' : ''}
    GROUP BY employee_id, date ORDER BY employee_id, date`;
  return db.prepare(sql).all(start, end, ...(employeeId ? [employeeId] : []))
    .map((r) => ({ employee_id: r.employee_id, date: r.date, days: r.days, hours: vacationHours('use', r.days) }));
}

function parseDays(v, kind) {
  let d = v;
  if (typeof d === 'string' && /^-?\d+(\.\d+)?$/.test(d.trim())) d = Number(d.trim());
  if (typeof d !== 'number' || !Number.isFinite(d) || Math.round(d * 2) !== d * 2) {
    invalid('days', 'days must be a number in steps of 0.5');
  }
  if (kind === 'use' && d !== 0.5 && d !== 1) invalid('days', 'Vacation used must be a full day (1) or a half day (0.5)');
  if (kind === 'adjust' && (d === 0 || d < -60 || d > 60)) invalid('days', 'An adjustment must be non-zero, between -60 and 60 days');
  return d;
}

/** Validate body → columns. `existing` = current row for PATCH (absent fields keep their value). */
function normalize(body, existing) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('Body must be a JSON object');
  const partial = !!existing;
  const out = {};
  let kind;
  if (partial) {
    if (body.kind !== undefined && body.kind !== existing.kind) invalid('kind', 'The kind of a vacation entry cannot be changed');
    kind = existing.kind;
  } else {
    if (body.kind !== 'use' && body.kind !== 'adjust') invalid('kind', "kind must be 'use' or 'adjust'");
    kind = out.kind = body.kind;
  }
  if (body.date !== undefined || !partial) {
    const d = body.date;
    if (!isYmd(d)) invalid('date', 'date must be a real calendar date YYYY-MM-DD');
    const y = Number(d.slice(0, 4));
    if (y < 2000 || y > 2100) invalid('date', 'date must be between 2000 and 2100');
    out.date = d;
  }
  if (body.days !== undefined || !partial) out.days = parseDays(body.days, kind);
  if (body.note !== undefined) {
    if (body.note !== null && typeof body.note !== 'string') invalid('note', 'note must be text');
    const n = (body.note ?? '').trim();
    if (n.length > 200) invalid('note', 'note is too long (max 200)');
    out.note = n || null;
  } else if (!partial) out.note = null;
  return out;
}

/**
 * Check the row as it would be saved: 1-day-per-date use limit (400) and warnings [{code,message}] in
 * contract order. `row` = {employee_id, kind, date, days}; `selfId` = id being edited (0 for new).
 * `dayChecks` = false skips NO_HIRE_DATE/BEFORE_HIRE/HOLIDAY/WORKED/SAME_DAY/PTO_SAME_DAY (PATCH that neither moves
 * the date nor adds days); OVER_ALLOWANCE is always checked.
 */
function evaluate(db, emp, row, selfId, dayChecks = true) {
  const warnings = [];
  const others = row.kind === 'use' && db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(days), 0) AS d FROM vacation_entries WHERE employee_id = ? AND kind = 'use' AND date = ? AND id != ?")
    .get(row.employee_id, row.date, selfId);
  if (others && others.d + row.days > 1) invalid('days', `Vacation used on ${row.date} would total more than 1 day`);
  if (!dayChecks) {
    // change-only warnings skipped (API "Vacation bank": note-only / fewer-days PATCH)
  } else if (!emp.hire_date) {
    warnings.push({ code: 'NO_HIRE_DATE', message: 'This employee has no hire date, so the vacation balance cannot be tracked' });
  } else if (row.date < emp.hire_date) {
    warnings.push({ code: 'BEFORE_HIRE', message: `${row.date} is before the hire date (${emp.hire_date})` });
  }
  const year = vacationYearOf(emp.hire_date, row.date);
  if (year) {
    const rows = rowsOf(db, row.employee_id);
    const before = yearSummary(year, emp.vacation_days_per_year, rows).balance_days;
    const after = yearSummary(year, emp.vacation_days_per_year, [...rows.filter((r) => r.id !== selfId), row]).balance_days;
    if (after < before && after < 0) {
      warnings.push({ code: 'OVER_ALLOWANCE', message: `This leaves ${dayWord(after)} of vacation for ${year.start} to ${year.end}` });
    }
  }
  if (others && dayChecks) {
    const hol = db.prepare('SELECT name, hours FROM holidays WHERE date = ?').get(row.date);
    if (hol && holidayEligible(row.date, { ...emp, active: !!emp.active })) {
      warnings.push({ code: 'HOLIDAY', message: `${row.date} is a paid holiday (${hol.name}, ${hol.hours} h)` });
    }
    if (queryEntryRows(db, { from: row.date, to: row.date, employeeId: row.employee_id }).length) {
      warnings.push({ code: 'WORKED', message: `This employee has time punches on ${row.date}` });
    }
    if (others.n > 0) warnings.push({ code: 'SAME_DAY', message: `This employee already has vacation on ${row.date}` });
    const pto = db.prepare("SELECT 1 FROM pto_entries WHERE employee_id = ? AND kind = 'use' AND date = ? LIMIT 1").get(row.employee_id, row.date);
    if (pto) warnings.push({ code: 'PTO_SAME_DAY', message: `This employee already has PTO used on ${row.date}` });
  }
  return warnings;
}

function gate(warnings, confirm) {
  if (warnings.length && confirm !== true) {
    fail(409, 'VACATION_WARNINGS', 'Please confirm: ' + warnings.map((w) => w.message).join('; '), { warnings });
  }
}

export function createVacation(ctx, employeeId, body, adminId) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    const emp = getEmp(db, employeeId);
    const cols = normalize(body, null);
    const warnings = evaluate(db, emp, { employee_id: employeeId, ...cols }, 0);
    gate(warnings, body.confirm);
    const { lastInsertRowid } = db
      .prepare('INSERT INTO vacation_entries (employee_id, kind, date, days, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(employeeId, cols.kind, cols.date, cols.days, cols.note, adminId ?? null, ts, ts);
    const entry = serializeVacation(getRow(db, Number(lastInsertRowid)));
    audit(db, { ts, adminId, action: 'vacation.create', entity: 'vacation', entityId: entry.id, after: entry, reason: reasonOf(body.reason) });
    return { vacation_entry: entry, year: yearFor(emp, entry.date, rowsOf(db, employeeId)), warnings };
  });
}

export function updateVacation(ctx, id, body, adminId) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    const cur = getRow(db, id);
    const before = serializeVacation(cur);
    const cols = normalize(body, cur);
    // Fields equal to the current value (after normalizing: "1" == 1, note trimmed/empty→null) are not changes.
    for (const k of Object.keys(cols)) if (cols[k] === cur[k]) delete cols[k];
    const keys = Object.keys(cols);
    const emp = getEmp(db, cur.employee_id);
    if (!keys.length) return { vacation_entry: before, year: yearFor(emp, cur.date, rowsOf(db, cur.employee_id)), warnings: [] };
    const row = { employee_id: cur.employee_id, kind: cur.kind, date: cur.date, days: cur.days, ...cols };
    // Hire-date and day warnings only when the date changes or days increase (note-only edits and lowering days never raise them).
    const dayChanged = cols.date !== undefined || (cols.days !== undefined && cols.days > cur.days);
    const warnings = evaluate(db, emp, row, id, dayChanged);
    gate(warnings, body.confirm);
    db.prepare(`UPDATE vacation_entries SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => cols[k]), ts, id);
    const after = serializeVacation(getRow(db, id));
    audit(db, { ts, adminId, action: 'vacation.update', entity: 'vacation', entityId: id, before, after, reason: reasonOf(body.reason) });
    return { vacation_entry: after, year: yearFor(emp, after.date, rowsOf(db, cur.employee_id)), warnings };
  });
}

export function deleteVacation(ctx, id, adminId, reason) {
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  tx(db, () => {
    const before = serializeVacation(getRow(db, id));
    db.prepare('DELETE FROM vacation_entries WHERE id = ?').run(id);
    audit(db, { ts, adminId, action: 'vacation.delete', entity: 'vacation', entityId: id, before, reason: reasonOf(reason) });
  });
}
