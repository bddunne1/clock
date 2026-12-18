// Timesheets: pay period → per employee per week regular/OT, daily breakdown, printable.
// Overtime off (`ot_enabled: false`, docs/API.md): no OT columns/labels anywhere; Regular = worked hours.
// Pay rules: day `hours` are paid hours; a collapsible "Pay rules" row per week explains first clock-in rounding (late = paid from the end of the late window),
// clock-outs rounded back just before closing, missed punches (auto clock-out, paid up to it unless edited; warning color + Fix link),
// lunch deductions and punched → paid hours. "Show punches" rows have Edit / Delete (reason required, screen only). Open/closed for all rows is kept in localStorage.
import { get, exportUrl, errorText } from '../api.js';
import { h, fill, pageHead, toast, select, badge, downloadLink, nameCell, clip, busy } from '../ui.js';
import { routeParams, setRouteParams, loadEmployees, loadSettings, fullName, state } from '../state.js';
import { fmtHours, fmtRange, fmtTime, fmtDate, fmtDateTime, parseDate, addDays, WEEKDAYS_SHORT, localDateOf } from '../time.js';
import { rulesLine, dayAdjustments, weekAdjSummary, signedHours } from '../pay-rules.js';
import { editEntry, deleteEntry } from '../entry-actions.js';
import { summarySheet, printAs, clearPrintMode } from '../print-summary.js';

const ADJ_KEY = 'pc.ts.payRulesOpen'; // '1' = show pay rule details in every week
const adjOpen = () => { try { return localStorage.getItem(ADJ_KEY) === '1'; } catch { return false; } };
function setAdjOpen(row, open) {
  row.classList.toggle('open', open);
  const b = row.querySelector('.ts-adj-toggle');
  b.setAttribute('aria-expanded', String(open));
  b.title = open ? 'Hide pay rule details for this week' : 'Show pay rule details for this week';
}

// Holiday (P3.6), PTO (P3.7) and vacation hours: regular/overtime/total stay *worked* hours; paid_total adds holiday + PTO + vacation.
const holHours = (x) => Number(x && x.holiday) || 0;
const ptoHours = (x) => Number(x && x.pto) || 0;
const vacHours = (x) => Number(x && x.vacation) || 0;
const vacTitle = (n) => (Number(n) === 8 ? 'Vacation: full day' : Number(n) === 4 ? 'Vacation: half day' : undefined);
const paidTotal = (e) => (e.paid_total ?? (Number(e.total) || 0) + holHours(e) + ptoHours(e) + vacHours(e));

