// Employees list: search, active filter, add/edit (modal), activate/deactivate.
import { get, patch, errorText } from '../api.js';
import { h, table, badge, pageHead, toast, confirmBox, select, nameCell } from '../ui.js';
import { routeParams, setRouteParams } from '../state.js';
import { employeeForm } from '../employee-form.js';
import { fmtDate } from '../time.js';
import { ptoBalance } from '../pto.js';
import { vacationLeft } from '../vacation.js';

export async function render(root) {
  const params = routeParams();
  const q = h('input.search', { type: 'search', placeholder: 'Search by name, code or badge', value: params.q || '', 'aria-label': 'Search employees' });
  const activeSel = select('active', [['1', 'Active'], ['0', 'Inactive'], ['all', 'All']], params.active || '1');
  const listBox = h('div');
  const countEl = h('span.muted.toolbar-count');
  const addBtn = h('button.btn.btn-primary', { type: 'button', onclick: () => openForm(null) }, 'Add employee');

  root.append(
    pageHead('Employees', addBtn),
    h('div.toolbar', q, h('label.inline', 'Show ', activeSel), countEl),
    listBox);

  let seq = 0;
  async function load() {
    const my = ++seq;
    setRouteParams({ q: q.value.trim(), active: activeSel.value === '1' ? '' : activeSel.value });
    const { employees } = await get('/admin/employees', { active: activeSel.value, q: q.value.trim() });
    if (my !== seq) return;
    countEl.textContent = `${employees.length} employee${employees.length === 1 ? '' : 's'}`;
    listBox.replaceChildren(table([
      { label: 'Name', class: 'name', cell: (e) => nameCell(`${e.last_name}, ${e.first_name}`, { tag: 'strong' }) },
      { label: 'Code', class: 'code', cell: (e) => (e.employee_code ? nameCell(e.employee_code, { lines: 1 }) : h('span.muted', 'None')) },
      { label: 'Badge', cell: (e) => (e.badge_id ? h('span.num-text', e.badge_id) : (e.active ? badge('No badge', 'flag') : h('span.muted', 'None'))) },
      { label: 'PIN', class: 'opt', cell: (e) => (e.has_pin ? 'Set' : h('span.muted', 'Not set')) },
      { label: 'Status', cell: (e) => (!e.active ? Object.assign(badge('Inactive', 'muted'), { title: e.deactivated_at ? `Deactivated ${fmtDate(e.deactivated_at, { year: true })}` : '' }) : e.clocked_in ? badge('Clocked in', 'in') : badge('Clocked out', 'out')) },
      { label: 'PTO left', class: 'num pto-col', cell: (e) => (e.pto_balance === undefined || e.pto_balance === null ? h('span.muted', '\u2014') : ptoBalance(e.pto_balance)) },
      { label: 'Vacation left', class: 'num vac-col', cell: (e) => vacationLeft(e) },
      { label: 'Message', class: 'msg opt opt-1440', cell: (e) => (e.message ? nameCell(e.message, { lines: 1, tag: 'span.muted' }) : '') },
      { label: '', class: 'actions', cell: (e) => [
        h('button.btn.btn-small', { type: 'button', onclick: () => openForm(e) }, 'Edit'),
        h('a.btn.btn-small.btn-ghost', { href: `#/entries?employee_id=${e.id}` }, 'Time entries'),
        h('button.btn.btn-small.btn-ghost', { type: 'button', onclick: () => toggleActive(e) }, e.active ? 'Deactivate' : 'Reactivate'),
      ] },
    ], employees, {
      empty: q.value ? `No employees match "${q.value.trim()}". Check the spelling, or search by badge number.`
        : activeSel.value === '0' ? 'No inactive employees.' : 'No employees yet. Add your first employee to give them a badge or PIN.',
      rowClass: (e) => (e.active ? '' : 'inactive'),
      onRowClick: (e) => openForm(e),
    }));
  }

  async function openForm(emp) {
    let full = emp;
    if (emp) {
      try { ({ employee: full } = await get(`/admin/employees/${emp.id}`)); } catch { full = emp; }
    }
    const saved = await employeeForm(full);
    if (saved) await load();
  }

  async function toggleActive(e) {
    const deactivate = !!e.active;
    if (deactivate) {
      const ok = await confirmBox({
        title: 'Deactivate employee',
        message: `${e.first_name} ${e.last_name} will no longer be able to punch in. Their badge and PIN are removed (so they can be reused); their time history is kept and still appears in reports.${e.clocked_in ? ' Note: they are clocked in right now.' : ''}`,
        confirmLabel: 'Deactivate', danger: true,
      });
      if (!ok) return;
    }
    try {
      await patch(`/admin/employees/${e.id}`, { active: !deactivate });
      toast(deactivate ? 'Employee deactivated.' : 'Employee reactivated.');
      await load();
    } catch (ex) { toast(errorText(ex), 'error'); }
  }

  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => load().catch((ex) => toast(errorText(ex), 'error')), 250); });
  activeSel.addEventListener('change', () => load().catch((ex) => toast(errorText(ex), 'error')));
  await load();
  if (params.new) { setRouteParams({}); openForm(null); }
  return () => clearTimeout(t);
}
