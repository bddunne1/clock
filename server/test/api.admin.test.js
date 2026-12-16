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

test('employees: create, validate, duplicates', async () => {
  let r = await c.post('/api/admin/employees', { first_name: 'Zoe', last_name: 'Adams', employee_code: 'E100', badge_id: 'B1', pin: '1234' });
  assert.equal(r.status, 201);
  const zoe = r.data.employee;
  assert.deepEqual(
    { ...zoe, id: undefined, created_at: undefined, updated_at: undefined },
    { id: undefined, employee_code: 'E100', first_name: 'Zoe', last_name: 'Adams', badge_id: 'B1', has_pin: true, active: true, message: null, deactivated_at: null, clocked_in: false, pto_balance: 0, hire_date: null, vacation_days_per_year: 0, vacation_balance: null, created_at: undefined, updated_at: undefined },
  );
  assert.equal('pin_hmac' in zoe, false);

  const dup = [
    [{ badge_id: 'B1' }, 'DUPLICATE_BADGE'],
    [{ pin: '1234' }, 'DUPLICATE_PIN'],
    [{ employee_code: 'E100' }, 'DUPLICATE_CODE'],
  ];
  for (const [extra, code] of dup) {
    r = await c.post('/api/admin/employees', { first_name: 'X', last_name: 'Y', ...extra });
    assert.deepEqual([r.status, r.data.error], [409, code]);
  }
  for (const pin of ['123', '1234567', 'abcd']) {
    r = await c.post('/api/admin/employees', { first_name: 'X', last_name: 'Y', pin });
    assert.deepEqual([r.status, r.data.error], [400, 'INVALID_PIN']);
  }
  r = await c.post('/api/admin/employees', { first_name: '', last_name: 'Y' });
  assert.equal(r.status, 400);
});

test('employees: list sort/filter, patch, remove pin/badge, deactivate', async () => {
  await c.post('/api/admin/employees', { first_name: 'Amy', last_name: 'Baker', employee_code: 'E101' });
  await c.post('/api/admin/employees', { first_name: 'Al', last_name: 'baker' });
  let list = (await c.get('/api/admin/employees')).data.employees;
  assert.deepEqual(list.map((e) => e.first_name), ['Zoe', 'Al', 'Amy']);
  list = (await c.get('/api/admin/employees?q=bak')).data.employees;
  assert.equal(list.length, 2);
  list = (await c.get('/api/admin/employees?q=E100')).data.employees;
  assert.equal(list[0].first_name, 'Zoe');

  const zoe = list[0];
  let r = await c.patch(`/api/admin/employees/${zoe.id}`, { pin: null, badge_id: null, message: 'Welcome back', active: false });
  assert.equal(r.status, 200);
  assert.equal(r.data.employee.has_pin, false);
  assert.equal(r.data.employee.badge_id, null);
  assert.equal(r.data.employee.active, false);
  assert.equal(r.data.employee.message, 'Welcome back');
  assert.equal((await c.get('/api/admin/employees?active=1')).data.employees.length, 2);
  assert.equal((await c.get('/api/admin/employees?active=0')).data.employees.length, 1);
  assert.equal((await c.get('/api/admin/employees?active=all')).data.employees.length, 3);
  // freed PIN/badge can be reused
  r = await c.post('/api/admin/employees', { first_name: 'New', last_name: 'Hire', badge_id: 'B1', pin: '1234' });
  assert.equal(r.status, 201);
  r = await c.patch(`/api/admin/employees/${zoe.id}`, { badge_id: 'B1' });
  assert.equal(r.data.error, 'EMPLOYEE_INACTIVE'); // inactive: no PIN/badge unless re-activated in the same request
  r = await c.patch(`/api/admin/employees/${zoe.id}`, { badge_id: 'B1', active: true });
  assert.equal(r.data.error, 'DUPLICATE_BADGE');
  assert.equal((await c.get('/api/admin/employees/9999')).status, 404);

  const audit = (await c.get(`/api/admin/audit?entity=employee&entity_id=${zoe.id}`)).data;
  assert.deepEqual(audit.items.map((i) => i.action), ['employee.deactivate', 'employee.create']);
  assert.equal(audit.items[0].before.has_pin, true);
  assert.equal(audit.items[0].after.has_pin, false);
  assert.equal(JSON.stringify(audit).includes('pin_hmac'), false);
  assert.equal((await c.del(`/api/admin/employees/${zoe.id}`)).status, 404); // no DELETE
});

