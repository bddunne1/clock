// Exports: payroll CSV for a pay period; detailed punches CSV for a date range.
import { get, exportUrl } from '../api.js';
import { h, pageHead, select, csvLink, clip } from '../ui.js';
import { loadEmployees, fullName, loadSettings, otEnabled } from '../state.js';
import { fmtRange, dateStr, addDays } from '../time.js';

export async function render(root) {
  const [employees, periodsRes] = await Promise.all([
    loadEmployees('all'),
    get('/admin/periods', { count: 12 }).catch(() => ({ periods: [] })),
    loadSettings().catch(() => null),
  ]);
  const ot = otEnabled(); // payroll.csv has an Overtime Hours column only while overtime is on
  const periods = periodsRes.periods || [];
  const cur = periods.find((p) => p.current) || periods[0];
  // Default to the most recent *completed* period: that's what payroll runs on.
  const last = cur ? periods[periods.indexOf(cur) + 1] || cur : null;

  const periodSel = select('period', periods.map((p) => [`${p.start}|${p.end}`, `${p.label || fmtRange(p.start, p.end)}${p.current ? ' (current, in progress)' : ''}`]), last ? `${last.start}|${last.end}` : '');
  const payrollLink = csvLink('Export payroll CSV', 'btn-primary');
  const tsLink = h('a.btn.btn-ghost', {}, 'Check timesheets first');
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
  const empSel = select('employee_id', [['', 'All employees'], ...employees.map((e) => [e.id, clip(fullName(e)) + (e.active ? '' : ' (inactive)'), fullName(e)])], '');
  const punchesLink = csvLink('Export punches CSV', 'btn-primary');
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
    h('section.form-section',
      h('div.form-section-head',
        h('h2', 'Payroll CSV'),
        h('p', `One row per employee with regular${ot ? ', overtime' : ''} and paid holiday hours for a pay period. Import it into ADP, Paychex or Gusto, or copy the numbers in.`)),
      h('div.form-section-body',
        periods.length ? [h('label.stacked', 'Pay period', periodSel), h('div.btn-row', payrollLink, tsLink), h('p.hint.payroll-hol', 'Now includes a Holiday Hours column for paid holidays. ', h('a', { href: '#/holidays' }, 'Manage holidays'))]
          : h('div.alert.alert-warn', 'No pay periods yet. Set the pay period start date in Settings.'),
        h('details.columns', h('summary', 'Columns in this file'), h('p.small.payroll-cols', `Employee Code, Last Name, First Name, Period Start, Period End, Regular Hours, ${ot ? 'Overtime Hours, ' : ''}Holiday Hours, Total Hours`),
          h('p.small.muted', `${ot ? '' : 'Regular Hours are all hours worked. '}Holiday Hours are the paid holidays in the period (set them on the Holidays page). Total Hours = Regular + ${ot ? 'Overtime + ' : ''}Holiday.`)))),
    h('section.form-section',
      h('div.form-section-head',
        h('h2', 'Punches CSV'),
        h('p', 'Every clock-in and clock-out in a date range, in local time. Use it for audits or for payroll systems that import punches.')),
      h('div.form-section-body',
        h('div.filter-row', h('label.stacked', 'From', from), h('label.stacked', 'To', to), h('label.stacked', 'Employee', empSel)),
        rangeErr,
        h('div.btn-row', punchesLink),
        h('details.columns', h('summary', 'Columns in this file'), h('p.small', 'Employee Code, Last Name, First Name, Date, Clock In, Clock Out, Hours, In Source, Out Source, Auto Closed, Flagged')))));
}
