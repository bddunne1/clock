// Excel timesheet export (API "Pay rules + Excel timesheet"): one sheet built from the timesheet report.
import { buildXlsx, colName } from '../lib/xlsx.js';
import { addDays, dayOfWeek, parseYmd, periodLabel } from '../lib/time.js';
import { round2 } from '../lib/hours.js';
import { loadSettings } from './store.js';
import { timesheet } from './reports.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HEADER_ROW = 4;

function dateHeader(date, holiday) {
  const p = parseYmd(date);
  const label = `${DOW[dayOfWeek(date)]} ${p.m}/${p.d}`;
  return holiday ? `${label}\n${holiday.name}` : label;
}

/** → { filename, body: Buffer } */
export function timesheetXlsx(ctx, query) {
  const ts = timesheet(ctx, { start: query.start, end: query.end });
  const { company_name: company } = loadSettings(ctx.db);
  const dates = [];
  for (let d = ts.start; d <= ts.end; d = addDays(d, 1)) dates.push(d);
  const hol = new Map(ts.holidays.map((h) => [h.date, h]));
  // Day cells = worked (paid) hours; PTO and Vacation sit after Holiday and are part of Total (= paid_total).
  const totalNames = ts.ot_enabled
    ? ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']
    : ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total'];

  const rows = [
    { cells: [{ v: company, s: 'title' }], height: 22 },
    { cells: [`Pay period: ${periodLabel(ts.start, ts.end)}`] },
    { cells: [] },
    {
      cells: [{ v: 'Employee', s: 'headerLeft' }, ...dates.map((d) => ({ v: dateHeader(d, hol.get(d)), s: 'header' })),
        ...totalNames.map((v) => ({ v, s: 'header' }))],
      height: 32,
    },
  ];
  for (const e of ts.employees) {
    const byDate = new Map(e.weeks.flatMap((w) => w.days).map((d) => [d.date, d.hours]));
    const totals = ts.ot_enabled
      ? [e.regular, e.overtime, e.holiday, e.pto, e.vacation, e.paid_total]
      : [e.total, e.holiday, e.pto, e.vacation, e.paid_total];
    rows.push({
      cells: [{ v: `${e.last_name}, ${e.first_name}`, s: 'text' }, ...dates.map((d) => (byDate.get(d) ? byDate.get(d) : null)), ...totals],
    });
  }
  // Total row: SUM formula per numeric column, with the cached value so viewers without recalc see it.
  const first = HEADER_ROW + 1;
  const last = HEADER_ROW + ts.employees.length;
  const nCols = 1 + dates.length + totalNames.length;
  const totalCells = [{ v: 'Total', s: 'totalLabel' }];
  for (let c = 2; c <= nCols; c++) {
    const vals = rows.slice(HEADER_ROW).map((r) => r.cells[c - 1]).filter((v) => typeof v === 'number');
    const v = round2(vals.reduce((a, b) => a + b, 0));
    const col = colName(c);
    totalCells.push(last >= first ? { v, f: `SUM(${col}${first}:${col}${last})`, s: 'totalHours' } : { v, s: 'totalHours' });
  }
  rows.push({ cells: totalCells });

  const nameWidth = Math.min(40, Math.max(14, ...ts.employees.map((e) => e.last_name.length + e.first_name.length + 3)));
  const cols = [nameWidth, ...dates.map((d) => (hol.has(d) ? 13 : 10)), ...totalNames.map(() => 10)];
  const body = buildXlsx({ name: 'Timesheet', rows, cols, freeze: { cols: 1, rows: HEADER_ROW } }, ctx.now());
  return { filename: `timesheet-${ts.start}-to-${ts.end}.xlsx`, body };
}
