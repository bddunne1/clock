// P3 bug fixes (backend-side guards beyond the qa-* regression tests).
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runAutoClockout } from '../src/jobs/autoClockout.js';
import { FailureLimiter } from '../src/lib/rateLimit.js';
import { isBlockedStaticPath } from '../src/lib/staticGuard.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

let srv, c;
before(async () => {
  srv = await startServer({ at: local(2026, 12, 7, 8, 0) });
  c = await setupAdmin(srv);
});
after(() => srv.stop());

const login = async () => {
  c = srv.client();
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
};

test('BUG-3: inactive employee gets PIN/badge only when re-activated in the same request', async () => {
  const e = (await c.post('/api/admin/employees', { first_name: 'Re', last_name: 'Turn', pin: '3131', badge_id: 'RT' })).data.employee;
  await c.patch(`/api/admin/employees/${e.id}`, { active: false });
  let r = await c.patch(`/api/admin/employees/${e.id}`, { pin: '3131' });
  assert.deepEqual([r.status, r.data.error], [409, 'EMPLOYEE_INACTIVE']);
  r = await c.patch(`/api/admin/employees/${e.id}`, { pin: null, badge_id: null, message: 'ok' }); // clearing is fine
  assert.equal(r.status, 200);
  r = await c.patch(`/api/admin/employees/${e.id}`, { active: true, pin: '3131', badge_id: 'RT' });
  assert.deepEqual([r.status, r.data.employee.has_pin, r.data.employee.badge_id], [200, true, 'RT']);
});

test('BUG-4: times outside 2000-2100 → INVALID_RANGE; garbage → BAD_REQUEST with field', async () => {
  const e = (await c.post('/api/admin/employees', { first_name: 'Ti', last_name: 'Me' })).data.employee;
  const add = (clock_in, clock_out) => c.post('/api/admin/entries', { employee_id: e.id, clock_in, clock_out, reason: 'x' });
  let r = await add('1999-12-31T09:00:00.000Z', '1999-12-31T10:00:00.000Z');
  assert.deepEqual([r.status, r.data.error], [400, 'INVALID_RANGE']);
  r = await add(iso(2026, 12, 1, 9, 0), '-000001-01-01T00:00:00.000Z');
  assert.deepEqual([r.status, r.data.error], [400, 'INVALID_RANGE']);
  r = await add('not a time', null);
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'BAD_REQUEST', 'clock_in']);
});

test('BUG-1: a successful login gives its slot back and (R2 rule) clears earlier failures', async () => {
  const h = { 'x-test-ip': '10.3.3.3' };
  const cl = srv.client();
  for (let i = 0; i < 4; i++) assert.equal((await cl.post('/api/admin/login', { username: 'boss', password: 'x' }, h)).status, 401);
  for (let i = 0; i < 3; i++) assert.equal((await cl.post('/api/admin/login', { username: 'boss', password: 'password123' }, h)).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await cl.post('/api/admin/login', { username: 'boss', password: 'x' }, h)).status, 401); // fresh count
  assert.equal((await cl.post('/api/admin/login', { username: 'boss', password: 'password123' }, h)).status, 429);
});

test('FailureLimiter.reserve/release', () => {
  let t = 1_000_000;
  const l = new FailureLimiter({ max: 2, windowMs: 60_000, now: () => new Date(t) });
  const a = l.reserve('k');
  const b = l.reserve('k');
  assert.ok(a && b);
  assert.equal(l.reserve('k'), 0);
  l.release('k', a);
  assert.ok(l.reserve('k'));
  t += 60_000;
  assert.ok(l.reserve('k'));
});

test('BUG-5: ":" and "~" anywhere (raw or %-encoded) are blocked', () => {
  for (const p of ['/index.html:x', '/admin/index.html%3A%24DATA', '/KIOSK~1/x.js', '/a%7e1.js', '/js%5c..%3a']) {
    assert.equal(isBlockedStaticPath(p), true, p);
  }
  assert.equal(isBlockedStaticPath('/admin/app.js'), false);
});

test('BUG-8: time change is not retroactive, but downtime catch-up still uses the new time', async () => {
  await login();
  const e = (await c.post('/api/admin/employees', { first_name: 'Cat', last_name: 'Chup', badge_id: 'CC' })).data.employee;
  srv.setTime(local(2026, 12, 7, 9, 0));
  await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'CC' });
  srv.setTime(local(2026, 12, 7, 10, 0));
  await c.patch('/api/admin/settings', { auto_clockout_time: '18:00' }); // later today: applies today
  srv.setTime(local(2026, 12, 7, 17, 59));
  assert.equal(runAutoClockout(srv.ctx), 0);
  // Server was down 17:59 → next morning: startup catch-up closes at the new cutoff.
  srv.setTime(local(2026, 12, 8, 7, 0));
  assert.equal(runAutoClockout(srv.ctx), 1);
  await login();
  let [entry] = (await c.get(`/api/admin/entries?from=2026-12-07&to=2026-12-07&employee_id=${e.id}`)).data.entries;
  assert.equal(entry.clock_out, iso(2026, 12, 7, 18, 0));

  // Clock in 8:00, at 12:00 move the time to 11:00 (already passed): not retroactive, and (R2 rule) the
  // old 18:00 still applies because it comes before tomorrow's 11:00.
  srv.setTime(local(2026, 12, 8, 8, 0));
  await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'CC' });
  srv.setTime(local(2026, 12, 8, 12, 0));
  await c.patch('/api/admin/settings', { auto_clockout_time: '11:00' });
  assert.equal(runAutoClockout(srv.ctx), 0);
  srv.setTime(local(2026, 12, 8, 17, 59));
  assert.equal(runAutoClockout(srv.ctx), 0);
  srv.setTime(local(2026, 12, 8, 18, 0));
  assert.equal(runAutoClockout(srv.ctx), 1);
  await login();
  [entry] = (await c.get(`/api/admin/entries?from=2026-12-08&to=2026-12-08&employee_id=${e.id}`)).data.entries;
  assert.equal(entry.clock_out, iso(2026, 12, 8, 18, 0));
  // Internal marker is not exposed as a setting.
  const s = (await c.get('/api/admin/settings')).data.settings;
  assert.equal(Object.keys(s).some((k) => k.startsWith('_')), false);
  await c.patch('/api/admin/settings', { auto_clockout_time: '23:59' });
});
