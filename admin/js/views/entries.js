// Time entries: filter by employee + date range, add/edit/delete (reason required), resolve flags. Newest first.
import { get, errorText } from '../api.js';
import { h, fill, table, badge, pageHead, toast, select, nameCell, clip, newestFirst } from '../ui.js';
import { routeParams, setRouteParams, loadEmployees, loadSettings, fullName } from '../state.js';
import { fmtTime, fmtDate, fmtHours, dateStr, addDays, weekStart, localDateOf, fmtDateTime } from '../time.js';
import { editEntry, deleteEntry, resolveEntry } from '../entry-actions.js';

const SOURCE = { badge: 'Badge', pin: 'PIN', admin: 'Admin', auto: 'Auto' };
/** 'Badge' when in and out came from the same place, else 'PIN / Badge'. */
const sourceLabel = (e) => {
  const a = SOURCE[e.in_source] || e.in_source || '';
  const b = e.out_source ? SOURCE[e.out_source] || e.out_source : '';
  return !b || a === b ? a : `${a} / ${b}`;
};

export async function render(root) {
  const params = routeParams();
  const [employees, settings, periodsRes] = await Promise.all([
    loadEmployees('all'),
    loadSettings().catch(() => ({})),
    get('/admin/periods', { count: 2 }).catch(() => ({ periods: [] })),
  ]);
  const periods = periodsRes.periods || [];
  const cur = periods.find((p) => p.current) || periods[0];
  const prev = cur ? periods[periods.indexOf(cur) + 1] : null;
  const today = dateStr();

  const empSel = select('employee_id', [['', 'All employees'], ...employees.map((e) => [e.id, clip(fullName(e)) + (e.active ? '' : ' (inactive)'), fullName(e)])], params.employee_id || '');
  const from = h('input', { type: 'date', name: 'from', value: params.from || (cur ? cur.start : addDays(today, -13)) });
  const to = h('input', { type: 'date', name: 'to', value: params.to || (cur ? cur.end : today) });
  const flagged = h('input', { type: 'checkbox', name: 'flagged', checked: params.flagged === '1' });
  const listBox = h('div');
  const summary = h('div.summary-line');

  const quick = (label, f, t) => h('button.chip', { type: 'button', dataset: { from: f, to: t }, onclick: () => { from.value = f; to.value = t; load(); } }, label);
  const ws = weekStart(today, Number(settings.week_start_day || 0));
  const quickRow = h('div.quick-ranges', { role: 'group', 'aria-label': 'Quick date ranges' },
    quick('Today', today, today),
    quick('This week', ws, addDays(ws, 6)),
    quick('Last week', addDays(ws, -7), addDays(ws, -1)),
    cur ? quick('This pay period', cur.start, cur.end) : null,
    prev ? quick('Last pay period', prev.start, prev.end) : null);

  const addBtn = h('button.btn.btn-primary', { type: 'button', onclick: () => add() }, 'Add entry');
  root.append(
    pageHead('Time entries', addBtn),
    h('div.filters',
      h('div.filter-row',
        h('label.stacked', 'Employee', empSel),
        h('label.stacked', 'From', from),
        h('label.stacked', 'To', to),
        h('label.check', flagged, ' Flagged only')),
      quickRow),
    summary,
    listBox);

  let seq = 0;
  let savedId = null; // entry just added/edited: highlighted and scrolled into view after the reload
  async function load() {
    if (from.value && to.value && from.value > to.value) { toast('"From" date must be before "To" date.', 'error'); return; }
    const my = ++seq;
    const query = { employee_id: empSel.value, from: from.value, to: to.value, flagged: flagged.checked ? 1 : '' };
    setRouteParams(query);
    let entries;
    try {
      ({ entries } = await get('/admin/entries', query));
    } catch (ex) { toast(errorText(ex), 'error'); return; }
    if (my !== seq) return;
    entries = newestFirst(entries, 'clock_in'); // newest at the top, whatever order the server sends
    const total = entries.reduce((s, e) => s + (Number(e.hours) || 0), 0);
    const nFlag = entries.filter((e) => e.flagged).length;
    const nOpen = entries.filter((e) => !e.clock_out).length;
    for (const c of quickRow.children) c.classList.toggle('on', c.dataset.from === from.value && c.dataset.to === to.value);
    fill(summary,
      h('span', h('strong', String(entries.length)), ` entr${entries.length === 1 ? 'y' : 'ies'}`),
      h('span', h('strong', fmtHours(total)), ' hours', h('span.muted', { title: 'Timesheets apply the pay rules from Settings (first clock-in, clock-outs just before closing, lunch).' }, ' as punched')),
      nFlag ? badge(`${nFlag} flagged`, 'flag') : null,
      nOpen ? badge(`${nOpen} still in`, 'in') : null);
    const showEmp = !empSel.value;
    const reload = (ok) => { if (ok) { savedId = ok.id ?? null; load(); } };
    fill(listBox, table([
      { label: 'Date', cell: (e) => fmtDate(e.clock_in) },
      showEmp ? { label: 'Employee', class: 'name', cell: (e) => nameCell(e.employee_name) } : null,
      { label: 'Clock in', class: 'num', cell: (e) => fmtTime(e.clock_in) },
      { label: 'Clock out', class: 'num', cell: (e) => (!e.clock_out ? badge('Still in', 'in')
        : localDateOf(e.clock_out) !== localDateOf(e.clock_in) ? fmtDateTime(e.clock_out) : fmtTime(e.clock_out)) },
      { label: 'Hours', class: 'num', cell: (e) => fmtHours(e.hours) },
      { label: 'Source', class: 'opt', cell: (e) => h('span.muted', sourceLabel(e)) },
      { label: 'Status', class: 'text', cell: (e) => (e.flagged ? h('span.flag-text', { title: e.flag_reason || '' }, e.flag_reason || 'Needs review')
        : e.auto_closed ? h('span.muted', 'Auto clock-out') : null) },
      { label: '', class: 'actions', cell: (e) => [
        h('button.btn.btn-small', { type: 'button', onclick: async () => reload(await editEntry({ entry: e })) }, 'Edit'),
        e.flagged ? h('button.btn.btn-small.btn-ghost', { type: 'button', onclick: async () => reload(await resolveEntry(e)) }, 'Mark reviewed') : null,
        h('button.btn.btn-small.btn-ghost.btn-danger-text', { type: 'button', onclick: async () => reload(await deleteEntry(e)) }, 'Delete'),
      ] },
    ].filter(Boolean), entries, {
      empty: flagged.checked ? 'No flagged entries in this range. Nothing needs review.' : 'No time entries in this range. Pick a wider date range or another employee.',
      rowClass: (e) => [e.flagged ? 'flagged' : !e.clock_out ? 'open' : '', e.id === savedId ? 'just-saved' : ''].filter(Boolean).join(' '),
    }));
    if (savedId != null) listBox.querySelector('tr.just-saved')?.scrollIntoView({ block: 'center' });
    savedId = null;
  }

  async function add() {
    const saved = await editEntry({ employees, employeeId: empSel.value, defaultDate: to.value && to.value < today ? to.value : today });
    if (saved) { savedId = saved.id ?? null; load(); }
  }

  [empSel, flagged].forEach((el) => el.addEventListener('change', () => load()));
  [from, to].forEach((el) => el.addEventListener('change', () => load()));
  await load();
  if (params.new) add();
}
