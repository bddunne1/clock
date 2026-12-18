// PTO bank (P3.7): balance + entries on the employee edit modal. See docs/API.md "PTO bank".
// 'use' = paid day off (timesheet + Excel timesheet); 'add' = signed balance change (grant, starting balance, expired), never paid.
import { get, post, patch, del, errorText, ApiError } from './api.js';
import { h, fill, table, modal, field, setError, toast, confirmBox, nameCell, newestFirst } from './ui.js';
import { fmtDate, dateStr } from './time.js';
import { otEnabled } from './state.js';

const MINUS = '−';
const NOTE_MAX = 200;
const ADD_HELP = 'Use + to add and − to remove. For example: +80 annual grant, starting balance, or −16 expired.';

/** 36.5 → "36.5", -4.25 → "−4.25" (2 decimals at most, typographic minus). */
export function fmtPto(n, { sign = false } = {}) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const abs = String(Math.abs(v));
  if (v < 0) return MINUS + abs;
  return (sign && v > 0 ? '+' : '') + abs;
}

/** "36.5 h" with the danger color when negative (Employees list, balance line). */
export function ptoBalance(n, tag = 'span') {
  const v = Number(n) || 0;
  return h(`${tag}.pto-bal`, { class: v < 0 ? 'pto-neg' : undefined, title: v < 0 ? 'Overdrawn: more PTO used than added' : undefined }, `${fmtPto(v)} h`);
}

const TYPE = (x) => (x.kind === 'use' ? 'Used' : Number(x.hours) < 0 ? 'Removed' : 'Added');
const effect = (x) => (x.kind === 'use' ? -Math.abs(Number(x.hours)) : Number(x.hours));
/** Parse "+80", "-16", "−16", "7.5" → number; anything else (commas, spaces, letters) → NaN. Never guess. */
const parseSigned = (s) => { const t = String(s).trim().replace(/^−/, '-'); return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN; };

/** Add/edit one PTO row. kind: 'use' | 'add'. Resolves with the API response, or null if cancelled. */
function ptoForm(emp, kind, entry = null) {
  const isUse = kind === 'use';
  const date = h('input', { type: 'date', name: 'date', id: 'pto-date', value: entry ? entry.date : dateStr(), autofocus: true });
  const hours = isUse
    ? h('input', { type: 'number', name: 'hours', id: 'pto-hours', min: 0.25, max: 24, step: 0.25, value: entry ? entry.hours : 8 })
    : h('input', { type: 'text', name: 'hours', id: 'pto-hours', inputmode: 'decimal', autocomplete: 'off', placeholder: '+80 or −16', value: entry ? fmtPto(entry.hours, { sign: true }) : '' });
  const note = h('input', { type: 'text', name: 'note', id: 'pto-note', maxlength: NOTE_MAX, autocomplete: 'off', value: entry?.note || '',
    placeholder: isUse ? 'Optional. For example: doctor, sick day' : 'Optional. For example: 2027 annual grant' });
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const warnBox = h('div.alert.alert-warn.pto-warnings', { hidden: true, role: 'alert' });
  const errs = {};
  const inputs = { date, hours, note };
  const errNode = (k) => (errs[k] = h('div.field-error', { hidden: true, id: `pto-err-${k}` }));
  const hideWarn = () => { warnBox.hidden = true; };
  for (const [k, el] of Object.entries(inputs)) {
    el.setAttribute('aria-describedby', `pto-err-${k}`);
    el.addEventListener('input', () => { if (errs[k]) errs[k].hidden = true; el.removeAttribute('aria-invalid'); hideWarn(); });
  }
  const showErr = (k, msg) => {
    if (!errs[k]) return setError(err, msg);
    errs[k].textContent = msg; errs[k].hidden = false;
    inputs[k].setAttribute('aria-invalid', 'true'); inputs[k].focus();
  };
  const name = `${emp.first_name} ${emp.last_name}`;
  const title = entry ? (isUse ? 'Edit PTO used' : 'Edit PTO adjustment') : (isUse ? `Record PTO used: ${name}` : `Add / remove PTO hours: ${name}`);

  let m;
  async function save(btn, confirm = false) {
    setError(err, null);
    Object.values(errs).forEach((n) => { n.hidden = true; });
    const h0 = isUse ? (hours.value === '' ? NaN : Number(hours.value)) : parseSigned(hours.value);
    const body = { date: date.value, hours: h0, note: note.value.trim() || null };
    if (!body.date) return showErr('date', 'Choose the date.');
    if (isUse ? hours.validity.badInput : hours.value.trim() !== '' && Number.isNaN(body.hours)) return showErr('hours', `Use digits only, e.g. ${isUse ? '8' : '1000'} or 7.5.`);
    if (!Number.isFinite(body.hours)) return showErr('hours', isUse ? 'Enter the hours taken, for example 8.' : 'Enter hours with a sign, for example +80 or −16.');
    if (!isUse && body.hours === 0) return showErr('hours', 'Enter a number other than 0.');
    if (entry) {
      for (const k of Object.keys(body)) if (body[k] === (k === 'hours' ? Number(entry.hours) : entry[k] ?? null)) delete body[k];
      if (!Object.keys(body).length) return m.close(null);
    } else body.kind = kind;
    if (confirm) body.confirm = true;
    btn.disabled = true;
    try {
      const res = entry ? await patch(`/admin/pto/${entry.id}`, body) : await post(`/admin/employees/${emp.id}/pto`, body);
      m.close(res || {});
    } catch (ex) {
      if (ex instanceof ApiError && ex.code === 'PTO_WARNINGS') {
        const ws = ex.body.warnings || [];
        fill(warnBox,
          h('strong', ws.length === 1 ? 'Check this before saving:' : 'Check these before saving:'),
          h('ul.pto-warn-list', ws.map((w) => h('li', { dataset: { code: w.code } }, w.message || w.code))),
          h('div.btn-row', h('button.btn.btn-small.pto-save-anyway', { type: 'button', onclick: (e) => save(e.currentTarget, true) }, 'Save anyway'),
            h('span.hint', 'Or change the entry above.')));
        warnBox.hidden = false;
        warnBox.querySelector('.pto-save-anyway').focus();
      } else if (ex instanceof ApiError && ex.code === 'INVALID_PTO') showErr(ex.body.field, ex.body.message || 'Check this field.');
      else setError(err, errorText(ex));
    } finally { btn.disabled = false; }
  }

  m = modal({
    title,
    body: h('div.pto-form', err,
      field('Date', date, errNode('date')),
      field(isUse ? 'Hours taken' : 'Hours (+ or −)', hours,
        h('div.hint', isUse ? 'Default 8. Quarter hours, up to 24 a day. One entry per day off.' : ADD_HELP), errNode('hours')),
      field('Note', note, errNode('note')),
      warnBox,
      h('p.hint', isUse ? `Used PTO is paid on the timesheet and in the Excel timesheet${otEnabled() ? ', and doesn’t count toward overtime' : ''}.`
        : 'Adding or removing hours only changes the balance. It is never paid.')),
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: entry ? 'Save' : isUse ? 'Record PTO used' : 'Save hours', class: 'btn-primary', submit: true, onClick: (_close, btn) => save(btn) },
    ],
  });
  return m.done;
}

