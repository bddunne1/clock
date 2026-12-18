// Vacation bank (docs/API.md "Vacation bank"): days, separate from PTO. A full day is always 8 paid hours, a half day 4.
// Each employee has a yearly allowance that refills to the full amount on each hire-date anniversary (no carryover).
// 'use' = vacation taken (paid on timesheets + Excel); 'adjust' = ± days in one vacation year (starting balance, days used before tracking), never paid.
import { get, post, patch, del, errorText, ApiError } from './api.js';
import { h, fill, table, modal, field, setError, toast, confirmBox, nameCell, newestFirst } from './ui.js';
import { fmtDate, dateStr } from './time.js';
import { otEnabled } from './state.js';

const MINUS = '−';
const NOTE_MAX = 200;
export const VACATION_DAY_HOURS = 8;

/** 7.5 → "7.5", -1 → "−1" (1 decimal at most, typographic minus). */
export function fmtDays(n, { sign = false } = {}) {
  const v = Math.round((Number(n) || 0) * 10) / 10;
  const abs = String(Math.abs(v));
  if (v < 0) return MINUS + abs;
  return (sign && v > 0 ? '+' : '') + abs;
}
const dayWord = (n) => (Math.abs(Number(n)) === 1 ? 'day' : 'days');
const longDate = (d) => fmtDate(d, { weekday: false, year: true });

/** Employees list cell: "7.5 d" for the current vacation year (danger color when negative); "—" without a hire date or before it. */
export function vacationLeft(emp) {
  const v = emp.vacation_balance;
  if (v === null || v === undefined) {
    return h('span.muted.vac-none', { title: emp.hire_date ? `Vacation starts on the hire date, ${longDate(emp.hire_date)}` : 'No hire date: set one to track vacation' }, '\u2014');
  }
  return h('span.vac-bal', { class: v < 0 ? 'pto-neg' : undefined,
    title: v < 0 ? 'Over the allowance: more vacation used than this vacation year allows' : `${fmtDays(v)} vacation ${dayWord(v)} left this vacation year` }, `${fmtDays(v)} d`);
}

/** "Vacation year Mar 3, 2026 – Mar 2, 2027 · 10 days · 2.5 used · +1 adjusted · 7.5 left" (left in the danger color when negative). */
function yearLine(y, label, cls) {
  const parts = [`${label} ${longDate(y.start)} – ${longDate(y.end)}`, `${fmtDays(y.allowance_days)} ${dayWord(y.allowance_days)}`, `${fmtDays(y.used_days)} used`];
  if (Number(y.adjust_days)) parts.push(`${fmtDays(y.adjust_days, { sign: true })} adjusted`);
  return h(`p.${cls}`, parts.join(' \u00b7 '), ' \u00b7 ', h('span', { class: y.balance_days < 0 ? 'pto-neg' : undefined }, `${fmtDays(y.balance_days)} left`));
}

const TYPE = (x) => (x.kind === 'use' ? 'Vacation' : 'Adjustment');
const amount = (x) => (x.kind === 'use' ? (Number(x.days) === 1 ? 'Full day' : 'Half day') : `${fmtDays(x.days, { sign: true })} ${dayWord(x.days)}`);
/** Parse "+2", "-1", "−0.5", "3" → number; anything else (commas, spaces, letters) → NaN. Never guess. */
const parseSigned = (s) => { const t = String(s).trim().replace(/^−/, '-'); return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN; };

