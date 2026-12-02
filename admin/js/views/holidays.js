// Holidays: paid holiday calendar by year (add / edit / delete). See docs/API.md "Holidays".
import { get, post, patch, del, errorText, ApiError } from '../api.js';
import { h, table, pageHead, modal, field, setError, toast, confirmBox, select, nameCell } from '../ui.js';
import { routeParams, setRouteParams, loadSettings, otEnabled } from '../state.js';
import { fmtDate, fmtHours, dateStr } from '../time.js';

// The overtime sentence only while overtime is on (setting ot_enabled).
const help = () => `Use the date the office observes it. Eligible: everyone active that day. Holiday hours are paid${otEnabled() ? " but don't count toward overtime" : ''}.`;
const NAME_MAX = 60; // docs/SCHEMA.md 003

function holidayForm(hol, defaultYear) {
  const isNew = !hol;
  const thisYear = new Date().getFullYear();
  const date = h('input', { type: 'date', name: 'date', id: 'hol-date', value: hol ? hol.date : defaultYear === thisYear ? '' : `${defaultYear}-01-01`, autofocus: true });
  const name = h('input', { type: 'text', name: 'name', id: 'hol-name', maxlength: NAME_MAX, autocomplete: 'off', value: hol ? hol.name : '', placeholder: 'For example: Thanksgiving Day' });
  const hours = h('input', { type: 'number', name: 'hours', id: 'hol-hours', min: 0.25, max: 24, step: 0.25, value: hol ? hol.hours : 8 });
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const errs = {};
  const errNode = (k) => (errs[k] = h('div.field-error', { hidden: true, id: `hol-err-${k}` }));
  const inputs = { date, name, hours };
  for (const [k, el] of Object.entries(inputs)) {
    el.setAttribute('aria-describedby', `hol-err-${k}`);
    el.addEventListener('input', () => { errs[k].hidden = true; el.removeAttribute('aria-invalid'); });
  }
  const showErr = (k, msg) => {
    if (!errs[k]) return setError(err, msg);
    errs[k].textContent = msg; errs[k].hidden = false;
    inputs[k].setAttribute('aria-invalid', 'true'); inputs[k].focus();
  };
  return modal({
    title: isNew ? 'Add holiday' : 'Edit holiday',
    body: h('div.hol-form', err,
      field('Date observed', date, errNode('date')),
      field('Name', name, errNode('name')),
      field('Paid hours', hours, h('div.hint', 'Default 8. Quarter hours, up to 24.'), errNode('hours')),
      h('p.hint', help())),
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: isNew ? 'Add holiday' : 'Save holiday', class: 'btn-primary', submit: true, onClick: async (close, btn) => {
        setError(err, null);
        Object.values(errs).forEach((n) => { n.hidden = true; });
        const body = { date: date.value, name: name.value.trim(), hours: hours.value === '' ? 8 : Number(hours.value) };
        if (!body.date) return showErr('date', 'Choose the date the office observes it.');
        if (!body.name) return showErr('name', 'Enter a name, like "Thanksgiving Day".');
        if (!Number.isFinite(body.hours)) return showErr('hours', 'Enter the paid hours, for example 8.');
        if (!isNew) for (const k of Object.keys(body)) if (body[k] === hol[k]) delete body[k];
        if (!isNew && !Object.keys(body).length) return close(hol);
        btn.disabled = true;
        try {
          const res = isNew ? await post('/admin/holidays', body) : await patch(`/admin/holidays/${hol.id}`, body);
          close(res.holiday || { ...hol, ...body });
        } catch (ex) {
          if (ex instanceof ApiError && ex.code === 'DUPLICATE_HOLIDAY') showErr('date', 'There is already a holiday on this date. Edit that one instead.');
          else if (ex instanceof ApiError && ex.code === 'INVALID_HOLIDAY') showErr(ex.body.field, ex.body.message || 'Check this field.');
          else setError(err, errorText(ex));
        } finally { btn.disabled = false; }
      } },
    ],
  }).done;
}

export async function render(root) {
  await loadSettings().catch(() => null);
  const params = routeParams();
  const thisYear = new Date().getFullYear();
  let year = /^\d{4}$/.test(params.year || '') ? Number(params.year) : thisYear;
  const years = (y) => { const s = new Set([thisYear - 2, thisYear - 1, thisYear, thisYear + 1, thisYear + 2, y]); return [...s].sort().map((v) => [v, String(v)]); };
  const yearBox = h('span');
  const listBox = h('div');
  const countEl = h('span.muted.toolbar-count');
  const addBtn = h('button.btn.btn-primary', { type: 'button', onclick: () => edit(null) }, 'Add holiday');

  const syncYearSel = () => {
    const sel = select('year', years(year), year);
    sel.setAttribute('aria-label', 'Year');
    sel.addEventListener('change', () => { year = Number(sel.value); load(); });
    yearBox.replaceChildren(h('label.inline', 'Year ', sel));
  };

  root.append(
    pageHead('Holidays', addBtn),
    h('p.muted.page-help', help()),
    h('div.toolbar', yearBox, countEl),
    listBox);

  let seq = 0;
  async function load() {
    const my = ++seq;
    syncYearSel();
    setRouteParams({ year: year === thisYear ? '' : year });
    let holidays;
    try { ({ holidays } = await get('/admin/holidays', { year })); } catch (ex) { if (my === seq) listBox.replaceChildren(h('div.alert.alert-error', errorText(ex))); return; }
    if (my !== seq) return;
    const total = holidays.reduce((s, x) => s + (Number(x.hours) || 0), 0);
    countEl.textContent = holidays.length ? `${holidays.length} holiday${holidays.length === 1 ? '' : 's'}, ${fmtHours(total)} paid hours` : '';
    const today = dateStr();
    listBox.replaceChildren(table([
      { label: 'Date', cell: (x) => fmtDate(x.date, { year: true }) },
      { label: 'Name', class: 'name', cell: (x) => nameCell(x.name, { tag: 'strong' }) },
      { label: 'Paid hours', class: 'num', cell: (x) => fmtHours(x.hours) },
      { label: '', class: 'actions', cell: (x) => [
        h('button.btn.btn-small', { type: 'button', onclick: () => edit(x) }, 'Edit'),
        h('button.btn.btn-small.btn-ghost.btn-danger-text', { type: 'button', onclick: () => remove(x) }, 'Delete'),
      ] },
    ], holidays, {
      empty: `No holidays in ${year}. Add the days the office is closed so they're paid on timesheets and in the Excel timesheet.`,
      rowClass: (x) => (x.date < today ? 'past' : ''),
      onRowClick: (x) => edit(x),
    }));
  }

  async function edit(hol) {
    const saved = await holidayForm(hol, year);
    if (!saved) return;
    toast(hol ? 'Holiday saved.' : 'Holiday added.');
    if (saved.date && Number(saved.date.slice(0, 4)) !== year) year = Number(saved.date.slice(0, 4));
    load();
  }

  async function remove(x) {
    const ok = await confirmBox({ title: 'Delete holiday', message: `Delete "${x.name}" on ${fmtDate(x.date, { year: true })}? Its hours are removed from timesheets and the Excel timesheet.`, confirmLabel: 'Delete holiday', danger: true });
    if (!ok) return;
    try { await del(`/admin/holidays/${x.id}`); toast('Holiday deleted.'); load(); } catch (ex) { toast(errorText(ex), 'error'); }
  }

  await load();
}
