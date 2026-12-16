// Export: the Excel timesheet for a pay period (docs/API.md "Pay rules + Excel timesheet"; CSV exports are gone).
import { get, exportUrl } from '../api.js';
import { h, pageHead, select, downloadLink } from '../ui.js';
import { loadSettings, otEnabled } from '../state.js';
import { fmtRange } from '../time.js';

export async function render(root) {
  const [periodsRes] = await Promise.all([
    get('/admin/periods', { count: 12 }).catch(() => ({ periods: [] })),
    loadSettings().catch(() => null),
  ]);
  const ot = otEnabled(); // Regular/Overtime columns only while overtime is on
  const periods = periodsRes.periods || [];
  const cur = periods.find((p) => p.current) || periods[0];

  const periodSel = select('period', periods.map((p) => [`${p.start}|${p.end}`, `${p.label || fmtRange(p.start, p.end)}${p.current ? ' (current)' : ''}`]), cur ? `${cur.start}|${cur.end}` : '');
  const xlsxLink = downloadLink('Download Excel timesheet', 'btn-primary');
  const tsLink = h('a.btn.btn-ghost', {}, 'Check timesheets first');
  const sync = () => {
    const [start, end] = periodSel.value.split('|');
    xlsxLink.href = exportUrl('timesheet.xlsx', { start, end });
    tsLink.href = `#/timesheets?start=${start}&end=${end}`;
  };
  periodSel.addEventListener('change', sync);
  if (periods.length) sync();

  const totals = ot ? 'Regular, Overtime, Holiday, PTO, Vacation and Total' : 'Worked, Holiday, PTO, Vacation and Total';
  root.append(
    pageHead('Export'),
    h('section.form-section.export-xlsx',
      h('div.form-section-head',
        h('h2', 'Timesheet (Excel)'),
        h('p', 'One row per employee with paid hours for each day of the pay period. Type the totals into Paychex.')),
      h('div.form-section-body',
        periods.length ? [h('label.stacked', 'Pay period', periodSel), h('div.btn-row', xlsxLink, tsLink)]
          : h('div.alert.alert-warn', 'No pay periods yet. Set the pay period start date in Settings.'),
        h('div.columns',
          h('p.small.xlsx-cols', `Columns: Employee, a column per day, then ${totals} hours. The last row is the grand total.`),
          h('p.small.muted', `Hours are paid hours, after the pay rules in Settings. Holiday hours come from the `, h('a', { href: '#/holidays' }, 'Holidays'),
            ` page. PTO is the PTO used in the period (record it on each employee: Employees, then Edit; hours added to a PTO bank are never paid). Vacation is the vacation taken in the period, 8 h a full day and 4 h a half day (record it on each employee too). Total = ${ot ? 'Regular + Overtime' : 'Worked'} + Holiday + PTO + Vacation.`)))));
}
