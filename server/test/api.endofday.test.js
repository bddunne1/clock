// End-of-day rule since 2026-12-18 (user) through the API: clock-outs after closing are paid as punched
// in the kiosk hours_today, the timesheet and the xlsx; a real auto clock-out (23:59) is paid to 23:59 and
// stays flagged.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runAutoClockout } from '../src/jobs/autoClockout.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

let srv, c, auto, late, evening;
const punch = (badge) => srv.client().post('/api/kiosk/punch', { method: 'badge', value: badge });
const login = async () => {
  c = srv.client();
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
};

before(async () => {
  srv = await startServer({ at: local(2026, 12, 6, 9, 0) });
  c = await setupAdmin(srv);
  const emp = async (first, badge) => (await c.post('/api/admin/employees', { first_name: first, last_name: 'Test', badge_id: badge })).data.employee;
  auto = await emp('Auto', 'AUTO');
  late = await emp('Late', 'LATE');
  evening = await emp('Eve', 'EVE');
});
after(() => srv.stop());

test('kiosk hours_today: 8:00–17:20 paid as punched (− 30 lunch); 17:10–17:30 counts 20 min', async () => {
  srv.setTime(local(2026, 12, 7, 8, 0)); // Mon
  assert.equal((await punch('AUTO')).data.action, 'IN');
  assert.equal((await punch('LATE')).data.action, 'IN');
  srv.setTime(local(2026, 12, 7, 17, 10));
  assert.equal((await punch('EVE')).data.action, 'IN');
  srv.setTime(local(2026, 12, 7, 17, 20));
  let r = await punch('LATE');
  assert.deepEqual([r.data.action, r.data.hours_today], ['OUT', 8.83]); // 9h20m − 30 (was 8.5 capped at 17:00)
  srv.setTime(local(2026, 12, 7, 17, 30));
  r = await punch('EVE');
  assert.deepEqual([r.data.action, r.data.hours_today], ['OUT', 0.33]); // was 0
});

test('auto clock-out at 23:59: paid to 23:59, still flagged; timesheet + xlsx', async () => {
  srv.setTime(local(2026, 12, 7, 23, 59, 0));
  assert.equal(runAutoClockout(srv.ctx), 1);
  srv.setTime(local(2026, 12, 8, 9, 0));
  await login();
  const t = (await c.get('/api/admin/reports/timesheet?start=2026-12-06&end=2026-12-12')).data;
  const a = t.employees.find((e) => e.employee_id === auto.id);
  const mon = a.weeks[0].days[1];
  assert.deepEqual([mon.date, mon.hours, mon.punched_hours, mon.lunch_deducted_minutes, mon.clock_out_rounded],
    ['2026-12-07', 15.48, 15.98, 30, null]); // 8:00–23:59 = 15h59 − 30
  assert.equal(a.flagged_entries, 1);
  const e = a.entries[0];
  assert.deepEqual([e.auto_closed, e.flagged, e.clock_out, e.paid_clock_out],
    [true, true, iso(2026, 12, 7, 23, 59), iso(2026, 12, 7, 23, 59)]);
  const l = t.employees.find((x) => x.employee_id === late.id);
  assert.deepEqual([l.total, l.entries[0].paid_clock_out, l.weeks[0].days[1].clock_out_rounded], [8.83, iso(2026, 12, 7, 17, 20), null]);
  assert.equal(t.employees.find((x) => x.employee_id === evening.id).total, 0.33);
  // xlsx: names sorted Auto, Eve, Late (all last name Test); Mon column = index 2
  const x = readXlsx((await c.get('/api/admin/export/timesheet.xlsx?start=2026-12-06&end=2026-12-12')).data);
  const rows = [5, 6, 7].map((n) => rowValues(x.cells, n));
  assert.deepEqual(rows.map((r) => [r[0], r[2]]), [['Test, Auto', 15.48], ['Test, Eve', 0.33], ['Test, Late', 8.83]]);
});