/** PTO section for an existing employee. Returns { el, changed() }. */
export function ptoSection(emp) {
  let changed = false;
  const balEl = h('div.pto-balance', ptoBalance(emp.pto_balance), h('span.muted', ' left'));
  const listBox = h('div.pto-list', h('p.muted', 'Loading PTO entries…'));
  const useBtn = h('button.btn.btn-small.pto-use', { type: 'button', onclick: () => edit('use') }, 'Record PTO used');
  const addBtn = h('button.btn.btn-small.btn-ghost.pto-add', { type: 'button', onclick: () => edit('add') }, 'Add / remove hours');

  async function load() {
    let data;
    try { data = await get(`/admin/employees/${emp.id}/pto`); } catch (ex) { listBox.replaceChildren(h('div.alert.alert-error', errorText(ex))); return; }
    fill(balEl, ptoBalance(data.balance), h('span.muted', ' left'));
    listBox.replaceChildren(table([
      { label: 'Date', cell: (x) => fmtDate(x.date, { year: true }) },
      { label: 'Type', cell: (x) => TYPE(x) },
      { label: 'Hours', class: 'num', cell: (x) => fmtPto(effect(x), { sign: true }) },
      { label: 'Note', class: 'msg', cell: (x) => (x.note ? nameCell(x.note, { lines: 1 }) : '') },
      { label: 'Entered by', class: 'opt', cell: (x) => x.created_by_username || h('span.muted', 'Unknown') },
      { label: '', class: 'actions', cell: (x) => [
        h('button.btn.btn-small', { type: 'button', onclick: () => edit(x.kind, x) }, 'Edit'),
        h('button.btn.btn-small.btn-ghost.btn-danger-text', { type: 'button', onclick: () => remove(x) }, 'Delete'),
      ] },
    ], newestFirst(data.entries, 'date'), {
      empty: 'No PTO entries yet. Use Add / remove hours for a starting balance or this year’s grant.',
      rowClass: (x) => `pto-row pto-${x.kind}`,
    }));
  }

  async function edit(kind, entry) {
    const res = await ptoForm(emp, kind, entry);
    if (!res) return;
    changed = true;
    toast(entry ? 'PTO entry saved.' : kind === 'use' ? 'PTO used recorded.' : 'PTO hours saved.');
    if (res.balance !== undefined) fill(balEl, ptoBalance(res.balance), h('span.muted', ' left'));
    await load();
  }

  async function remove(x) {
    const what = `${TYPE(x).toLowerCase()} ${fmtPto(Math.abs(Number(x.hours)))} h on ${fmtDate(x.date, { year: true })}`;
    const ok = await confirmBox({ title: 'Delete PTO entry', message: `Delete this entry (${what})? The balance is recalculated${x.kind === 'use' ? ' and the hours are removed from timesheets and the Excel timesheet' : ''}.`, confirmLabel: 'Delete entry', danger: true });
    if (!ok) return;
    try { await del(`/admin/pto/${x.id}`); changed = true; toast('PTO entry deleted.'); await load(); } catch (ex) { toast(errorText(ex), 'error'); }
  }

  const el = h('section.pto-section', { 'aria-label': 'PTO bank' },
    h('div.pto-head', h('div', h('h3', 'PTO bank'), balEl), h('div.btn-row', useBtn, addBtn)),
    listBox);
  load();
  return { el, changed: () => changed };
}