export async function render(root) {
  const params = routeParams();
  const [employees, periodsRes] = await Promise.all([
    loadEmployees('all'),
    get('/admin/periods', { count: 12 }),
    loadSettings().catch(() => null),
  ]);
  const periods = periodsRes.periods || [];
  const cur = periods.find((p) => p.current) || periods[0];
  const initial = params.start ? `${params.start}|${params.end}` : cur ? `${cur.start}|${cur.end}` : 'custom';
  const opts = periods.map((p) => [`${p.start}|${p.end}`, `${p.label || fmtRange(p.start, p.end)}${p.current ? ' (current)' : ''}`]);
  if (params.start && !opts.some(([v]) => v === initial)) opts.unshift([initial, fmtRange(params.start, params.end)]);
  opts.push(['custom', 'Custom range']);

  const periodSel = select('period', opts, initial);
  const cStart = h('input', { type: 'date', value: params.start || '' });
  const cEnd = h('input', { type: 'date', value: params.end || '' });
  const customBox = h('span.custom-range', { hidden: initial !== 'custom' }, h('label.stacked', 'From', cStart), h('label.stacked', 'To', cEnd));
  const empSel = select('employee_id', [['', 'All employees'], ...employees.map((e) => [e.id, clip(fullName(e)) + (e.active ? '' : ' (inactive)'), fullName(e)])], params.employee_id || '');
  const showDays = h('input', { type: 'checkbox', checked: params.days !== '0' });
  const showPunches = h('input', { type: 'checkbox', checked: params.punches === '1' });
  const xlsxLink = downloadLink('Download Excel', 'btn-ghost');
  xlsxLink.title = 'Excel timesheet for this period (all employees)';
  const out = h('div.timesheet');
  const summaryBox = h('div.ts-print-summary-box'); // print-only, filled on "Print summary"
  let last = null; // { data, start, end, employee_id } of the report on screen
  const printSum = h('button.btn.btn-primary', { type: 'button', title: 'One landscape page for the whole pay period: paid hours per day and totals for every employee, '
    + 'the same numbers as the Excel timesheet. Always lists all employees; ignores the Employee filter and the Daily breakdown / Show punches boxes.',
  onclick: () => busy(printSum, async () => {
    if (!last) return;
    let data = last.data;
    if (last.employee_id) { try { data = await get('/admin/reports/timesheet', { start: last.start, end: last.end }); } catch (ex) { toast(errorText(ex), 'error'); return; } }
    fill(summaryBox, summarySheet(data, (state.settings && state.settings.company_name) || 'PunchClock'));
    printAs('summary');
  }) }, 'Print summary');
  const printDet = h('button.btn.btn-ghost', { type: 'button', title: 'Each employee as shown below (daily breakdown, pay rules, punches if shown), one after another; '
    + 'a new page only when the current one is full. Follows the Employee filter and the check boxes.', onclick: () => printAs('detail') }, 'Print detail');
  window.addEventListener('hashchange', clearPrintMode, { once: true });
  const adjAll = h('button.btn.btn-ghost.btn-small.ts-adj-all', { type: 'button', onclick: () => {
    const v = !adjOpen();
    try { localStorage.setItem(ADJ_KEY, v ? '1' : '0'); } catch { /* storage off: this page only */ }
    syncAdjAll(v); out.querySelectorAll('tr.ts-adj-row').forEach((r) => setAdjOpen(r, v));
  } });
  const syncAdjAll = (v = adjOpen()) => {
    adjAll.textContent = v ? 'Hide pay rule details' : 'Show pay rule details';
    adjAll.setAttribute('aria-pressed', String(v)); adjAll.hidden = !showDays.checked;
  };
  syncAdjAll();

  root.append(
    h('div.no-print', pageHead('Timesheets', xlsxLink, printDet, printSum),
      h('div.filters', h('div.filter-row',
        h('label.stacked', 'Pay period', periodSel), customBox,
        h('label.stacked', 'Employee', empSel),
        h('label.check', showDays, ' Daily breakdown'),
        h('label.check', showPunches, ' Show punches'), adjAll))),
    out, summaryBox);

  const range = () => {
    if (periodSel.value !== 'custom') { const [s, e] = periodSel.value.split('|'); return { start: s, end: e }; }
    return { start: cStart.value, end: cEnd.value };
  };

  let seq = 0;
  async function load() {
    const { start, end } = range();
    if (!start || !end) { fill(out, h('p.muted', 'Choose a start and end date.')); return; }
    if (start > end) { toast('Start date must be before end date.', 'error'); return; }
    const my = ++seq;
    setRouteParams({ start, end, employee_id: empSel.value, days: showDays.checked ? '' : '0', punches: showPunches.checked ? '1' : '' });
    xlsxLink.href = exportUrl('timesheet.xlsx', { start, end });
    let data;
    try { data = await get('/admin/reports/timesheet', { start, end, employee_id: empSel.value }); } catch (ex) { toast(errorText(ex), 'error'); return; }
    if (my !== seq) return;
    last = { data, start, end, employee_id: empSel.value };
    syncAdjAll();
    fill(out, ...report(data, { days: showDays.checked, punches: showPunches.checked, reload: load }));
  }

  periodSel.addEventListener('change', () => { customBox.hidden = periodSel.value !== 'custom'; if (periodSel.value !== 'custom') load(); });
  [cStart, cEnd, empSel, showDays, showPunches].forEach((el) => el.addEventListener('change', () => load()));
  await load();
}

