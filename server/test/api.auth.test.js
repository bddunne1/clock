import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local } from './helpers/server.js';

let srv;
before(async () => { srv = await startServer({ at: local(2026, 11, 30, 9, 0) }); });
after(() => srv.stop());

test('health needs no auth', async () => {
  const r = await srv.client().get('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.match(r.data.version, /^\d+\.\d+\.\d+/);
});

test('unknown API route → JSON 404; bad JSON → 400', async () => {
  const c = srv.client();
  let r = await c.get('/api/nope');
  assert.deepEqual([r.status, r.data.error], [404, 'NOT_FOUND']);
  const res = await fetch(`${srv.base}/api/kiosk/punch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'BAD_REQUEST');
});

test('setup flow: localhost only, once, logs in', async () => {
  const c = srv.client();
  assert.deepEqual((await c.get('/api/setup/status')).data, { needs_setup: true });
  // admin endpoints locked before setup
  assert.equal((await c.get('/api/admin/me')).status, 401);

  let r = await c.post('/api/setup', { username: 'boss', password: 'password123' }, { 'x-test-ip': '192.168.1.20' });
  assert.deepEqual([r.status, r.data.error], [403, 'FORBIDDEN_IP']);
  r = await c.post('/api/setup', { username: 'boss', password: 'short' });
  assert.equal(r.status, 400);

  r = await c.post('/api/setup', { username: 'boss', password: 'password123' });
  assert.equal(r.status, 201);
  assert.equal(r.data.admin.username, 'boss');
  assert.match(r.setCookie, /^pc_session=[^;]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200$/);
  assert.equal((await c.get('/api/admin/me')).data.admin.username, 'boss');

  assert.deepEqual((await c.get('/api/setup/status')).data, { needs_setup: false });
  r = await srv.client().post('/api/setup', { username: 'evil', password: 'password123' });
  assert.deepEqual([r.status, r.data.error], [409, 'ALREADY_SETUP']);
});

test('login / logout / me', async () => {
  const c = srv.client();
  let r = await c.post('/api/admin/login', { username: 'boss', password: 'wrongpass' }, { 'x-test-ip': '10.0.0.1' });
  assert.deepEqual([r.status, r.data.error], [401, 'BAD_LOGIN']);
  r = await c.post('/api/admin/login', { username: 'BOSS', password: 'password123' }, { 'x-test-ip': '10.0.0.1' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.admin, { id: 1, username: 'boss' });
  assert.equal((await c.get('/api/admin/me')).status, 200);
  r = await c.post('/api/admin/logout');
  assert.equal(r.status, 204);
  r = await c.get('/api/admin/me');
  assert.deepEqual([r.status, r.data.error], [401, 'UNAUTHENTICATED']);
});

test('login rate limit: 5 failures/min per IP → 429', async () => {
  const c = srv.client();
  const h = { 'x-test-ip': '10.0.0.99' };
  for (let i = 0; i < 5; i++) {
    assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'nopenope' }, h)).status, 401);
  }
  let r = await c.post('/api/admin/login', { username: 'boss', password: 'password123' }, h);
  assert.deepEqual([r.status, r.data.error], [429, 'RATE_LIMITED']);
  // other IPs unaffected
  assert.equal((await srv.client().post('/api/admin/login', { username: 'boss', password: 'password123' }, { 'x-test-ip': '10.0.0.98' })).status, 200);
  srv.advance(61_000);
  r = await c.post('/api/admin/login', { username: 'boss', password: 'password123' }, h);
  assert.equal(r.status, 200);
});

test('session expires after 12 h', async () => {
  const c = srv.client();
  await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
  srv.advance(11.9 * 3600_000);
  assert.equal((await c.get('/api/admin/me')).status, 200);
  srv.advance(0.2 * 3600_000);
  assert.equal((await c.get('/api/admin/me')).status, 401);
});

test('forged / garbage cookie rejected', async () => {
  const r = await srv.client().get('/api/admin/me', { cookie: 'pc_session=abc' });
  assert.equal(r.status, 401);
});

test('admin users management', async () => {
  const c = srv.client();
  await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
  let r = await c.post('/api/admin/admins', { username: 'mgr', password: 'password456' });
  assert.equal(r.status, 201);
  const mgrId = r.data.admin.id;
  r = await c.post('/api/admin/admins', { username: 'MGR', password: 'password456' });
  assert.deepEqual([r.status, r.data.error], [409, 'DUPLICATE_USERNAME']);
  r = await c.post('/api/admin/admins', { username: 'x', password: 'short' });
  assert.equal(r.status, 400);
  r = await c.get('/api/admin/admins');
  assert.deepEqual(r.data.admins.map((a) => a.username), ['boss', 'mgr']);
  assert.ok(r.data.admins[0].last_login_at);
  assert.equal('password_hash' in r.data.admins[0], false);

  // mgr logs in, boss changes mgr's password → mgr's session is revoked
  const m = srv.client();
  assert.equal((await m.post('/api/admin/login', { username: 'mgr', password: 'password456' })).status, 200);
  r = await c.patch(`/api/admin/admins/${mgrId}`, { password: 'newpassword1' });
  assert.equal(r.status, 200);
  assert.equal((await m.get('/api/admin/me')).status, 401);
  assert.equal((await m.post('/api/admin/login', { username: 'mgr', password: 'newpassword1' })).status, 200);

  // self-delete refused; mgr deletes boss; then mgr is last admin
  r = await c.del('/api/admin/admins/1');
  assert.equal(r.status, 409);
  r = await m.del('/api/admin/admins/1');
  assert.equal(r.status, 204);
  assert.equal((await c.get('/api/admin/me')).status, 401); // boss's session cascaded away
  r = await m.del(`/api/admin/admins/${mgrId}`);
  assert.equal(r.status, 409);
  const audit = (await m.get('/api/admin/audit?entity=admin')).data;
  assert.ok(audit.items.some((i) => i.action === 'admin.delete' && i.entity_id === 1));
});
