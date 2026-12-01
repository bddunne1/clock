import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local } from './helpers/server.js';

let srv, admin, kiosk, ann, bob;

before(async () => {
  srv = await startServer({ at: local(2026, 11, 30, 8, 0) });
  admin = await setupAdmin(srv);
  kiosk = srv.client();
  ann = (await admin.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', badge_id: '0001234567', pin: '4321', message: 'Hi Ann!' })).data.employee;
  bob = (await admin.post('/api/admin/employees', { first_name: 'Bob', last_name: 'Ray', pin: '5555', active: false })).data.employee;
});
after(() => srv.stop());

test('GET /api/kiosk/status', async () => {
  await admin.patch('/api/admin/settings', { company_name: 'Acme', announcement: 'Pizza Friday' });
  const r = await kiosk.get('/api/kiosk/status');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { company_name: 'Acme', announcement: 'Pizza Friday', server_time: srv.now().toISOString(), confirm_seconds: 4, holiday: null });
});

test('badge punch toggles IN then OUT with hours_today', async () => {
  srv.setTime(local(2026, 11, 30, 8, 0));
  let r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: ' 0001234567\n' });
  assert.equal(r.status, 200);
  assert.equal(r.data.action, 'IN');
  assert.equal(r.data.time, local(2026, 11, 30, 8, 0).toISOString());
  assert.deepEqual(r.data.employee, { id: ann.id, first_name: 'Ann', last_name: 'Lee' });
  assert.equal(r.data.message, 'Hi Ann!');
  assert.equal(r.data.announcement, 'Pizza Friday');
  assert.equal(r.data.hours_today, 0);
  const entryId = r.data.entry_id;

  srv.setTime(local(2026, 11, 30, 12, 30));
  r = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '4321' });
  assert.equal(r.status, 200);
  assert.equal(r.data.action, 'OUT');
  assert.equal(r.data.entry_id, entryId);
  assert.equal(r.data.hours_today, 4.5);

  const e = (await admin.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${ann.id}`)).data.entries;
  assert.equal(e.length, 1);
  assert.equal(e[0].in_source, 'badge');
  assert.equal(e[0].out_source, 'pin');
  assert.equal(e[0].hours, 4.5);
});

test('debounce: second punch within 60 s → 409 TOO_SOON', async () => {
  srv.setTime(local(2026, 11, 30, 13, 0));
  assert.equal((await kiosk.post('/api/kiosk/punch', { method: 'badge', value: '0001234567' })).data.action, 'IN');
  srv.advance(30_000);
  const r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: '0001234567' });
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'TOO_SOON');
  assert.equal(r.data.retry_after, 30);
  srv.advance(30_000);
  const ok = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: '0001234567' });
  assert.equal(ok.data.action, 'OUT');
  assert.equal(ok.data.hours_today, 4.52); // 4.5 h + 60 s
});

test('error cases', async () => {
  srv.advance(120_000);
  let r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'nope' });
  assert.deepEqual([r.status, r.data.error], [404, 'UNKNOWN_BADGE']);
  assert.ok(r.data.message);
  r = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '5555' });
  assert.deepEqual([r.status, r.data.error], [403, 'INACTIVE']);
  r = await kiosk.post('/api/kiosk/punch', { method: 'fingerprint', value: 'x' });
  assert.deepEqual([r.status, r.data.error], [400, 'BAD_REQUEST']);
  r = await kiosk.post('/api/kiosk/punch', { method: 'pin' });
  assert.deepEqual([r.status, r.data.error], [400, 'BAD_REQUEST']);
});

test('PIN lockout: 5 wrong PINs in 60 s → 429 LOCKED_OUT for 30 s', async () => {
  srv.advance(120_000);
  for (let i = 0; i < 4; i++) {
    const r = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '0000' });
    assert.deepEqual([r.status, r.data.error], [401, 'WRONG_PIN']);
    srv.advance(5_000);
  }
  let r = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '12' });
  assert.deepEqual([r.status, r.data.error, r.data.retry_after], [429, 'LOCKED_OUT', 30]);
  srv.advance(10_000);
  r = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '4321' }); // correct PIN still blocked
  assert.deepEqual([r.status, r.data.error, r.data.retry_after], [429, 'LOCKED_OUT', 20]);
  r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: '0001234567' }); // badges unaffected
  assert.equal(r.status, 200);
  srv.advance(20_000);
  srv.advance(60_000);
  r = await kiosk.post('/api/kiosk/punch', { method: 'pin', value: '4321' });
  assert.equal(r.status, 200);
});

test('IP restriction: non-allowed IP → 403 FORBIDDEN_IP', async () => {
  let r = await kiosk.get('/api/kiosk/status', { 'x-test-ip': '192.168.1.50' });
  assert.deepEqual([r.status, r.data.error], [403, 'FORBIDDEN_IP']);
  r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: '0001234567' }, { 'x-test-ip': '192.168.1.50' });
  assert.equal(r.status, 403);
  await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['127.0.0.1', '::1', '192.168.1.0/24'] });
  r = await kiosk.get('/api/kiosk/status', { 'x-test-ip': '192.168.1.50' });
  assert.equal(r.status, 200);
  r = await kiosk.get('/api/kiosk/status', { 'x-test-ip': '::ffff:192.168.1.51' });
  assert.equal(r.status, 200);
});

test('overnight punch: hours_today counts only today', async () => {
  const c = (await admin.post('/api/admin/employees', { first_name: 'Cy', last_name: 'Night', badge_id: 'N1' })).data.employee;
  srv.setTime(local(2026, 12, 1, 22, 0));
  await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'N1' });
  srv.setTime(local(2026, 12, 2, 6, 0));
  const r = await kiosk.post('/api/kiosk/punch', { method: 'badge', value: 'N1' });
  assert.equal(r.data.action, 'OUT');
  assert.equal(r.data.hours_today, 6);
  assert.equal(r.data.employee.id, c.id);
});
