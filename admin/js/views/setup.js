// First-run setup: create the first admin (only works on the kiosk PC via localhost).
import { get, post, errorText, ApiError } from '../api.js';
import { state, navigate } from '../state.js';
import { h, field, setError, busy } from '../ui.js';

export async function render(root) {
  let needs = true;
  try { ({ needs_setup: needs } = await get('/setup/status')); } catch { /* show form anyway */ }
  if (!needs) return navigate('#/login');

  const username = h('input', { name: 'username', autocomplete: 'username', required: true, autofocus: true, maxlength: 64 });
  const password = h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const confirm = h('input', { name: 'confirm', type: 'password', autocomplete: 'new-password', required: true });
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const submit = h('button.btn.btn-primary.btn-block', { type: 'submit' }, 'Create admin account');

  const form = h('form.auth-card.card', { novalidate: true },
    h('div.auth-logo', '⏱'),
    h('h1', 'Welcome to PunchClock'),
    h('p.muted', 'Create the first administrator account. You can add more admins later.'),
    err,
    field('Username', username),
    field('Password (at least 8 characters)', password),
    field('Confirm password', confirm),
    submit,
    h('p.muted.small', 'Setup can only be done on the kiosk PC itself (http://localhost:8080/admin/).'),
    h('a.btn.btn-ghost.btn-block.kiosk-back', { href: '/' }, '← Back to kiosk'));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    setError(err, null);
    const u = username.value.trim();
    if (!u) return setError(err, 'Please enter a username.');
    if (password.value.length < 8) return setError(err, 'Password must be at least 8 characters.');
    if (password.value !== confirm.value) return setError(err, 'Passwords do not match.');
    busy(submit, async () => {
      try {
        await post('/setup', { username: u, password: password.value });
        try { state.admin = (await get('/admin/me')).admin; } catch { state.admin = null; }
        navigate('#/dashboard');
      } catch (ex) {
        if (ex instanceof ApiError && ex.code === 'ALREADY_SETUP') return navigate('#/login');
        setError(err, ex instanceof ApiError && ex.status === 403
          ? 'Setup must be done on the kiosk PC itself. Open http://localhost:8080/admin/ there.'
          : errorText(ex));
      }
    });
  });

  root.append(h('div.auth-wrap', form));
}
