// QA (independent): smaller edge cases — PIN reuse after deactivation, timesheet flag counts vs listed
// entries, auto clock-out time changed to an already-passed time.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runAutoClockout } from '../src/jobs/autoClockout.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

let srv, admin;
before(async () => {
  srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
  admin = await setupAdmin(srv);
});
after(() => srv.stop());

test('deactivated employee frees PIN + badge for reuse; INACTIVE never leaks a PIN match', async () => {
  const a = (await admin.post('/api/admin/employees', { first_name: 'Old', last_name: 'Timer', pin: '5050', badge_id: 'OT' })).data.employee;
  const r = await admin.patch(`/api/admin/employees/${a.id}`, { active: false, pin: '7070' });
  assert.equal(r.data.employee.has_pin, false);
  assert.equal(r.data.employee.badge_id, null);
  assert.equal((await admin.post('/api/admin/employees', { first_name: 'New', last_name: 'Hire', pin: '5050', badge_id: 'OT' })).status, 201);
});

test('BUG-3: an inactive employee can be given a PIN later, which then blocks active employees from that PIN', { todo: 'BUG-3' }, async () => {
  // SPEC: "PIN must be unique across active employees"; API semantics: inactive employees hold no PIN/badge.
  const a = (await admin.post('/api/admin/employees', { first_name: 'Gone', last_name: 'Away', active: false })).data.employee;
  await admin.patch(`/api/admin/employees/${a.id}`, { pin: '6161', badge_id: 'GA' });
  const r = await admin.post('/api/admin/employees', { first_name: 'Act', last_name: 'Ive', pin: '6161', badge_id: 'GA' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
});

test('BUG-7: timesheet flagged_entries must agree with the entries it lists (and the review link)', { todo: 'BUG-7' }, async () => {
  // An overnight entry that starts the day before the period is counted as flagged in the period but
  // is not in `entries`, and the "Review flagged entries" link (entries by clock_in date) shows nothing.
  const e = (await admin.post('/api/admin/employees', { first_name: 'Nite', last_name: 'Owl' })).data.employee;
  await admin.patch('/api/admin/settings', { auto_clockout_time: '02:00' });
  srv.setTime(local(2026, 11, 28, 22, 0));
  await admin.post('/api/admin/entries', { employee_id: e.id, clock_in: iso(2026, 11, 28, 22, 0), clock_out: null, reason: 'x' });
  srv.setTime(local(2026, 11, 29, 2, 0));
  assert.equal(runAutoClockout(srv.ctx), 1); // closes at Nov 29 02:00, flagged
  srv.setTime(local(2026, 11, 30, 9, 0));
  const c = srv.client();
  await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
  await c.patch('/api/admin/settings', { auto_clockout_time: '23:59' });
  const t = (await c.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${e.id}`)).data.employees[0];
  assert.ok(t.total > 0);
  const listed = (await c.get(`/api/admin/entries?flagged=1&from=2026-11-29&to=2026-12-12&employee_id=${e.id}`)).data.entries.length;
  assert.equal(t.flagged_entries, listed);
  assert.equal(t.flagged_entries, t.entries.filter((x) => x.flagged).length);
});

test('BUG-8: moving auto_clockout_time to an already-passed time must not retro-close people working now', { todo: 'BUG-8' }, async () => {
  const c = srv.client();
  srv.setTime(local(2026, 12, 1, 9, 0));
  await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
  const e = (await c.post('/api/admin/employees', { first_name: 'Day', last_name: 'Worker', badge_id: 'DW' })).data.employee;
  await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'DW' });
  srv.setTime(local(2026, 12, 1, 15, 0));
  await c.patch('/api/admin/settings', { auto_clockout_time: '14:00' });
  runAutoClockout(srv.ctx);
  const emp = (await c.get(`/api/admin/employees/${e.id}`)).data.employee;
  await c.patch('/api/admin/settings', { auto_clockout_time: '23:59' });
  assert.equal(emp.clocked_in, true, 'employee clocked in at 9:00 was auto-closed at 14:00 retroactively at 15:00');
});
