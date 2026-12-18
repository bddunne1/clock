// Timesheet printing: "Print summary" (one landscape table for the pay period, same numbers as the Excel timesheet) and
// "Print detail" (the on-screen per-employee layout, one employee per page). The chosen layout is a class on <body>
// (print-summary | print-detail) that only matters under @media print; it is cleared on afterprint, on the next print
// click and when leaving the page (the desktop preview's printToPDF fires afterprint too, so the desktop app puts the class back for Print…).
import { h } from './ui.js';
import { fmtHours, fmtRange, fmtDateTime, parseDate, addDays, WEEKDAYS_SHORT } from './time.js';

const MODES = ['print-summary', 'print-detail'];
const r2 = (n) => Math.round(n * 100) / 100;

export function clearPrintMode() { document.body.classList.remove(...MODES); }

/** Set the print layout, then open the print dialog (the desktop app turns window.print() into its preview). */
export function printAs(mode) {
  clearPrintMode();
  document.body.classList.add(`print-${mode}`);
  window.addEventListener('afterprint', clearPrintMode, { once: true });
  window.print();
}

/**
 * Summary sheet for a timesheet response (all employees in it): employee rows × one column per date (paid worked
 * hours, blank when 0; holiday name under the date), then Worked | Regular, Overtime, then Holiday, PTO, Vacation, Total
 * (= paid_total), and a Total row that sums every column. Same content as GET /export/timesheet.xlsx.
 */
export function summarySheet(data, company) {
  const dates = [];
  for (let d = data.start; d <= data.end; d = addDays(d, 1)) dates.push(d);
  const hol = new Map((data.holidays || []).map((x) => [x.date, x]));
  const ot = data.ot_enabled === true;
  const totalNames = ot ? ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total'] : ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total'];
  const rows = (data.employees || []).map((e) => {
    const byDate = new Map(e.weeks.flatMap((w) => w.days).map((d) => [d.date, Number(d.hours) || 0]));
    const holiday = Number(e.holiday) || 0, pto = Number(e.pto) || 0, vacation = Number(e.vacation) || 0;
    const paid = e.paid_total ?? r2((Number(e.total) || 0) + holiday + pto + vacation);
    return { name: e.name, days: dates.map((d) => byDate.get(d) || 0),
      totals: ot ? [e.regular, e.overtime, holiday, pto, vacation, paid] : [e.total, holiday, pto, vacation, paid].map(Number) };
  });
  const sumCol = (get) => r2(rows.reduce((s, r) => s + (Number(get(r)) || 0), 0));
  const dayCell = (n) => h('td.num', n ? fmtHours(n) : '');
  const table = h('table.pts-table', { class: dates.length > 16 ? 'pts-long' : undefined },
    h('thead', h('tr', h('th.pts-name', 'Employee'),
      dates.map((d) => {
        const dt = parseDate(d), x = hol.get(d);
        return h('th.num', { class: x ? 'pts-hol' : undefined }, `${WEEKDAYS_SHORT[dt.getDay()]} ${dt.getMonth() + 1}/${dt.getDate()}`, x ? h('div.pts-hol-name', x.name) : null);
      }),
      totalNames.map((t) => h('th.num.pts-tot', t)))),
    h('tbody', rows.length ? rows.map((r) => h('tr', h('td.pts-name', r.name), r.days.map(dayCell),
      r.totals.map((n, i) => h('td.num.pts-tot', { class: i === r.totals.length - 1 ? 'pts-total' : undefined }, fmtHours(Number(n) || 0)))))
      : h('tr', h('td', { colspan: 1 + dates.length + totalNames.length }, 'No hours recorded in this period.'))),
    h('tfoot', h('tr', h('td.pts-name', 'Total'), dates.map((_, i) => dayCell(sumCol((r) => r.days[i]))),
      totalNames.map((_, i) => h('td.num.pts-tot', fmtHours(sumCol((r) => r.totals[i])))))));
  return h('div.ts-print-summary', { 'aria-hidden': 'true' },
    h('div.pts-head', h('div', h('div.pts-company', company), h('h1.pts-title', 'Timesheet summary'), h('div.pts-range', fmtRange(data.start, data.end))),
      h('div.pts-printed', `Printed ${fmtDateTime(new Date().toISOString())}`)),
    table);
}
