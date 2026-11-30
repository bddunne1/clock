// Exports: payroll CSV for a pay period; detailed punches CSV for a date range.
import { get, exportUrl } from '../api.js';
import { h, pageHead, select } from '../ui.js';
import { loadEmployees, fullName } from '../state.js';
import { fmtRange, dateStr, addDays } from '../time.js';

export async function render(root) {
  const [employees, periodsRes] = await Promise.all([
    loadEmployees('all'),
    get('/admin/periods', { count: 12 }).catch(() => ({ periods: [] })),
  ]);
  const periods = periodsRes.periods || [];
  const cur = periods.find((p) => p.current) || periods[0];
  // Default to the most recent *completed* period: that's what payroll runs on.
  const last = cur ? periods[periods.indexOf(cur) + 1] || cur : null;

  const periodSel = select('period', periods.map((p) => [`${p.start}|${p.end}`, `${p.label || fmtRange(p.start, p.end)}${p.current ? ' (current, in progress)' : ''}`]), last ? `${last.start}|${last.end}` : '');
  const payrollLink = h('a.btn.btn-primary', { download: '' }, 'Download payroll CSV');
  const tsLink = h('a.small', {}, 'Check timesheets for this period first →');
  const syncPayroll = () => {
    const [start, end] = periodSel.value.split('|');
    payrollLink.href = exportUrl('payroll.csv', { start, end });
    tsLink.href = `#/timesheets?start=${start}&end=${end}`;
  };
  periodSel.addEventListener('change', syncPayroll);
  if (periods.length) syncPayroll();

  const today = dateStr();
  const from = h('input', { type: 'date', value: cur ? cur.start : addDays(today, -13) });
  const to = h('input', { type: 'date', value: cur ? cur.end : today });
  const empSel = select('employee_id', [['', 'All employees'], ...employees.map((e) => [e.id, fullName(e) + (e.active ? '' : ' (inactive)')])], '');
  const punchesLink = h('a.btn.btn-primary', { download: '' }, 'Download punches CSV');
  const rangeErr = h('div.field-error', { hidden: true }, '"From" must be on or before "To".');
  const syncPunches = () => {
    const bad = from.value && to.value && from.value > to.value;
    rangeErr.hidden = !bad;
    punchesLink.classList.toggle('disabled', !!bad);
    punchesLink.href = exportUrl('punches.csv', { start: from.value, end: to.value, employee_id: empSel.value });
  };
  [from, to, empSel].forEach((el) => el.addEventListener('change', syncPunches));
  syncPunches();

  root.append(
    pageHead('Export'),
    h('div.grid2',
      h('section.card',
        h('h2', 'Payroll CSV'),
        h('p.muted', 'One row per employee with regular and overtime hours for a pay period. Import into ADP, Paychex or Gusto (or copy the numbers in).'),
        periods.length ? [h('label.stacked', 'Pay period', periodSel), h('div.btn-row', payrollLink), tsLink]
          : h('div.alert.alert-warn', 'No pay periods available. Check the pay-period anchor date in Settings.'),
        h('details.small', h('summary', 'Columns'), h('code.wrap', 'Employee Code, Last Name, First Name, Period Start, Period End, Regular Hours, Overtime Hours, Total Hours'))),
      h('section.card',
        h('h2', 'Detailed punches CSV'),
        h('p.muted', 'Every clock-in/out in a date range, in local time. Useful for audits or for payroll systems that import punches.'),
        h('div.filter-row', h('label.stacked', 'From', from), h('label.stacked', 'To', to), h('label.stacked', 'Employee', empSel)),
        rangeErr,
        h('div.btn-row', punchesLink),
        h('details.small', h('summary', 'Columns'), h('code.wrap', 'Employee Code, Last Name, First Name, Date, Clock In, Clock Out, Hours, In Source, Out Source, Auto Closed, Flagged')))));
}