/** Record/edit vacation taken (kind 'use': full or half day) or an adjustment (kind 'adjust': ± days). Resolves with the API response, or null. */
function vacationForm(emp, kind, entry = null) {
  const isUse = kind === 'use';
  const date = h('input', { type: 'date', name: 'date', id: 'vac-date', value: entry ? entry.date : dateStr(), autofocus: true });
  const radio = (v, label) => h('label.seg-opt', h('input', { type: 'radio', name: 'vac-length', value: v, checked: entry ? Number(entry.days) === Number(v) : v === '1' }), h('span', label));
  const length = h('div.seg.vac-length', { role: 'radiogroup', 'aria-label': 'Length', id: 'vac-length' },
    radio('1', `Full day (${VACATION_DAY_HOURS} h)`), radio('0.5', `Half day (${VACATION_DAY_HOURS / 2} h)`));
  const days = h('input', { type: 'text', name: 'days', id: 'vac-days', inputmode: 'decimal', autocomplete: 'off', placeholder: '+2 or −1', value: entry ? fmtDays(entry.days, { sign: true }) : '' });
  const note = h('input', { type: 'text', name: 'note', id: 'vac-note', maxlength: NOTE_MAX, autocomplete: 'off', value: entry?.note || '',
    placeholder: isUse ? 'Optional. For example: family trip' : 'Optional. For example: used before PunchClock' });
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const warnBox = h('div.alert.alert-warn.vac-warnings', { hidden: true, role: 'alert' });
  const errs = {};
  const inputs = { date, days: isUse ? length : days, note };
  const errNode = (k) => (errs[k] = h('div.field-error', { hidden: true, id: `vac-err-${k}` }));
  for (const [k, el] of Object.entries(inputs)) {
    el.setAttribute('aria-describedby', `vac-err-${k}`);
    const clear = () => { if (errs[k]) errs[k].hidden = true; el.removeAttribute('aria-invalid'); warnBox.hidden = true; };
    el.addEventListener('input', clear); el.addEventListener('change', clear);
  }
  const showErr = (k, msg) => {
    if (!errs[k]) return setError(err, msg);
    errs[k].textContent = msg; errs[k].hidden = false;
    inputs[k].setAttribute('aria-invalid', 'true');
    (k === 'days' && isUse ? length.querySelector('input:checked') || length.querySelector('input') : inputs[k]).focus();
  };
  const name = `${emp.first_name} ${emp.last_name}`;
  const title = entry ? (isUse ? 'Edit vacation' : 'Edit vacation adjustment') : (isUse ? `Record vacation: ${name}` : `Adjust vacation days: ${name}`);

  let m;
  async function save(btn, confirm = false) {
    setError(err, null);
    Object.values(errs).forEach((n) => { n.hidden = true; });
    const picked = length.querySelector('input:checked');
    const d0 = isUse ? (picked ? Number(picked.value) : NaN) : parseSigned(days.value);
    const body = { date: date.value, days: d0, note: note.value.trim() || null };
    if (!body.date) return showErr('date', 'Choose the date.');
    if (isUse && !picked) return showErr('days', 'Choose Full day or Half day.');
    if (!isUse && days.value.trim() !== '' && Number.isNaN(d0)) return showErr('days', 'Use digits only, for example +2, −1 or −0.5.');
    if (!isUse && !Number.isFinite(d0)) return showErr('days', 'Enter days with a sign, for example +2 or −1.');
    if (!isUse && d0 === 0) return showErr('days', 'Enter a number other than 0.');
    if (entry) {
      for (const k of Object.keys(body)) if (body[k] === (k === 'days' ? Number(entry.days) : entry[k] ?? null)) delete body[k];
      if (!Object.keys(body).length) return m.close(null);
    } else body.kind = kind;
    if (confirm) body.confirm = true;
    btn.disabled = true;
    try {
      const res = entry ? await patch(`/admin/vacation/${entry.id}`, body) : await post(`/admin/employees/${emp.id}/vacation`, body);
      m.close(res || {});
    } catch (ex) {
      if (ex instanceof ApiError && ex.code === 'VACATION_WARNINGS') {
        const ws = ex.body.warnings || [];
        fill(warnBox,
          h('strong', ws.length === 1 ? 'Check this before saving:' : 'Check these before saving:'),
          h('ul.vac-warn-list', ws.map((w) => h('li', { dataset: { code: w.code } }, w.message || w.code))),
          h('div.btn-row', h('button.btn.btn-small.vac-save-anyway', { type: 'button', onclick: (e) => save(e.currentTarget, true) }, 'Save anyway'),
            h('span.hint', 'Or change the entry above.')));
        warnBox.hidden = false;
        warnBox.querySelector('.vac-save-anyway').focus();
      } else if (ex instanceof ApiError && ex.code === 'INVALID_VACATION') showErr(ex.body.field, ex.body.message || 'Check this field.');
      else setError(err, errorText(ex));
    } finally { btn.disabled = false; }
  }

  m = modal({
    title,
    body: h('div.vac-form', err,
      field('Date', date, errNode('date')),
      isUse ? h('div.field', h('label', { id: 'vac-length-label' }, 'Length'), length, errNode('days'))
        : field('Days (+ or −)', days, h('div.hint', 'Steps of 0.5. Use − for days already taken this vacation year before PunchClock tracked them, '
          + 'or to lower a starting balance; + for extra days. Counts in the vacation year of the date.'), errNode('days')),
      field('Note', note, errNode('note')),
      warnBox,
      h('p.hint', isUse ? `Vacation is paid on the timesheet and in the Excel timesheet: ${VACATION_DAY_HOURS} h for a full day, ${VACATION_DAY_HOURS / 2} h for a half day${otEnabled() ? '. It doesn’t count toward overtime' : ''}.`
        : 'An adjustment only changes that vacation year’s days left. It is never paid.')),
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: entry ? 'Save' : isUse ? 'Record vacation' : 'Save adjustment', class: 'btn-primary', submit: true, onClick: (_close, btn) => save(btn) },
    ],
  });
  length.setAttribute('aria-labelledby', 'vac-length-label');
  return m.done;
}