let emp;
test('entries: create with reason; validation errors', async () => {
  emp = (await c.post('/api/admin/employees', { first_name: 'Eve', last_name: 'Entry', badge_id: 'EVE' })).data.employee;
  const base = { employee_id: emp.id, clock_in: iso(2026, 11, 30, 8, 0), clock_out: iso(2026, 11, 30, 12, 0) };
  let r = await c.post('/api/admin/entries', base);
  assert.deepEqual([r.status, r.data.error], [400, 'REASON_REQUIRED']);
  r = await c.post('/api/admin/entries', { ...base, clock_out: base.clock_in, reason: 'x' });
  assert.deepEqual([r.status, r.data.error], [400, 'INVALID_RANGE']);
  r = await c.post('/api/admin/entries', { ...base, reason: 'Forgot to punch' });
  assert.equal(r.status, 201);
  assert.equal(r.data.entry.hours, 4);
  assert.equal(r.data.entry.in_source, 'admin');
  assert.equal(r.data.entry.out_source, 'admin');
  assert.equal(r.data.entry.employee_name, 'Eve Entry');

  r = await c.post('/api/admin/entries', { ...base, clock_in: iso(2026, 11, 30, 11, 0), clock_out: iso(2026, 11, 30, 13, 0), reason: 'x' });
  assert.deepEqual([r.status, r.data.error], [409, 'OVERLAP']);
  // touching boundaries is fine
  r = await c.post('/api/admin/entries', { ...base, clock_in: iso(2026, 11, 30, 12, 0), clock_out: iso(2026, 11, 30, 12, 30), reason: 'x' });
  assert.equal(r.status, 201);
  // open entry, then a second open one → ALREADY_OPEN
  r = await c.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 11, 30, 13, 0), clock_out: null, reason: 'x' });
  assert.equal(r.status, 201);
  assert.equal(r.data.entry.hours, null);
  r = await c.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 11, 29, 13, 0), reason: 'x' });
  assert.deepEqual([r.status, r.data.error], [409, 'ALREADY_OPEN']);
  // closed entry after an open one overlaps it
  r = await c.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 11, 30, 14, 0), clock_out: iso(2026, 11, 30, 15, 0), reason: 'x' });
  assert.deepEqual([r.status, r.data.error], [409, 'OVERLAP']);
  r = await c.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 12, 5, 8, 0), clock_out: iso(2026, 12, 5, 9, 0), reason: 'future' });
  assert.deepEqual([r.status, r.data.error], [400, 'INVALID_RANGE']);
  r = await c.post('/api/admin/entries', { employee_id: 999, clock_in: iso(2026, 11, 1, 8), reason: 'x' });
  assert.equal(r.status, 400);
});

test('entries: list filters by local clock_in date (to inclusive)', async () => {
  const late = await c.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 11, 29, 23, 0), clock_out: iso(2026, 11, 30, 1, 0), reason: 'night' });
  assert.equal(late.status, 201);
  let list = (await c.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${emp.id}`)).data.entries;
  assert.equal(list.length, 3);
  assert.ok(list.every((e) => e.clock_in >= iso(2026, 11, 30)));
  list = (await c.get(`/api/admin/entries?from=2026-11-29&to=2026-11-29&employee_id=${emp.id}`)).data.entries;
  assert.equal(list.length, 1);
  assert.equal(list[0].hours, 2);
  assert.equal((await c.get('/api/admin/entries?from=bad')).status, 400);
});

test('entries: patch clears flag (unless keep_flag), delete is soft + audited, resolve', async () => {
  const list = (await c.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${emp.id}`)).data.entries;
  const open = list.find((e) => e.clock_out === null);
  const closed = list.find((e) => e.hours === 4);
  srv.ctx.db.prepare("UPDATE time_entries SET flagged = 1, flag_reason = 'test' WHERE id IN (?, ?)").run(open.id, closed.id);

  let r = await c.patch(`/api/admin/entries/${open.id}`, { clock_out: iso(2026, 11, 30, 17, 0) });
  assert.deepEqual([r.status, r.data.error], [400, 'REASON_REQUIRED']);
  r = await c.patch(`/api/admin/entries/${open.id}`, { clock_out: iso(2026, 11, 30, 17, 0), reason: 'Left at 5', keep_flag: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.entry.flagged, true);
  assert.equal(r.data.entry.hours, 4);
  assert.equal(r.data.entry.out_source, 'admin');
  r = await c.patch(`/api/admin/entries/${open.id}`, { clock_in: iso(2026, 11, 30, 12, 15), reason: 'Overlaps' });
  assert.deepEqual([r.status, r.data.error], [409, 'OVERLAP']);
  r = await c.patch(`/api/admin/entries/${open.id}`, { clock_out: iso(2026, 11, 30, 12, 0), reason: 'bad' });
  assert.deepEqual([r.status, r.data.error], [400, 'INVALID_RANGE']);
  r = await c.patch(`/api/admin/entries/${open.id}`, { clock_out: iso(2026, 11, 30, 16, 30), reason: 'Fix' });
  assert.equal(r.data.entry.flagged, false);

  r = await c.post(`/api/admin/entries/${closed.id}/resolve`, {});
  assert.equal(r.data.entry.flagged, false);

  r = await c.del(`/api/admin/entries/${closed.id}`, {});
  assert.deepEqual([r.status, r.data.error], [400, 'REASON_REQUIRED']);
  r = await c.del(`/api/admin/entries/${closed.id}`, { reason: 'Duplicate' });
  assert.equal(r.status, 204);
  assert.equal((await c.patch(`/api/admin/entries/${closed.id}`, { reason: 'x' })).status, 404);
  assert.ok(srv.ctx.db.prepare('SELECT deleted_at FROM time_entries WHERE id = ?').get(closed.id).deleted_at);
  // deleted entry no longer blocks overlapping inserts
  r = await c.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 11, 30, 8, 0), clock_out: iso(2026, 11, 30, 11, 0), reason: 'Re-add' });
  assert.equal(r.status, 201);

  const audit = (await c.get(`/api/admin/audit?entity=entry&entity_id=${closed.id}`)).data;
  assert.deepEqual(audit.items.map((i) => i.action), ['entry.delete', 'entry.resolve', 'entry.create']);
  assert.equal(audit.items[0].reason, 'Duplicate');
  assert.equal(audit.items[0].admin_username, 'boss');
  const upd = (await c.get(`/api/admin/audit?entity=entry&entity_id=${open.id}&limit=1`)).data.items[0];
  assert.equal(upd.action, 'entry.update');
  assert.equal(upd.before.clock_out, iso(2026, 11, 30, 17, 0));
  assert.equal(upd.after.clock_out, iso(2026, 11, 30, 16, 30));
  assert.equal(upd.reason, 'Fix');
});

