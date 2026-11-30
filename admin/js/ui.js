// DOM helpers: element builder, table, modal, reason prompt, toast, form fields.
// All data goes through textContent (never innerHTML) to stay XSS-safe.
import { downloadCsv, errorText, ApiError } from './api.js';

/** h('div.card#id', { onclick, class, ... }, ...children) */
export function h(tag, attrs, ...children) {
  if (attrs === null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    children.unshift(attrs);
    attrs = {};
  }
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9-]*)(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value' || k === 'checked' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) { el.replaceChildren(); return el; }

/** Replace children, skipping null/false and flattening arrays (unlike native replaceChildren). */
export function fill(el, ...children) { el.replaceChildren(); append(el, children); return el; }

/** columns: [{ label, cell: row => node|string, class?, align? }], rows: [] */
export function table(columns, rows, { empty = 'Nothing to show.', rowClass, onRowClick, foot } = {}) {
  const thead = h('thead', h('tr', columns.map((c) => h('th', { class: c.class }, c.label))));
  const tbody = h('tbody');
  if (!rows.length) {
    tbody.append(h('tr.empty', h('td', { colspan: columns.length }, empty)));
  }
  for (const r of rows) {
    const tr = h('tr', { class: rowClass ? rowClass(r) : undefined },
      columns.map((c) => h('td', { class: c.class }, c.cell(r))));
    if (onRowClick) {
      tr.classList.add('clickable');
      tr.addEventListener('click', (e) => { if (!e.target.closest('button,a,input')) onRowClick(r); });
    }
    tbody.append(tr);
  }
  const t = h('table.table', thead, tbody);
  if (foot) t.append(h('tfoot', foot));
  return h('div.table-wrap', t);
}

/**
 * Open a modal. body: node; actions: [{ label, class, onClick: (close) => any, submit? }].
 * Returns { el, close, done: Promise } — done resolves with the value passed to close().
 */
export function modal({ title, body, actions = [], wide = false, onOpen }) {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  const prevFocus = document.activeElement;
  const footer = h('div.modal-actions');
  const form = h('form.modal-form', { novalidate: true }, h('div.modal-body', body), footer);
  const box = h('div.modal', { class: wide ? 'modal-wide' : undefined, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div.modal-head', h('h2', title), h('button.modal-x', { type: 'button', 'aria-label': 'Close', onclick: () => close(null) }, '×')),
    form);
  const backdrop = h('div.modal-backdrop', box);
  const close = (value) => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    resolve(value);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(null); };
  let submitting = false;
  form.addEventListener('submit', (e) => e.preventDefault());
  for (const a of actions) {
    const btn = h('button.btn', { type: a.submit ? 'submit' : 'button', class: a.class }, a.label);
    footer.append(btn);
    if (!a.submit) { btn.addEventListener('click', () => a.onClick(close, btn)); continue; }
    form.addEventListener('submit', async () => {
      if (submitting) return;
      submitting = true;
      try { await a.onClick(close, btn); } finally { submitting = false; }
    });
  }
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  const first = box.querySelector('[autofocus], input:not([type=hidden]):not([readonly]), select, textarea');
  (first || box.querySelector('.btn')).focus();
  if (onOpen) onOpen(box);
  return { el: box, close, done };
}

/**
 * Ask for a reason. Resolves to the trimmed reason string, or null if cancelled.
 * required=false allows empty (resolves to '').
 */
export function askReason({ title, message, confirmLabel = 'Save', danger = false, required = true, details, placeholder }) {
  const input = h('textarea', { name: 'reason', rows: 3, maxlength: 500, autofocus: true, placeholder: placeholder || (required ? 'For example: confirmed with the employee' : 'Optional') });
  const err = h('div.field-error', { hidden: true });
  const body = h('div',
    message ? h('p', message) : null,
    details || null,
    field(required ? 'Reason (saved in the audit log)' : 'Reason (optional)', input, err));
  const m = modal({
    title, body,
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: confirmLabel, class: danger ? 'btn-danger' : 'btn-primary', submit: true, onClick: (close) => {
        const v = input.value.trim();
        if (required && !v) { err.textContent = 'Enter a reason. It is saved in the audit log.'; err.hidden = false; input.focus(); return; }
        close(v);
      } },
    ],
  });
  return m.done;
}

export function confirmBox({ title, message, confirmLabel = 'OK', danger = false }) {
  return modal({
    title, body: h('p', message),
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(false) },
      { label: confirmLabel, class: danger ? 'btn-danger' : 'btn-primary', submit: true, onClick: (close) => close(true) },
    ],
  }).done;
}

export function toast(message, type = 'ok') {
  const t = h('div.toast', { class: `toast-${type}`, role: type === 'error' ? 'alert' : 'status' }, message);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.classList.add('toast-out'), type === 'error' ? 5000 : 2800);
  setTimeout(() => t.remove(), type === 'error' ? 5400 : 3200);
}

/** Labelled form field wrapper. extra: hint/error nodes. */
export function field(label, input, ...extra) {
  if (!input.id) input.id = `f-${Math.random().toString(36).slice(2, 9)}`;
  return h('div.field', h('label', { for: input.id }, label), input, ...extra);
}

export function select(name, options, value) {
  return h('select', { name },
    options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
}

/** Show an error message box inside `container` (or clear it with msg=null). */
export function setError(container, msg) {
  container.textContent = msg || '';
  container.hidden = !msg;
}

/** Disable a button while an async action runs. */
export async function busy(btn, fn) {
  const was = btn.disabled;
  btn.disabled = true;
  btn.classList.add('is-busy');
  try { return await fn(); } finally { btn.disabled = was; btn.classList.remove('is-busy'); }
}

/** Status label: kind = 'in' (clocked in), 'out' (clocked out), 'flag' (needs review), 'alert', 'muted'. */
export function badge(text, kind = 'muted') {
  return h('span.badge', { class: `badge-${kind}` }, text);
}

export function pageHead(title, ...right) {
  return h('div.page-head', h('h1', title), h('div.page-actions', right));
}

export function loading() { return h('div.loading', { role: 'status' }, 'Loading'); }

/**
 * Link to a CSV export. A plain click checks the session first (see downloadCsv) so an expired
 * session goes to the login page rather than saving an error as a CSV file.
 */
export function csvLink(label, cls = '') {
  const a = h('a.btn', { class: cls || undefined, download: '' }, label);
  a.addEventListener('click', async (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    if (a.classList.contains('disabled') || a.classList.contains('is-busy')) return;
    a.classList.add('is-busy');
    try { await downloadCsv(a.href); } catch (ex) {
      if (!(ex instanceof ApiError && ex.status === 401)) toast(errorText(ex), 'error');
    } finally { a.classList.remove('is-busy'); }
  });
  return a;
}

/** Login/setup page: same split as the kiosk idle screen (ink left, panel right with the form). */
export function authFrame({ title, lead, form }) {
  return h('div.auth',
    h('div.auth-intro',
      h('div.auth-brand', 'PunchClock'),
      h('div.auth-hero', h('h1', title), h('p', lead)),
      h('a.kiosk-back', { href: '/' }, 'Back to kiosk')),
    h('div.auth-panel', form));
}