/** Vacation section for an existing employee (edit modal, under PTO). onSetHireDate: focus the form's hire date. Returns { el, changed() }. */
export function vacationSection(emp, { onSetHireDate } = {}) {
  let changed = false;
  const balEl = h('div.vac-balance');
  const yearBox = h('div.vac-years');
  const listBox = h('div.vac-list', h('p.muted', 'Loading vacation…'));
  const useBtn = h('button.btn.btn-small.vac-use', { type: 'button', onclick: () => edit('use') }, 'Record vacation');
  const adjBtn = h('button.btn.btn-small.btn-ghost.vac-adjust', { type: 'button', onclick: () => edit('adjust') }, 'Adjust days');

  function years({ year, next_year: next }) {
    if (year) fill(balEl, `${fmtDays(year.balance_days)}`, h('span.muted', ` ${dayWord(year.balance_days)} left`));
    else balEl.replaceChildren();
    balEl.classList.toggle('pto-neg', !!year && year.balance_days < 0);
    const first = year ? yearLine(year, 'Vacation year', 'vac-year')
      : emp.hire_date ? h('p.vac-year.muted', `Vacation starts on the hire date, ${longDate(emp.hire_date)}.`)
        : h('div.alert.alert-warn.vac-nohire', h('strong', 'No hire date. '),
          'Set the hire date to track vacation: the days refill to the yearly amount on each hire-date anniversary.',
          onSetHireDate ? h('div.btn-row', h('button.btn.btn-small.vac-set-hire', { type: 'button', onclick: onSetHireDate }, 'Set hire date')) : null);
    fill(yearBox, first, next ? yearLine(next, 'Next vacation year', 'vac-next') : null);
  }

  async function load() {
    let data;
    try { data = await get(`/admin/employees/${emp.id}/vacation`); } catch (ex) { listBox.replaceChildren(h('div.alert.alert-error', errorText(ex))); return; }
    years(data);
    listBox.replaceChildren(table([
      { label: 'Date', cell: (x) => fmtDate(x.date, { year: true }) },
      { label: 'Type', cell: (x) => TYPE(x) },
      { label: 'Days', class: 'vac-amount', cell: (x) => h('span', { title: x.kind === 'use' ? `${Number(x.days) * VACATION_DAY_HOURS} paid hours` : 'Not paid' }, amount(x)) },
      { label: 'Note', class: 'msg', cell: (x) => (x.note ? nameCell(x.note, { lines: 1 }) : '') },
      { label: 'Entered by', class: 'opt', cell: (x) => x.created_by_username || h('span.muted', 'Unknown') },
      { label: '', class: 'actions', cell: (x) => [
        h('button.btn.btn-small', { type: 'button', onclick: () => edit(x.kind, x) }, 'Edit'),
        h('button.btn.btn-small.btn-ghost.btn-danger-text', { type: 'button', onclick: () => remove(x) }, 'Delete'),
      ] },
    ], newestFirst(data.entries, 'date'), {
      empty: 'No vacation entries yet. Use Adjust days for days already taken this vacation year before PunchClock.',
      rowClass: (x) => `vac-row vac-${x.kind}`,
    }));
  }

  async function edit(kind, entry) {
    const res = await vacationForm(emp, kind, entry);
    if (!res) return;
    changed = true;
    toast(entry ? 'Vacation entry saved.' : kind === 'use' ? 'Vacation recorded.' : 'Vacation days adjusted.');
    await load();
  }

  async function remove(x) {
    const what = `${TYPE(x).toLowerCase()}, ${amount(x).toLowerCase()} on ${fmtDate(x.date, { year: true })}`;
    const ok = await confirmBox({ title: 'Delete vacation entry', message: `Delete this entry (${what})? Days left are recalculated${x.kind === 'use' ? ' and the hours are removed from timesheets and the Excel timesheet' : ''}.`, confirmLabel: 'Delete entry', danger: true });
    if (!ok) return;
    try { await del(`/admin/vacation/${x.id}`); changed = true; toast('Vacation entry deleted.'); await load(); } catch (ex) { toast(errorText(ex), 'error'); }
  }

  const el = h('section.vac-section', { 'aria-label': 'Vacation' },
    h('div.vac-head', h('div', h('h3', 'Vacation'), balEl), h('div.btn-row', useBtn, adjBtn)),
    yearBox, listBox);
  load();
  return { el, changed: () => changed };
}
