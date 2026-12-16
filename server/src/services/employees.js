// Employee CRUD (no delete — deactivate instead).
import { tx } from '../db/index.js';
import { hmacPin, isValidPinFormat } from '../lib/auth.js';
import { audit } from './store.js';
import { fail, badRequest, optStr, parseBool } from './http.js';
import { round2 } from '../lib/hours.js';
import { PTO_SIGNED_SQL } from './pto.js';
import { vacationBalances } from './vacation.js';
import { isYmd, ymd } from '../lib/time.js';

// pto_balance comes from one grouped aggregate joined in (no per-employee queries).
const SELECT = `SELECT e.*, EXISTS(SELECT 1 FROM time_entries t WHERE t.employee_id = e.id
  AND t.clock_out IS NULL AND t.deleted_at IS NULL) AS clocked_in, COALESCE(pb.balance, 0) AS pto_balance
  FROM employees e
  LEFT JOIN (SELECT employee_id, SUM(${PTO_SIGNED_SQL}) AS balance FROM pto_entries GROUP BY employee_id) pb
    ON pb.employee_id = e.id`;

/** `vacationBalance` = days left in the current vacation year (null without hire date / before it). */
export function serializeEmployee(r, vacationBalance = null) {
  return {
    id: r.id,
    employee_code: r.employee_code,
    first_name: r.first_name,
    last_name: r.last_name,
    badge_id: r.badge_id,
    has_pin: !!r.pin_hmac,
    active: !!r.active,
    message: r.message,
    deactivated_at: r.deactivated_at ?? null,
    clocked_in: !!r.clocked_in,
    pto_balance: round2(r.pto_balance ?? 0),
    hire_date: r.hire_date ?? null,
    vacation_days_per_year: r.vacation_days_per_year ?? 0,
    vacation_balance: vacationBalance,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export function getEmployeeRow(db, id) {
  return db.prepare(`${SELECT} WHERE e.id = ?`).get(id);
}

/** Serialize rows with their vacation balance as of `today` (server's local date, YYYY-MM-DD). */
function withBalances(db, rows, today) {
  const bal = vacationBalances(db, rows, today);
  return rows.map((r) => serializeEmployee(r, bal.get(r.id)));
}

export function getEmployee(db, id, today = ymd(new Date())) {
  const r = getEmployeeRow(db, id);
  if (!r) fail(404, 'NOT_FOUND', 'Employee not found');
  return withBalances(db, [r], today)[0];
}

export function listEmployees(db, { active = 'all', q = '' } = {}, today = ymd(new Date())) {
  const where = [];
  const params = [];
  if (active === '1' || active === '0') {
    where.push('e.active = ?');
    params.push(Number(active));
  }
  const term = String(q || '').trim();
  if (term) {
    const cols = ['e.first_name', 'e.last_name', "(e.first_name || ' ' || e.last_name)", 'e.employee_code', 'e.badge_id'];
    where.push(`(${cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like, like, like);
  }
  const sql = `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE, e.id`;
  return withBalances(db, db.prepare(sql).all(...params), today);
}

/** Validate + normalize body fields into DB columns. partial=true for PATCH. */
function normalize(ctx, body, partial) {
  if (!body || typeof body !== 'object') badRequest('Body must be a JSON object');
  const out = {};
  for (const f of ['first_name', 'last_name']) {
    if (body[f] === undefined && partial) continue;
    const v = optStr(body[f], f, 100);
    if (!v) badRequest(`${f} is required`, { field: f });
    out[f] = v;
  }
  for (const [f, max] of [['employee_code', 50], ['badge_id', 100], ['message', 500]]) {
    const v = optStr(body[f], f, max);
    if (v !== undefined) out[f] = v;
  }
  if (body.pin !== undefined) {
    const pin = body.pin === null || body.pin === '' ? null : typeof body.pin === 'number' ? String(body.pin) : body.pin;
    if (pin !== null && !isValidPinFormat(pin)) fail(400, 'INVALID_PIN', 'PIN must be 4 to 6 digits');
    out.pin_hmac = pin === null ? null : hmacPin(ctx.secret, pin);
  }
  if (body.active !== undefined) out.active = parseBool(body.active, 'active') ? 1 : 0;
  if (body.hire_date !== undefined) {
    const d = body.hire_date === '' ? null : body.hire_date;
    if (d !== null && (!isYmd(d) || d < '1950-01-01' || d > '2100-12-31')) {
      badRequest('hire_date must be a real date YYYY-MM-DD between 1950 and 2100, or empty', { field: 'hire_date' });
    }
    out.hire_date = d;
  }
  if (body.vacation_days_per_year !== undefined) {
    let v = body.vacation_days_per_year;
    if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim())) v = Number(v.trim());
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 60 || Math.round(v * 2) !== v * 2) {
      badRequest('vacation_days_per_year must be 0 to 60 in steps of 0.5', { field: 'vacation_days_per_year' });
    }
    out.vacation_days_per_year = v;
  }
  return out;
}

function checkUnique(db, cols, selfId) {
  const checks = [
    ['badge_id', 'DUPLICATE_BADGE', 'That badge is already assigned to another employee'],
    ['pin_hmac', 'DUPLICATE_PIN', 'That PIN is already used by another employee'],
    ['employee_code', 'DUPLICATE_CODE', 'That employee code is already used by another employee'],
  ];
  for (const [col, code, msg] of checks) {
    if (cols[col] == null) continue;
    const hit = db.prepare(`SELECT id FROM employees WHERE ${col} = ? AND id != ?`).get(cols[col], selfId ?? 0);
    if (hit) fail(409, code, msg);
  }
}

// Derived values (clocked_in, balances) are not audited; hire_date and vacation_days_per_year are.
const auditView = (emp) => emp && { ...emp, clocked_in: undefined, pto_balance: undefined, vacation_balance: undefined };

export function createEmployee(ctx, body, adminId) {
  const cols = normalize(ctx, body, false);
  const { db } = ctx;
  const ts = ctx.now().toISOString();
  return tx(db, () => {
    checkUnique(db, cols);
    const row = {
      employee_code: null, badge_id: null, pin_hmac: null, message: null, active: 1, hire_date: null, vacation_days_per_year: 0, ...cols,
    };
    const deactivatedAt = row.active ? null : ts;
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO employees (employee_code, first_name, last_name, badge_id, pin_hmac, active, message, deactivated_at,
        hire_date, vacation_days_per_year, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.employee_code, row.first_name, row.last_name, row.badge_id, row.pin_hmac, row.active, row.message, deactivatedAt,
        row.hire_date, row.vacation_days_per_year, ts, ts);
    const emp = getEmployee(db, Number(lastInsertRowid), ymd(ctx.now()));
    audit(db, { ts, adminId, action: 'employee.create', entity: 'employee', entityId: emp.id, after: auditView(emp), reason: body.reason });
    return emp;
  });
}

export function updateEmployee(ctx, id, body, adminId) {
  const { db } = ctx;
  const today = ymd(ctx.now());
  const before = getEmployee(db, id, today);
  const cols = normalize(ctx, body, true);
  // Deactivation frees the PIN and badge for reuse (same transaction + audit row); re-activating
  // does not restore them.
  if (cols.active === 0) Object.assign(cols, { pin_hmac: null, badge_id: null });
  else if (!before.active && cols.active !== 1 && (cols.pin_hmac != null || cols.badge_id != null)) {
    fail(409, 'EMPLOYEE_INACTIVE', 'Re-activate this employee before giving them a PIN or badge');
  }
  const ts = ctx.now().toISOString();
  // deactivated_at drives holiday eligibility: set on active→inactive, cleared on reactivation.
  if (before.active && cols.active === 0) cols.deactivated_at = ts;
  else if (!before.active && cols.active === 1) cols.deactivated_at = null;
  return tx(db, () => {
    checkUnique(db, cols, id);
    const keys = Object.keys(cols);
    if (!keys.length) return before;
    db.prepare(`UPDATE employees SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => cols[k]), ts, id);
    const after = getEmployee(db, id, today);
    const action = before.active && !after.active ? 'employee.deactivate' : 'employee.update';
    audit(db, { ts, adminId, action, entity: 'employee', entityId: id, before: auditView(before), after: auditView(after), reason: body.reason });
    return after;
  });
}
