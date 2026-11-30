// Admin users: list, add, change password, delete (not self / not last).
import { get, post, patch, del, errorText } from '../api.js';
import { h, table, pageHead, modal, field, setError, toast, confirmBox, badge } from '../ui.js';
import { state } from '../state.js';
import { fmtDateTime } from '../time.js';

function passwordModal({ title, withUsername = false, submitLabel, onSave }) {
  const username = withUsername ? h('input', { name: 'username', autocomplete: 'off', maxlength: 64, autofocus: true }) : null;
  const pw = h('input', { name: 'password', type: 'password', autocomplete: 'new-password' });
  const pw2 = h('input', { name: 'confirm', type: 'password', autocomplete: 'new-password' });
  const err = h('div.alert.alert-error', { hidden: true, role: 'alert' });
  return modal({
    title,
    body: h('div', err, username ? field('Username', username) : null, field('Password (at least 8 characters)', pw), field('Confirm password', pw2)),
    actions: [
      { label: 'Cancel', class: 'btn-ghost', onClick: (close) => close(null) },
      { label: submitLabel, class: 'btn-primary', submit: true, onClick: async (close, btn) => {
        setError(err, null);
        if (username && !username.value.trim()) return setError(err, 'Enter a username.');
        if (pw.value.length < 8) return setError(err, 'Password must be at least 8 characters.');
        if (pw.value !== pw2.value) return setError(err, 'Passwords do not match.');
        btn.disabled = true;
        try { await onSave({ username: username && username.value.trim(), password: pw.value }); close(true); }
        catch (ex) { setError(err, ex.code === 'BAD_REQUEST' || ex.status === 409 ? (ex.body.message || 'That username is already taken.') : errorText(ex)); }
        finally { btn.disabled = false; }
      } },
    ],
  }).done;
}

export async function render(root) {
  const listBox = h('div');
  const me = state.admin || {};
  root.append(
    pageHead('Admins',
      h('button.btn', { type: 'button', onclick: () => changePw({ id: me.id, username: me.username }) }, 'Change my password'),
      h('button.btn.btn-primary', { type: 'button', onclick: add }, '+ Add admin')),
    h('p.muted', 'Admins can manage employees, edit time entries, run reports and change settings. Everyone has the same access.'),
    listBox);

  async function load() {
    const { admins } = await get('/admin/admins');
    listBox.replaceChildren(table([
      { label: 'Username', cell: (a) => [h('strong', a.username), a.id === me.id ? [' ', badge('You', 'neutral')] : null] },
      { label: 'Created', cell: (a) => fmtDateTime(a.created_at) },
      { label: 'Last login', cell: (a) => (a.last_login_at ? fmtDateTime(a.last_login_at) : h('span.muted', 'Never')) },
      { label: '', class: 'actions', cell: (a) => [
        h('button.btn.btn-small', { type: 'button', onclick: () => changePw(a) }, 'Change password'),
        h('button.btn.btn-small.btn-ghost.btn-danger-text', {
          type: 'button', disabled: a.id === me.id || admins.length <= 1,
          title: a.id === me.id ? 'You cannot delete your own account' : admins.length <= 1 ? 'Cannot delete the last admin' : '',
          onclick: () => remove(a),
        }, 'Delete'),
      ] },
    ], admins));
  }

  async function add() {
    const ok = await passwordModal({ title: 'Add admin', withUsername: true, submitLabel: 'Add admin',
      onSave: ({ username, password }) => post('/admin/admins', { username, password }) });
    if (ok) { toast('Admin added.'); load(); }
  }

  async function changePw(a) {
    const ok = await passwordModal({ title: a.id === me.id ? 'Change my password' : `Change password for ${a.username}`, submitLabel: 'Change password',
      onSave: ({ password }) => patch(`/admin/admins/${a.id}`, { password }) });
    if (ok) toast('Password changed.');
  }

  async function remove(a) {
    const ok = await confirmBox({ title: 'Delete admin', message: `Delete admin "${a.username}"? They will no longer be able to log in.`, confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try { await del(`/admin/admins/${a.id}`); toast('Admin deleted.'); load(); } catch (ex) { toast(errorText(ex), 'error'); }
  }

  await load();
}