function report(data, opt) {
  const emps = data.employees || [];
  const company = (state.settings && state.settings.company_name) || 'PunchClock';
  const rules = rulesLine(data.rules);
  const nWeeks = Math.max(0, ...emps.map((e) => e.weeks.length));
  const problems = emps.filter((e) => e.open_entries || e.flagged_entries);
  const sum = (k) => emps.reduce((s, e) => s + (Number(e[k]) || 0), 0);
  const holidays = data.holidays || [];
  const ot = data.ot_enabled !== false; // missing = older server, always calculates OT
  const perWeek = ot ? 2 : 1;
  const rs = ot ? 2 : 1; // header rows

  const head = h('div.ts-header',
    h('div', h('div.ts-company', company), h('h1.ts-title', 'Timesheet'), h('div.ts-range', fmtRange(data.start, data.end))),
    h('div.ts-meta', ot ? h('div', `Overtime after ${data.ot_threshold} h per week`) : null, h('div', `Printed ${fmtDateTime(new Date().toISOString())}`)));
  const rulesEl = rules ? h('p.ts-rules', rules) : null; // full width under the title (screen and print)
  const holLine = holidays.length ? h('p.ts-holidays', h('strong', `Paid holiday${holidays.length === 1 ? '' : 's'}: `),
    holidays.map((x, i) => [i ? '; ' : '', `${fmtDate(x.date)} ${x.name} (${fmtHours(x.hours)} h)`]),
    h('span.muted', ot ? '. Holiday, PTO and vacation hours are paid but don\u2019t count toward overtime.' : '.')) : null;

  const warn = problems.length ? h('div.alert.alert-warn',
    h('strong', 'Review before running payroll: '),
    problems.map((e, i) => [i ? '; ' : '', `${clip(e.name)} (${[e.open_entries ? `${e.open_entries} still in` : '', e.flagged_entries ? `${e.flagged_entries} flagged` : ''].filter(Boolean).join(', ')})`]),
    '. ', problems.some((e) => e.flagged_entries)
      ? h('a.no-print', { href: `#/entries?flagged=1&from=${data.start}&to=${data.end}` }, 'Review flagged entries')
      : h('a.no-print', { href: `#/entries?from=${data.start}&to=${data.end}` }, 'Review time entries')) : null;

  const weekHdr = Array.from({ length: nWeeks }, (_, i) => h('th.num', { colspan: perWeek }, `Week ${i + 1}`, h('div.small.muted', emps[0] && emps[0].weeks[i] ? `from ${fmtDate(emps[0].weeks[i].week_start, { weekday: false })}` : '')));
  const subHdr = ot ? Array.from({ length: nWeeks }, () => [h('th.num.sub', 'Reg'), h('th.num.sub', 'OT')]) : null;
  const summary = h('div.table-wrap', h('table.table.ts-summary',
    h('thead',
      h('tr', h('th', { rowspan: rs }, 'Employee'), h('th', { rowspan: rs }, 'Code'), weekHdr, h('th.num', { rowspan: rs }, 'Regular'), ot ? h('th.num', { rowspan: rs }, 'Overtime') : null, h('th.num', { rowspan: rs }, 'Holiday'),
        h('th.num', { rowspan: rs, title: 'Paid time off used' }, 'PTO'), h('th.num', { rowspan: rs, title: 'Vacation taken (8 h a full day, 4 h a half day)' }, 'Vacation'),
        h('th.num', { rowspan: rs, title: `Regular + ${ot ? 'overtime + ' : ''}holiday + PTO + vacation (same as Total in the Excel timesheet)` }, 'Paid total'), h('th.no-print.opt', { rowspan: rs }, '')),
      subHdr ? h('tr', subHdr) : null),
    h('tbody', emps.length ? emps.map((e) => h('tr',
      h('td.name', nameCell(e.name, { tag: 'a', attrs: { href: `#emp-${e.employee_id}`, onclick: (ev) => { ev.preventDefault(); document.getElementById(`emp-${e.employee_id}`)?.scrollIntoView({ behavior: 'smooth' }); } } })),
      h('td.code', e.employee_code ? nameCell(e.employee_code, { lines: 1 }) : ''),
      Array.from({ length: nWeeks }, (_, i) => { const w = e.weeks[i]; return [h('td.num', w ? fmtHours(w.regular) : ''), ot ? h('td.num', { class: w && w.overtime > 0 ? 'ot' : '' }, w ? fmtHours(w.overtime) : '') : null]; }),
      h('td.num', fmtHours(e.regular)), ot ? h('td.num', { class: e.overtime > 0 ? 'ot' : '' }, fmtHours(e.overtime)) : null,
      h('td.num', { class: holHours(e) ? 'hol' : 'zero' }, fmtHours(holHours(e))), h('td.num', { class: ptoHours(e) ? 'pto' : 'zero' }, fmtHours(ptoHours(e))),
      h('td.num', { class: vacHours(e) ? 'vac' : 'zero' }, fmtHours(vacHours(e))), h('td.num.strong', fmtHours(paidTotal(e))),
      h('td.no-print.opt.ts-flags', e.open_entries ? badge(`${e.open_entries} still in`, 'in') : null, e.flagged_entries ? badge(`${e.flagged_entries} flagged`, 'flag') : null)))
      : h('tr.empty', h('td', { colspan: (ot ? 9 : 8) + nWeeks * perWeek }, 'No hours recorded in this period. Pick another pay period or a custom range.'))),
    emps.length > 1 ? h('tfoot', h('tr', h('td', 'Total'), h('td', ''), Array.from({ length: nWeeks * perWeek }, () => h('td', '')),
      h('td.num', fmtHours(sum('regular'))), ot ? h('td.num', fmtHours(sum('overtime'))) : null, h('td.num', fmtHours(emps.reduce((s, e) => s + holHours(e), 0))),
      h('td.num', fmtHours(emps.reduce((s, e) => s + ptoHours(e), 0))), h('td.num', fmtHours(emps.reduce((s, e) => s + vacHours(e), 0))), h('td.num.strong', fmtHours(emps.reduce((s, e) => s + paidTotal(e), 0))), h('td.no-print.opt', ''))) : null));

  const details = opt.days || opt.punches ? emps.map((e) => employeeDetail(e, data, { ...opt, ot })) : [];
  return [head, rulesEl, holLine, warn, h('section.ts-summary-wrap', summary), ...details];
}

