// Audit log viewer: paged list with entity filter and a before → after diff per row.
import { get, errorText } from '../api.js';
import { h, table, pageHead, select, toast, nameCell } from '../ui.js';
import { routeParams, setRouteParams } from '../state.js';
import { fmtDateTime, toLocalInput } from '../time.js';

const LIMIT = 50;
const ENTITIES = [['', 'Everything'], ['entry', 'Time entries'], ['employee', 'Employees'], ['settings', 'Settings'], ['admin', 'Admins'], ['backup', 'Backups']];
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const HIDDEN_KEYS = new Set(['id', 'pin_hmac', 'password_hash', 'updated_at', 'created_at', 'deleted_at']);

function parseJson(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return v; }
}

function show(v) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string' && ISO_RE.test(v)) return fmtDateTime(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Render before/after as a compact list of changed fields. */
function diff(item) {
  const before = parseJson(item.before_json ?? item.before);
  const after = parseJson(item.after_json ?? item.after);
  if ((before && typeof before !== 'object') || (after && typeof after !== 'object')) {
    return h('span.small', `${show(before)} → ${show(after)}`);
  }
  if (!before !== !after) return snapshot(before || after, before ? 'Deleted' : 'Created');
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter((k) => !HIDDEN_KEYS.has(k));
  const rows = [];
  for (const k of keys) {
    const b = before ? before[k] : undefined, a = after ? after[k] : undefined;
    if (before && after && JSON.stringify(b) === JSON.stringify(a)) continue;
    const same = typeof a === 'string' && typeof b === 'string' && ISO_RE.test(a) && toLocalInput(a) === toLocalInput(b);
    if (same) continue;
    rows.push(h('li', h('span.k', k.replace(/_/g, ' ')), ': ',
      before ? h('span.before', show(b)) : null, before && after ? ' → ' : '', after ? h('span.after', show(a)) : null));
  }
  if (('pin_hmac' in (before || {}) || 'pin_hmac' in (after || {})) && JSON.stringify(before?.pin_hmac) !== JSON.stringify(after?.pin_hmac)) {
    rows.push(h('li', h('span.k', 'PIN'), ': changed'));
  }
  return rows.length ? h('ul.diff', rows) : h('span.muted.small', '—');
}

/** One-sided record (create/delete): short headline + expandable full field list. */
function snapshot(obj, verb) {
  let head;
  if (obj.clock_in) head = `${obj.employee_name ? `${obj.employee_name}: ` : ''}${fmtDateTime(obj.clock_in)} – ${obj.clock_out ? fmtDateTime(obj.clock_out) : 'open'}`;
  else if (obj.first_name || obj.last_name) head = `${obj.first_name || ''} ${obj.last_name || ''}`.trim();
  else if (obj.username) head = obj.username;
  else if (obj.path || obj.error) head = obj.ok === false ? `Failed: ${obj.error || ''}` : obj.path || '';
  const keys = Object.keys(obj).filter((k) => !HIDDEN_KEYS.has(k));
  return h('div.small',
    head ? h('div', h('span.k.muted', `${verb}: `), head) : null,
    keys.length ? h('details', h('summary.muted', `${keys.length} fields`),
      h('ul.diff', keys.map((k) => h('li', h('span.k', k.replace(/_/g, ' ')), ': ', show(obj[k]))))) : null);
}

const actionLabel = (a) => String(a || '').replace(/[._]/g, ' ');

export async function render(root) {
  const params = routeParams();
  let offset = Number(params.offset) || 0;
  const entitySel = select('entity', ENTITIES, params.entity || '');
  const entityId = h('input', { type: 'number', min: 1, placeholder: 'ID', value: params.entity_id || '', class: 'narrow', 'aria-label': 'Entity ID' });
  const listBox = h('div');
  const pager = h('div.pager');

  let adminNames = {};
  try {
    const { admins } = await get('/admin/admins');
    adminNames = Object.fromEntries(admins.map((a) => [a.id, a.username]));
  } catch { /* names optional */ }

  root.append(
    pageHead('Audit log'),
    h('div.toolbar', h('label.inline', 'Show ', entitySel), h('label.inline', 'ID ', entityId),
      h('span.muted.toolbar-count', 'Every change to entries, employees, settings and admins is recorded here.')),
    listBox, pager);

  async function load() {
    setRouteParams({ entity: entitySel.value, entity_id: entityId.value, offset: offset || '' });
    let res;
    try {
      res = await get('/admin/audit', { limit: LIMIT, offset, entity: entitySel.value, entity_id: entityId.value });
    } catch (ex) { toast(errorText(ex), 'error'); return; }
    const items = res.items || [];
    listBox.replaceChildren(table([
      { label: 'When', cell: (i) => h('span.nowrap', fmtDateTime(i.ts)) },
      { label: 'Who', class: 'code', cell: (i) => (i.admin_id == null ? h('span.muted', 'System') : nameCell(i.admin_username || adminNames[i.admin_id] || `Admin #${i.admin_id}`, { lines: 1 })) },
      { label: 'Action', cell: (i) => h('span.action', actionLabel(i.action)) },
      { label: 'Record', cell: (i) => h('span.nowrap', `${i.entity}${i.entity_id != null ? ` #${i.entity_id}` : ''}`) },
      { label: 'Changes', class: 'text', cell: diff },
      { label: 'Reason', class: 'text', cell: (i) => i.reason || h('span.muted', '—') },
    ], items, { empty: 'No changes recorded for this filter yet.' }));
    const total = res.total ?? items.length;
    const prev = h('button.btn.btn-small', { type: 'button', disabled: offset <= 0, onclick: () => { offset = Math.max(0, offset - LIMIT); load(); } }, 'Newer');
    const next = h('button.btn.btn-small', { type: 'button', disabled: offset + LIMIT >= total, onclick: () => { offset += LIMIT; load(); } }, 'Older');
    pager.replaceChildren(prev, h('span.muted', total ? `${offset + 1}–${Math.min(offset + items.length, total)} of ${total}` : ''), next);
  }

  entitySel.addEventListener('change', () => { offset = 0; load(); });
  entityId.addEventListener('change', () => { offset = 0; load(); });
  await load();
}
