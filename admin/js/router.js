// Hash router + auth guard. Each view module exports render(root, params) → optional cleanup fn.
import { get, post, ApiError } from './api.js';
import { state, loadSettings, navigate } from './state.js';
import { h, toast, loading, modalOpen } from './ui.js';

const ROUTES = {
  setup: { load: () => import('./views/setup.js'), public: true },
  login: { load: () => import('./views/login.js'), public: true },
  dashboard: { load: () => import('./views/dashboard.js') },
  employees: { load: () => import('./views/employees.js') },
  entries: { load: () => import('./views/entries.js') },
  timesheets: { load: () => import('./views/timesheets.js') },
  exports: { load: () => import('./views/exports.js') },
  settings: { load: () => import('./views/settings.js') },
  holidays: { load: () => import('./views/holidays.js') },
  audit: { load: () => import('./views/audit.js') },
  admins: { load: () => import('./views/admins.js') },
};

const root = document.getElementById('view');
const sidebar = document.getElementById('sidebar');
let cleanup = null;
let renderSeq = 0;
let setupChecked = false;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, q = ''] = raw.split('?');
  return { name: path.split('/')[0] || 'dashboard', params: Object.fromEntries(new URLSearchParams(q)) };
}

async function ensureAuth() {
  if (state.admin) return true;
  try {
    const { admin } = await get('/admin/me');
    state.admin = admin;
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return false;
    throw e;
  }
}

async function needsSetup() {
  if (setupChecked) return false;
  try {
    const { needs_setup } = await get('/setup/status');
    if (!needs_setup) setupChecked = true;
    return needs_setup;
  } catch {
    return false; // endpoint unavailable (e.g. not localhost) → fall through to login
  }
}

function showChrome(on) {
  sidebar.hidden = !on;
  document.body.classList.toggle('public', !on);
  if (on) document.getElementById('user-name').textContent = state.admin ? state.admin.username : '';
}

function markNav(name) {
  for (const a of document.querySelectorAll('#nav a')) {
    a.classList.toggle('active', a.dataset.route === name);
    if (a.dataset.route === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

/**
 * After a render: focus the view's [autofocus] field (login/setup username) or else the view itself,
 * so screen readers start at the new page. Never steal focus from an open modal or from a control
 * the view already focused.
 */
function placeFocus() {
  if (modalOpen()) return;
  const active = document.activeElement;
  if (active && active !== root && root.contains(active)) return;
  const auto = root.querySelector('[autofocus]');
  (auto || root).focus({ preventScroll: true });
}

async function render() {
  const seq = ++renderSeq;
  let { name, params } = parseHash();
  if (!ROUTES[name]) name = 'dashboard';
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
  cleanup = null;

  try {
    if (name !== 'setup' && await needsSetup()) return navigate('#/setup');
    const route = ROUTES[name];
    if (!route.public) {
      const ok = await ensureAuth();
      if (!ok) {
        if (!location.hash.startsWith('#/login')) sessionStorage.setItem('pc_return', location.hash);
        return navigate('#/login');
      }
      loadSettings().catch(() => {});
    }
    if (seq !== renderSeq) return;
    showChrome(!route.public);
    markNav(name);
    root.replaceChildren(loading());
    const mod = await route.load();
    if (seq !== renderSeq) return;
    root.replaceChildren();
    cleanup = await mod.render(root, params);
    if (seq === renderSeq) placeFocus();
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e instanceof ApiError && e.status === 401) return; // api.js already redirected
    console.error(e);
    root.replaceChildren(h('div.error-page',
      h('h1', 'This page did not load'),
      h('p', e instanceof ApiError ? (e.body.message || e.code) : 'Cannot reach the PunchClock server. Check that it is running.'),
      h('button.btn.btn-primary', { type: 'button', onclick: () => render() }, 'Try again')));
  }
}

document.getElementById('logout-btn').addEventListener('click', async () => {
  try { await post('/admin/logout'); } catch { /* ignore */ }
  state.admin = null;
  state.settings = null;
  // On the kiosk PC (Edge kiosk mode, no back button) return to the punch screen; elsewhere show login.
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) { location.href = '/'; return; }
  toast('Logged out.');
  navigate('#/login');
});

window.addEventListener('hashchange', render);
render();
