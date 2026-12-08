// Shared app state + small cached lookups used by several views.
import { get } from './api.js';

export const state = {
  admin: null,       // { id, username }
  settings: null,    // cached settings object
};

export function navigate(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

/** Current hash route params, e.g. #/entries?employee_id=3 → { employee_id: '3' }. */
export function routeParams() {
  const q = location.hash.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}

/** Replace the hash query without re-rendering the view. */
export function setRouteParams(params) {
  const base = location.hash.split('?')[0] || '#/';
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) u.set(k, v);
  const s = u.toString();
  history.replaceState(null, '', s ? `${base}?${s}` : base);
}

export async function loadSettings(force = false) {
  if (!state.settings || force) {
    const { settings } = await get('/admin/settings');
    state.settings = settings;
    setBrand(settings.company_name);
  }
  return state.settings;
}

export function setBrand(name) {
  const el = document.getElementById('brand-name');
  if (el) el.textContent = name || 'PunchClock';
  document.title = `${name || 'PunchClock'} Admin`;
}

/** All employees (active + inactive) for pickers, sorted by last, first. */
export async function loadEmployees(active = 'all') {
  const { employees } = await get('/admin/employees', { active });
  return employees;
}

export const fullName = (e) => `${e.last_name}, ${e.first_name}`;

/** Overtime on? (setting `ot_enabled`, docs/API.md "Overtime on/off"). Missing = an older server that always calculates OT. */
export const otEnabled = (obj = state.settings) => !obj || obj.ot_enabled !== false;