// "Pay rules" row: collapsed = toggle + one summary line (missed punches and late days always visible); open = each adjustment per day.
function adjRow(days, adjs, tail, empId) {
  if (!adjs.some((a) => a.length)) return null;
  const s = weekAdjSummary(days, adjs);
  const missed = adjs.flat().filter((a) => a.kind === 'missed');
  const fix = (href, label = 'Fix') => h('a.no-print.adj-fix', { href, title: 'Open this punch on Time entries to edit the clock-out or delete it' }, label);
  const row = h('tr.ts-adj-row', { class: s.missed ? 'has-missed' : undefined },
    h('td', h('button.ts-adj-toggle', { type: 'button', onclick: () => setAdjOpen(row, !row.classList.contains('open')) }, h('span.chev', { 'aria-hidden': 'true' }, '\u25b8'), 'Pay rules')),
    h('td.ts-adj-sum', { colspan: days.length + tail }, s.text, s.missed ? [' \u00b7 ', h('span.adj-missed', s.missedText), ' ', fix(missed.length === 1 ? missed[0].href
      : `#/entries?employee_id=${empId}&from=${days[0].date}&to=${days[days.length - 1].date}`, missed.length === 1 ? 'Fix punch' : 'Fix punches')] : null, s.late ? [' \u00b7 ', h('span.adj-late', s.lateText)] : null),
    adjs.map((list) => h('td.ts-adj-day', list.map((x) => h(`div.ts-adj.adj-${x.kind}`, { title: x.title }, x.text, x.href ? [' ', fix(x.href)] : null)))),
    h('td.ts-adj-day.ts-adj-net', { colspan: tail, title: 'Paid minus punched hours this week' }, s.net ? `Week ${signedHours(s.net)}` : ''));
  setAdjOpen(row, adjOpen());
  return row;
}