test('dashboard shows clocked-in and flagged count', async () => {
  const k = srv.client();
  await k.post('/api/kiosk/punch', { method: 'badge', value: 'EVE' });
  srv.ctx.db.prepare('UPDATE time_entries SET flagged = 1 WHERE id = (SELECT MIN(id) FROM time_entries WHERE deleted_at IS NULL)').run();
  const d = (await c.get('/api/admin/dashboard')).data;
  assert.equal(d.clocked_in.length, 1);
  assert.equal(d.clocked_in[0].name, 'Eve Entry');
  assert.equal(d.clocked_in[0].employee_id, emp.id);
  assert.ok(d.clocked_in[0].entry_id);
  assert.equal(d.flagged_count, 1);
  assert.equal(d.last_backup, null);
  assert.equal(d.server_time, srv.now().toISOString());
  assert.equal((await c.get(`/api/admin/employees/${emp.id}`)).data.employee.clocked_in, true);
});

test('settings: get, patch, invalid, audited', async () => {
  let r = await c.get('/api/admin/settings');
  assert.equal(r.data.settings.week_start_day, 0);
  assert.equal(r.data.settings.pay_period_anchor, '2026-11-29');
  assert.equal('rounding_minutes' in r.data.settings, false); // removed 2026-12-02
  r = await c.patch('/api/admin/settings', { lunch_minutes: 45, ot_weekly_threshold_hours: 40 });
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.lunch_minutes, 45);
  r = await c.patch('/api/admin/settings', { lunch_minutes: 121 });
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'lunch_minutes']);
  r = await c.patch('/api/admin/settings', { rounding_minutes: 15 });
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'rounding_minutes']);
  r = await c.patch('/api/admin/settings', { pay_period_anchor: '2026-12-01' });
  assert.deepEqual([r.status, r.data.field], [400, 'pay_period_anchor']);
  const a = (await c.get('/api/admin/audit?entity=settings')).data;
  assert.equal(a.total, 1); // the unchanged OT threshold isn't logged
  assert.deepEqual(a.items[0].before, { lunch_minutes: 30 });
  assert.deepEqual(a.items[0].after, { lunch_minutes: 45 });
  await c.patch('/api/admin/settings', { lunch_minutes: 30 });
});

test('audit pagination', async () => {
  const all = (await c.get('/api/admin/audit?limit=500')).data;
  const p = (await c.get('/api/admin/audit?limit=2&offset=1')).data;
  assert.equal(p.total, all.total);
  assert.deepEqual(p.items.map((i) => i.id), all.items.slice(1, 3).map((i) => i.id));
  assert.ok(all.items[0].id > all.items[1].id);
});
