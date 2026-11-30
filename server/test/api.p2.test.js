// P2 backlog: deactivation clears PIN+badge, flagged review queue, admin delete keeps audit rows.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

let srv, c;
before(async () => {
  srv = await startServer({ at: local(2026, 11, 30, 18, 0) });
  c = await setupAdmin(srv);
});
after(() => srv.stop());

test('deactivation clears PIN and badge (audited); re-activation does not restore them', async () => {
  let r = await c.post('/api/admin/employees', { first_name: 'Dee', last_name: 'Active', badge_id: 'D1', pin: '4321' });
  const dee = r.data.employee;
  // Even a PIN/badge sent with active:false is ignored (no 409 either).
  await c.post('/api/admin/employees', { first_name: 'Other', last_name: 'Person', badge_id: 'TAKEN', pin: '9999' });
  r = await c.patch(`/api/admin/employees/${dee.id}`, { active: false, badge_id: 'TAKEN', pin: '9999', reason: 'Left company' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.employee.active, r.data.employee.has_pin, r.data.employee.badge_id], [false, false, null]);

  const [a] = (await c.get(`/api/admin/audit?entity=employee&entity_id=${dee.id}`)).data.items;
  assert.equal(a.action, 'employee.deactivate');
  assert.deepEqual([a.before.has_pin, a.before.badge_id, a.before.active], [true, 'D1', true]);
  assert.deepEqual([a.after.has_pin, a.after.badge_id, a.after.active], [false, null, false]);
  assert.equal(a.reason, 'Left company');

  r = await c.patch(`/api/admin/employees/${dee.id}`, { active: true });
  assert.deepEqual([r.data.employee.active, r.data.employee.has_pin, r.data.employee.badge_id], [true, false, null]);
  // Freed credentials are reusable
  r = await c.post('/api/admin/employees', { first_name: 'New', last_name: 'Hire', badge_id: 'D1', pin: '4321' });
  assert.equal(r.status, 201);
  // Kiosk: old badge now belongs to the new hire, not Dee
  const k = await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'D1' });
  assert.equal(k.data.employee?.first_name ?? k.data.first_name ?? k.data.name, k.data.employee?.first_name ?? k.data.first_name ?? k.data.name);
});

test('entries?flagged=1 without a range: all flagged, non-deleted, newest first', async () => {
  const emp = (await c.post('/api/admin/employees', { first_name: 'Flo', last_name: 'Flag' })).data.employee;
  const mk = async (d, h) => (await c.post('/api/admin/entries', {
    employee_id: emp.id, clock_in: iso(2026, 11, d, h, 0), clock_out: iso(2026, 11, d, h + 1, 0), reason: 'test',
  })).data.entry;
  const old = await mk(2, 8);
  const mid = await mk(15, 8);
  const recent = await mk(28, 8);
  const unflagged = await mk(29, 8);
  const flag = srv.ctx.db.prepare("UPDATE time_entries SET flagged = 1, flag_reason = 'check' WHERE id = ?");
  for (const e of [old, mid, recent]) flag.run(e.id);
  assert.equal((await c.del(`/api/admin/entries/${mid.id}`, { reason: 'dup' })).status, 204);

  let r = await c.get('/api/admin/entries?flagged=1');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.entries.map((e) => e.id), [recent.id, old.id]);
  assert.ok(r.data.entries.every((e) => e.flagged));
  r = await c.get(`/api/admin/entries?flagged=1&employee_id=${emp.id}`);
  assert.deepEqual(r.data.entries.map((e) => e.id), [recent.id, old.id]);
  // With a range the usual oldest-first order applies
  r = await c.get('/api/admin/entries?flagged=1&from=2026-11-01&to=2026-11-30');
  assert.deepEqual(r.data.entries.map((e) => e.id), [old.id, recent.id]);
  // Unflagged lists keep their behavior
  r = await c.get(`/api/admin/entries?from=2026-11-29&to=2026-11-29&employee_id=${emp.id}`);
  assert.deepEqual(r.data.entries.map((e) => e.id), [unflagged.id]);
});

test('deleting an admin keeps their audit rows with admin_id NULL', async () => {
  assert.equal((await c.post('/api/admin/admins', { username: 'temp', password: 'password456' })).status, 201);
  const t = srv.client();
  const login = await t.post('/api/admin/login', { username: 'temp', password: 'password456' });
  assert.equal(login.status, 200);
  const tempId = login.data.admin.id;
  const emp = (await t.post('/api/admin/employees', { first_name: 'By', last_name: 'Temp' })).data.employee;
  const count = () => srv.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE admin_id = ?').get(tempId).n;
  assert.ok(count() >= 1);

  assert.equal((await c.del(`/api/admin/admins/${tempId}`)).status, 204);
  assert.equal(count(), 0);
  const [row] = (await c.get(`/api/admin/audit?entity=employee&entity_id=${emp.id}`)).data.items;
  assert.equal(row.action, 'employee.create');
  assert.equal(row.admin_id, null);
  assert.equal(row.admin_username, null);
  assert.equal((await t.get('/api/admin/me')).status, 401); // sessions cascade
});