function employeeDetail(e, data, opt) {
  const holByDate = new Map((data.holidays || []).map((x) => [x.date, x]));
  const weeks = e.weeks.map((w, i) => {
    const days = w.days.length ? w.days : Array.from({ length: 7 }, (_, d) => ({ date: addDays(w.week_start, d), hours: 0 }));
    const holName = (d) => d.holiday_name || (holByDate.get(d.date) || {}).name || null;
    const anyHol = days.some((d) => holName(d) || Number(d.holiday_hours));
    const anyPto = days.some((d) => Number(d.pto_hours)) || ptoHours(w) > 0;
    const anyVac = days.some((d) => Number(d.vacation_hours)) || vacHours(w) > 0;
    const cell = (n, title) => h('td.num', { class: Number(n) ? '' : 'zero', title }, Number(n) ? fmtHours(n) : '—');
    const punched = (d) => (d.punched_hours != null && Math.abs(d.punched_hours - d.hours) > 0.004 ? `Punched ${fmtHours(d.punched_hours)} h, paid ${fmtHours(d.hours)} h` : undefined);
    const adjs = days.map((d) => dayAdjustments(d, data.rules || {}, e.entries));
    const tail = opt.ot ? 6 : 5; // Regular, [OT], Holiday, PTO, Vacation, Paid
    return h('table.table.ts-week',
      h('thead', h('tr', h('th', `Week ${i + 1}`),
        days.map((d) => {
          const dt = parseDate(d.date); const name = holName(d);
          return h('th.num', { class: [d.date < data.start || d.date > data.end ? 'outside' : '', name ? 'hol' : '', Number(d.pto_hours) ? 'pto' : '', Number(d.vacation_hours) ? 'vac' : ''].join(' ').trim() || undefined },
            WEEKDAYS_SHORT[dt.getDay()], h('div.small', `${dt.getMonth() + 1}/${dt.getDate()}`),
            name ? h('div.ts-hol-name', { title: name }, name) : null);
        }),
        h('th.num', 'Regular'), opt.ot ? h('th.num', 'OT') : null, h('th.num', 'Holiday'), h('th.num', 'PTO'), h('th.num', 'Vacation'), h('th.num', 'Paid'))),
      h('tbody',
        h('tr', h('td.muted.small', anyHol || anyPto || anyVac ? 'Worked' : 'Hours'), days.map((d) => cell(d.hours, punched(d))),
          h('td.num', fmtHours(w.regular)), opt.ot ? h('td.num', { class: w.overtime > 0 ? 'ot' : '' }, fmtHours(w.overtime)) : null,
          h('td.num', { class: holHours(w) ? 'hol' : 'zero' }, fmtHours(holHours(w))), h('td.num', { class: ptoHours(w) ? 'pto' : 'zero' }, fmtHours(ptoHours(w))),
          h('td.num', { class: vacHours(w) ? 'vac' : 'zero' }, fmtHours(vacHours(w))), h('td.num.strong', fmtHours((Number(w.total) || 0) + holHours(w) + ptoHours(w) + vacHours(w)))),
        adjRow(days, adjs, tail, e.employee_id),
        anyHol ? h('tr.ts-hol-row', h('td.muted.small', 'Holiday'), days.map((d) => cell(d.holiday_hours)), h('td', { colspan: tail })) : null,
        anyPto ? h('tr.ts-pto-row', h('td.muted.small', 'PTO'), days.map((d) => cell(d.pto_hours)), h('td', { colspan: tail })) : null,
        anyVac ? h('tr.ts-vac-row', h('td.muted.small', 'Vacation'), days.map((d) => cell(d.vacation_hours, vacTitle(d.vacation_hours))), h('td', { colspan: tail })) : null));
  });
  const inKind = new Map(e.weeks.flatMap((w) => w.days).filter((d) => d.clock_in_rounded).map((d) => [d.clock_in_rounded.entry_id, d.clock_in_rounded.kind]));
  const paidIn = (p) => (p.paid_clock_in && Date.parse(p.paid_clock_in) !== Date.parse(p.clock_in)
    ? h('span.ts-paid', { class: inKind.get(p.id) === 'late' ? 'late' : undefined }, ` \u2192 paid ${fmtTime(p.paid_clock_in)}${inKind.get(p.id) === 'late' ? ' late' : ''}`) : null);
  const punches = opt.punches ? h('table.table.ts-punches',
    h('thead', h('tr', h('th', 'Date'), h('th', 'In'), h('th', 'Out'), h('th.num', 'Hours'), h('th', 'Notes'), opt.reload ? h('th.no-print', '') : null)),
    h('tbody', (e.entries || []).length ? e.entries.map((p) => h('tr',
      h('td', fmtDate(p.clock_in)), h('td', fmtTime(p.clock_in), paidIn(p)),
      h('td', p.clock_out ? (localDateOf(p.clock_out) !== localDateOf(p.clock_in) ? fmtDateTime(p.clock_out) : fmtTime(p.clock_out)) : 'Still in',
        p.paid_clock_out && p.clock_out && Date.parse(p.paid_clock_out) !== Date.parse(p.clock_out) ? h('span.ts-paid', ` \u2192 paid ${fmtTime(p.paid_clock_out)}`) : null),
      h('td.num', fmtHours(p.hours)),
      h('td.small', [p.auto_closed ? 'Auto clock-out' : '', p.flagged ? `Flagged: ${p.flag_reason || 'needs review'}` : '', p.in_source === 'admin' || p.out_source === 'admin' ? 'Edited by admin' : ''].filter(Boolean).join('; ')),
      opt.reload ? h('td.no-print.actions.ts-punch-actions',
        h('button.btn.btn-small', { type: 'button', onclick: async () => { if (await editEntry({ entry: p })) opt.reload(); } }, 'Edit'),
        h('button.btn.btn-small.btn-ghost.btn-danger-text', { type: 'button', onclick: async () => { if (await deleteEntry(p)) opt.reload(); } }, 'Delete')) : null))
      : h('tr.empty', h('td', { colspan: opt.reload ? 6 : 5 }, 'No punches.')))) : null;
  // Print: sections flow one after another (no page per employee); the name header stays with the first week table (.ts-emp-lead).
  const head = h('div.ts-emp-head', h('h2', e.name), h('span.muted', e.employee_code ? `Code ${e.employee_code}` : ''));
  const lead = opt.days && weeks.length ? h('div.ts-emp-lead', head, weeks[0]) : head;
  return h('section.ts-emp', { id: `emp-${e.employee_id}` },
    lead, opt.days ? weeks.slice(1) : null,
    punches,
    h('div.ts-emp-total', `Period total: ${fmtHours(e.regular)} regular + ${opt.ot ? `${fmtHours(e.overtime)} overtime + ` : ''}${fmtHours(holHours(e))} holiday + ${fmtHours(ptoHours(e))} PTO + ${fmtHours(vacHours(e))} vacation = `,
      h('strong', `${fmtHours(paidTotal(e))} paid hours`), h('span.ts-worked', ` (${fmtHours(e.total)} worked)`)));
}
