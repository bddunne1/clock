// Admin login.
import { post, errorText } from '../api.js';
import { state, navigate } from '../state.js';
import { h, field, setError, busy } from '../ui.js';

export function render(root) {
  const username = h('input', { name: 'username', autocomplete: 'username', required: true, autofocus: true });
  const password = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  const submit = h('button.btn.btn-primary.btn-block', { type: 'submit' }, 'Log in');

  const form = h('form.auth-card.card', { novalidate: true },
    h('div.auth-logo', '⏱'),
    h('h1', 'PunchClock Admin'),
    h('p.muted', 'Log in to manage employees, time entries and payroll.'),
    err,
    field('Username', username),
    field('Password', password),
    submit,
    h('a.btn.btn-ghost.btn-block.kiosk-back', { href: '/' }, '← Back to kiosk'));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    setError(err, null);
    if (!username.value.trim() || !password.value) return setError(err, 'Enter your username and password.');
    busy(submit, async () => {
      try {
        const { admin } = await post('/admin/login', { username: username.value.trim(), password: password.value });
        state.admin = admin;
        const back = sessionStorage.getItem('pc_return');
        sessionStorage.removeItem('pc_return');
        navigate(back && !back.startsWith('#/login') ? back : '#/dashboard');
      } catch (ex) {
        password.value = '';
        password.focus();
        setError(err, errorText(ex));
      }
    });
  });

  root.append(h('div.auth-wrap', form));
}
