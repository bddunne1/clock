// Pay periods, timesheets and CSV exports.
import { summarize, entryHours, roundedInterval, eligibleHolidays } from '../lib/hours.js';
import { isYmd, ymd, addDays, daysBetween, periodFor, periodLabel, formatLocal, roundToMinutes } from '../lib/time.js';
import { toCsv, text } from '../lib/csv.js';
import { loadSettings } from './store.js';
import { queryEntryRows, serializeEntry } from './entries.js';
import { badRequest } from './http.js';
import { holidaysInRange } from './holidays.js';
import { ptoUseInRange } from './pto.js';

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
  const employeeId = query.employee_id ? Number(query.employee_id) : null;
  const rows = queryEntryRows(db, { from: start, to: end, employeeId, overlap: true });
  const byEmp = new Map();
  for (const r of rows) {
    if (!byEmp.has(r.employee_id)) byEmp.set(r.employee_id, []);
    byEmp.get(r.employee_id).push(r);
  }
  const empSql = `SELECT * FROM employees WHERE ${employeeId ? 'id = ?' : 'active = 1'}`;
  const emps = new Map(db.prepare(empSql).all(...(employeeId ? [employeeId] : [])).map((e) => [e.id, e]));
  for (const id of byEmp.keys()) {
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
  const sorted = [...emps.values()].sort((a, b) =>
    a.last_name.localeCompare(b.last_name, undefined, { sensitivity: 'base' }) ||
    a.first_name.localeCompare(b.first_name, undefined, { sensitivity: 'base' }) || a.id - b.id);

  const employees = sorted.map((e) => {
    const list = byEmp.get(e.id) || [];
    const sum = summarize({
      entries: list, start, end,
      weekStartDay: s.week_start_day, threshold: s.ot_weekly_threshold_hours, rounding: s.rounding_minutes,
      holidays: eligibleHolidays(holidays, e),
      pto: ptoByEmp.get(e.id) || [],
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
      paid_total: sum.paid_total,
      entries: inRange.map((r) => serializeEntry(r, s.rounding_minutes)),
      // Counted by clock-in local date within the range, like `entries` (API "Reporting semantics").
      open_entries: inRange.filter((r) => !r.clock_out).length,
      flagged_entries: inRange.filter((r) => r.flagged).length,
    };
  });
  return { start, end, rounding_minutes: s.rounding_minutes, ot_threshold: s.ot_weekly_threshold_hours, holidays, employees };
}

export function payrollCsv(ctx, query) {
  const ts = timesheet(ctx, { start: query.start, end: query.end });
  const header = ['Employee Code', 'Last Name', 'First Name', 'Period Start', 'Period End', 'Regular Hours', 'Overtime Hours', 'Holiday Hours', 'PTO Hours', 'Total Hours'];
  // Total Hours = Regular + Overtime + Holiday + PTO (paid_total).
  const rows = ts.employees.map((e) => [
    text(e.employee_code), text(e.last_name), text(e.first_name), ts.start, ts.end,
    e.regular.toFixed(2), e.overtime.toFixed(2), e.holiday.toFixed(2), e.pto.toFixed(2), e.paid_total.toFixed(2),
  ]);
  return toCsv(header, rows);
}

export function punchesCsv(ctx, query) {
  const { db } = ctx;
  const { start, end } = parseRange(query);
  const rounding = loadSettings(db).rounding_minutes;
  const employeeId = query.employee_id ? Number(query.employee_id) : null;
  const rows = queryEntryRows(db, { from: start, to: end, employeeId });
  rows.sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name)
    || a.employee_id - b.employee_id || (a.clock_in < b.clock_in ? -1 : 1));
  const header = ['Employee Code', 'Last Name', 'First Name', 'Date', 'Clock In', 'Clock Out', 'Hours', 'In Source', 'Out Source', 'Auto Closed', 'Flagged'];
  const yn = (v) => (v ? 'Yes' : 'No');
  const out = rows.map((r) => {
    const iv = roundedInterval(r, rounding);
    const inAt = iv ? iv.start : roundToMinutes(new Date(r.clock_in), rounding);
    const hours = entryHours(r, rounding);
    return [
      text(r.employee_code), text(r.last_name), text(r.first_name), ymd(inAt), // Date = local date of the rounded clock-in
      formatLocal(inAt), iv ? formatLocal(iv.end) : '', hours === null ? '' : hours.toFixed(2),
      r.in_source, r.out_source || '', yn(r.auto_closed), yn(r.flagged),
    ];
  });
  return toCsv(header, out);
}
