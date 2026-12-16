// Pay periods and the timesheet report (pay rules applied; see lib/hours.js applyPayRules).
import { summarize, eligibleHolidays, payRules } from '../lib/hours.js';
import { isYmd, ymd, addDays, daysBetween, periodFor, periodLabel, localRangeToIso } from '../lib/time.js';
import { loadSettings } from './store.js';
import { queryEntryRows, serializeEntry } from './entries.js';
import { badRequest } from './http.js';
import { holidaysInRange } from './holidays.js';
import { ptoUseInRange } from './pto.js';
import { vacationUseInRange } from './vacation.js';

export function listPeriods(ctx, count = 8) {
  const n = Math.min(Math.max(Number.parseInt(count, 10) || 8, 1), 100);
  const { pay_period_anchor: anchor } = loadSettings(ctx.db);
  const cur = periodFor(ymd(ctx.now()), anchor);
  const periods = [];
  for (let i = 0; i < n; i++) {
    const start = addDays(cur.start, -14 * i);
    const end = addDays(start, 13);
    periods.push({ start, end, label: periodLabel(start, end), current: i === 0 });
  }
  return periods;
}

export function parseRange(query) {
  const { start, end } = query;
  if (!isYmd(start) || !isYmd(end)) badRequest('start and end must be dates YYYY-MM-DD');
  if (end < start) badRequest('end must be on or after start');
  if (daysBetween(start, end) > 400) badRequest('Range too long (max 400 days)');
  return { start, end };
}

export function timesheet(ctx, query) {
  const { db } = ctx;
  const { start, end } = parseRange(query);
  const s = loadSettings(db);
  const otEnabled = s.ot_enabled === true;
  const threshold = otEnabled ? s.ot_weekly_threshold_hours : null; // null = no overtime (API "Overtime on/off")
  const employeeId = query.employee_id ? Number(query.employee_id) : null;
  const rules = payRules(s);
  // Fetched from the day before so the pay rules see the whole clock-in day of a shift crossing into
  // the range; only employees with an entry overlapping the range itself are listed because of it.
  const rows = queryEntryRows(db, { from: addDays(start, -1), to: end, employeeId, overlap: true });
  const bounds = localRangeToIso(start, end);
  const byEmp = new Map();
  const present = new Set();
  for (const r of rows) {
    if (!byEmp.has(r.employee_id)) byEmp.set(r.employee_id, []);
    byEmp.get(r.employee_id).push(r);
    if (Date.parse(r.clock_in) < Date.parse(bounds.to) && (!r.clock_out || Date.parse(r.clock_out) > Date.parse(bounds.from))) {
      present.add(r.employee_id);
    }
  }
  const empSql = `SELECT * FROM employees WHERE ${employeeId ? 'id = ?' : 'active = 1'}`;
  const emps = new Map(db.prepare(empSql).all(...(employeeId ? [employeeId] : [])).map((e) => [e.id, e]));
  for (const id of present) {
    if (!emps.has(id)) emps.set(id, db.prepare('SELECT * FROM employees WHERE id = ?').get(id));
  }
  const holidays = holidaysInRange(db, start, end);
  // Inactive employees still owed holiday pay in this range (deactivated after a holiday) are listed too,
  // so payroll pays them.
  if (!employeeId && holidays.length) {
    for (const e of db.prepare('SELECT * FROM employees WHERE active = 0').all()) {
      if (!emps.has(e.id) && eligibleHolidays(holidays, e).length) emps.set(e.id, e);
    }
  }
  // PTO use in range is paid, so those employees (inactive included) are listed too.
  const ptoByEmp = new Map();
  for (const p of ptoUseInRange(db, start, end, employeeId)) {
    if (!ptoByEmp.has(p.employee_id)) ptoByEmp.set(p.employee_id, []);
    ptoByEmp.get(p.employee_id).push(p);
    if (!emps.has(p.employee_id)) emps.set(p.employee_id, db.prepare('SELECT * FROM employees WHERE id = ?').get(p.employee_id));
  }
  // Vacation use in range is paid too: same rule as PTO.
  const vacByEmp = new Map();
  for (const v of vacationUseInRange(db, start, end, employeeId)) {
    if (!vacByEmp.has(v.employee_id)) vacByEmp.set(v.employee_id, []);
    vacByEmp.get(v.employee_id).push(v);
    if (!emps.has(v.employee_id)) emps.set(v.employee_id, db.prepare('SELECT * FROM employees WHERE id = ?').get(v.employee_id));
  }
  const sorted = [...emps.values()].sort((a, b) =>
    a.last_name.localeCompare(b.last_name, undefined, { sensitivity: 'base' }) ||
    a.first_name.localeCompare(b.first_name, undefined, { sensitivity: 'base' }) || a.id - b.id);

  const employees = sorted.map((e) => {
    const list = byEmp.get(e.id) || [];
    const sum = summarize({
      entries: list, start, end,
      weekStartDay: s.week_start_day, threshold, rules,
      holidays: eligibleHolidays(holidays, e),
      pto: ptoByEmp.get(e.id) || [],
      vacation: vacByEmp.get(e.id) || [],
    });
    const inRange = list.filter((r) => {
      const d = ymd(new Date(r.clock_in));
      return d >= start && d <= end;
    });
    return {
      employee_id: e.id,
      employee_code: e.employee_code,
      name: `${e.first_name} ${e.last_name}`,
      first_name: e.first_name,
      last_name: e.last_name,
      weeks: sum.weeks,
      regular: sum.regular,
      overtime: sum.overtime,
      total: sum.total,
      holiday: sum.holiday,
      pto: sum.pto,
      vacation: sum.vacation,
      paid_total: sum.paid_total,
      entries: inRange.map((r) => ({
        ...serializeEntry(r), paid_clock_in: sum.paidIn.get(r) ?? r.clock_in, paid_clock_out: sum.paidOut.get(r) ?? null,
      })),
      // Counted by clock-in local date within the range, like `entries` (API "Reporting semantics").
      open_entries: inRange.filter((r) => !r.clock_out).length,
      flagged_entries: inRange.filter((r) => r.flagged).length,
    };
  });
  return { start, end, rules, ot_enabled: otEnabled, ot_threshold: threshold, holidays, employees };
}
