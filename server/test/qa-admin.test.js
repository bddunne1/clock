// QA (independent): admin entry edits (overlap edges, open entries, future), audit completeness,
// soft-deleted entries excluded everywhere, CSV escaping / formula injection / local time format.
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

let srv, admin, emp;
before(async () => {
  srv = await startServer({ at: local(2026, 12, 4, 18, 0) });
  admin = await setupAdmin(srv);
  await admin.patch('/api/admin/settings', { ot_enabled: true }); // OT is off by default; these CSV checks expect it
  emp = (await admin.post('/api/admin/employees', { first_name: 'Eve', last_name: 'Ma', employee_code: 'E7', badge_id: 'EV' })).data.employee;
});
after(() => srv.stop());

const add = (a, b, extra = {}) => admin.post('/api/admin/entries', { employee_id: emp.id, clock_in: a, clock_out: b, reason: 'qa', ...extra });

describe('overlap detection', () => {
  test('touching intervals are allowed on both sides; 1-minute overlap is rejected', async () => {
    assert.equal((await add(iso(2026, 11, 30, 9, 0), iso(2026, 11, 30, 12, 0))).status, 201);
    assert.equal((await add(iso(2026, 11, 30, 12, 0), iso(2026, 11, 30, 13, 0))).status, 201); // touches end
    assert.equal((await add(iso(2026, 11, 30, 8, 0), iso(2026, 11, 30, 9, 0))).status, 201); // touches start
    const r = await add(iso(2026, 11, 30, 12, 59), iso(2026, 11, 30, 14, 0));
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'OVERLAP');
    const inside = await add(iso(2026, 11, 30, 10, 0), iso(2026, 11, 30, 11, 0));
    assert.equal(inside.data.error, 'OVERLAP');
    const covering = await add(iso(2026, 11, 30, 7, 0), iso(2026, 11, 30, 15, 0));
    assert.equal(covering.data.error, 'OVERLAP');
  });

  test('open entries: a closed entry after an open clock-in overlaps; one ending at the open clock-in does not', async () => {
    const open = await add(iso(2026, 12, 1, 9, 0), null);
    assert.equal(open.status, 201);
    assert.equal(open.data.entry.clock_out, null);
    assert.equal((await add(iso(2026, 12, 1, 10, 0), iso(2026, 12, 1, 11, 0))).data.error, 'OVERLAP');
    assert.equal((await add(iso(2026, 12, 2, 10, 0), iso(2026, 12, 2, 11, 0))).data.error, 'OVERLAP');
    assert.equal((await add(iso(2026, 12, 1, 7, 0), iso(2026, 12, 1, 9, 0))).status, 201);
    assert.equal((await add(iso(2026, 12, 1, 6, 0), null)).data.error, 'ALREADY_OPEN');
    // close it
    const p = await admin.patch(`/api/admin/entries/${open.data.entry.id}`, { clock_out: iso(2026, 12, 1, 17, 0), reason: 'forgot' });
    assert.equal(p.status, 200);
    assert.equal(p.data.entry.out_source, 'admin');
  });

  test('validation: out == in, out < in, future times, missing reason', async () => {
    assert.equal((await add(iso(2026, 12, 3, 9, 0), iso(2026, 12, 3, 9, 0))).data.error, 'INVALID_RANGE');
    assert.equal((await add(iso(2026, 12, 3, 9, 0), iso(2026, 12, 3, 8, 0))).data.error, 'INVALID_RANGE');
    assert.equal((await add(iso(2026, 12, 4, 17, 0), iso(2026, 12, 4, 19, 0))).data.error, 'INVALID_RANGE');
    assert.equal((await add(iso(2026, 12, 3, 9, 0), iso(2026, 12, 3, 10, 0), { reason: '   ' })).data.error, 'REASON_REQUIRED');
  });

  test('BUG-4: far-future times with expanded years (+010000) must be rejected as future', async () => {
    // ISO strings are compared lexically; "+010000-…" sorts before "2026-…", so the future check is skipped.
    const r = await add('+010000-01-01T09:00:00.000Z', '+010000-01-01T17:00:00.000Z');
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'INVALID_RANGE');
  });

  test('editing into a soft-deleted entry slot is allowed (deleted entries do not block)', async () => {
    const a = await add(iso(2026, 11, 25, 9, 0), iso(2026, 11, 25, 17, 0));
    assert.equal((await admin.del(`/api/admin/entries/${a.data.entry.id}`, { reason: 'dup' })).status, 204);
    assert.equal((await add(iso(2026, 11, 25, 9, 0), iso(2026, 11, 25, 17, 0))).status, 201);
  });
});

describe('audit completeness', () => {
  test('create/update/resolve/delete each write one audit row with admin, reason, before/after', async () => {
    const c = await add(iso(2026, 11, 20, 9, 0), iso(2026, 11, 20, 17, 0), { reason: 'paper sheet' });
    const id = c.data.entry.id;
    await admin.patch(`/api/admin/entries/${id}`, { clock_out: iso(2026, 11, 20, 16, 0), reason: 'left early', keep_flag: true });
    await admin.post(`/api/admin/entries/${id}/resolve`, { reason: 'ok' });
    await admin.del(`/api/admin/entries/${id}`, { reason: 'wrong person' });
    const items = (await admin.get(`/api/admin/audit?entity=entry&entity_id=${id}`)).data.items.reverse();
    assert.deepEqual(items.map((i) => i.action), ['entry.create', 'entry.update', 'entry.resolve', 'entry.delete']);
    assert.deepEqual(items.map((i) => i.reason), ['paper sheet', 'left early', 'ok', 'wrong person']);
    assert.ok(items.every((i) => i.admin_username === 'boss'));
    assert.equal(items[1].before.clock_out, iso(2026, 11, 20, 17, 0));
    assert.equal(items[1].after.clock_out, iso(2026, 11, 20, 16, 0));
    assert.equal(items[3].before.id, id);
    // deleted → 404 for further edits
    assert.equal((await admin.patch(`/api/admin/entries/${id}`, { clock_out: iso(2026, 11, 20, 15, 0), reason: 'x' })).status, 404);
  });

  test('rejected edits leave no audit row', async () => {
    const before = (await admin.get('/api/admin/audit?entity=entry')).data.total;
    await add(iso(2026, 11, 30, 10, 0), iso(2026, 11, 30, 11, 0)); // OVERLAP
    await add(iso(2026, 11, 30, 10, 0), iso(2026, 11, 30, 11, 0), { reason: '' });
    assert.equal((await admin.get('/api/admin/audit?entity=entry')).data.total, before);
  });

  test('employee PIN change is audited without the PIN or its hash', async () => {
    await admin.patch(`/api/admin/employees/${emp.id}`, { pin: '864209' });
    const it = (await admin.get(`/api/admin/audit?entity=employee&entity_id=${emp.id}`)).data.items[0];
    const blob = JSON.stringify(it);
    assert.ok(!blob.includes('864209'));
    assert.ok(!/pin_hmac|[0-9a-f]{64}/.test(blob));
    assert.equal(it.after.has_pin, true);
  });

  test('settings change audited with before/after', async () => {
    await admin.patch('/api/admin/settings', { announcement: 'Hello' });
    const it = (await admin.get('/api/admin/audit?entity=settings')).data.items[0];
    assert.equal(it.action, 'settings.update');
    assert.equal(it.after.announcement, 'Hello');
  });
});

describe('soft-deleted entries excluded everywhere', () => {
  let other, delClosed, delOpen;
  before(async () => {
    other = (await admin.post('/api/admin/employees', { first_name: 'Gus', last_name: 'Del', employee_code: 'G1', badge_id: 'GD' })).data.employee;
    const a = await admin.post('/api/admin/entries', { employee_id: other.id, clock_in: iso(2026, 12, 2, 8, 0), clock_out: iso(2026, 12, 2, 16, 0), reason: 'x' });
    delClosed = a.data.entry.id;
    // flag it via auto-closed style edit is not possible from the API; use the DB to flag it
    srv.ctx.db.prepare('UPDATE time_entries SET flagged = 1 WHERE id = ?').run(delClosed);
    const o = await admin.post('/api/admin/entries', { employee_id: other.id, clock_in: iso(2026, 12, 4, 8, 0), clock_out: null, reason: 'x' });
    delOpen = o.data.entry.id;
    await admin.del(`/api/admin/entries/${delClosed}`, { reason: 'dup' });
    await admin.del(`/api/admin/entries/${delOpen}`, { reason: 'dup' });
  });

  test('entries list, flagged queue, dashboard, employee clocked_in, timesheet, CSVs', async () => {
    const ents = (await admin.get(`/api/admin/entries?from=2026-11-01&to=2026-12-31&employee_id=${other.id}`)).data.entries;
    assert.equal(ents.length, 0);
    const flagged = (await admin.get('/api/admin/entries?flagged=1')).data.entries;
    assert.ok(!flagged.some((e) => e.id === delClosed));
    const d = (await admin.get('/api/admin/dashboard')).data;
    assert.ok(!d.clocked_in.some((c) => c.employee_id === other.id));
    assert.equal((await admin.get(`/api/admin/employees/${other.id}`)).data.employee.clocked_in, false);
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${other.id}`)).data.employees[0];
    assert.deepEqual([t.total, t.entries.length, t.open_entries, t.flagged_entries], [0, 0, 0, 0]);
    const pay = (await admin.get('/api/admin/export/payroll.csv?start=2026-11-29&end=2026-12-12')).data;
    assert.match(pay, /\r\nG1,Del,Gus,2026-11-29,2026-12-12,0\.00,0\.00,0\.00,0\.00\r\n/);
    const pun = (await admin.get('/api/admin/export/punches.csv?start=2026-11-29&end=2026-12-12')).data;
    assert.ok(!pun.includes('Del,Gus'));
    // kiosk sees no open entry: next punch is IN
    const k = await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'GD' });
    assert.equal(k.data.action, 'IN');
  });
});

describe('CSV exports', () => {
  let weird;
  before(async () => {
    weird = (await admin.post('/api/admin/employees', { first_name: 'Ann "AJ", Jr', last_name: '=HYPERLINK("http://x","y")', employee_code: '+1-2' })).data.employee;
    await admin.post('/api/admin/entries', { employee_id: weird.id, clock_in: iso(2026, 11, 30, 8, 7), clock_out: iso(2026, 11, 30, 16, 53), reason: 'x' });
    await admin.post('/api/admin/employees', { first_name: '@SUM(1)', last_name: '-cmd|calc', employee_code: '=1' });
  });

  // Minimal RFC 4180 parser
  function parse(csv) {
    const rows = [];
    let row = [], f = '', q = false;
    for (let i = 0; i < csv.length; i++) {
      const ch = csv[i];
      if (q) {
        if (ch === '"' && csv[i + 1] === '"') { f += '"'; i++; } else if (ch === '"') q = false; else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\r' && csv[i + 1] === '\n') { row.push(f); rows.push(row); row = []; f = ''; i++; }
      else f += ch;
    }
    return rows;
  }

  test('payroll.csv: header, quoting, formula guard on every text cell, CRLF', async () => {
    const r = await admin.get('/api/admin/export/payroll.csv?start=2026-11-29&end=2026-12-12');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.match(r.headers.get('content-disposition'), /attachment; filename="payroll-2026-11-29-to-2026-12-12\.csv"/);
    const rows = parse(r.data);
    assert.deepEqual(rows[0], ['Employee Code', 'Last Name', 'First Name', 'Period Start', 'Period End', 'Regular Hours', 'Overtime Hours', 'Holiday Hours', 'Total Hours']);
    assert.ok(rows.every((x) => x.length === 9));
    const w = rows.find((x) => x[2].includes('AJ'));
    assert.deepEqual(w.slice(0, 3), ["'+1-2", '\'=HYPERLINK("http://x","y")', 'Ann "AJ", Jr']);
    assert.equal(w[8], '8.77'); // 8:07 → 16:53 = 8 h 46 m
    const inj = rows.find((x) => x[0] === "'=1");
    assert.deepEqual(inj.slice(0, 3), ["'=1", "'-cmd|calc", "'@SUM(1)"]);
    for (const x of rows.slice(1)) for (const c of x.slice(0, 3)) assert.ok(!/^[=+\-@]/.test(c), c);
  });

  test('punches.csv: local times YYYY-MM-DD HH:mm, rounding shown, sources and flags', async () => {
    await admin.patch('/api/admin/settings', { rounding_minutes: 15 });
    const r = await admin.get(`/api/admin/export/punches.csv?start=2026-11-30&end=2026-11-30&employee_id=${weird.id}`);
    const rows = parse(r.data);
    assert.deepEqual(rows[0], ['Employee Code', 'Last Name', 'First Name', 'Date', 'Clock In', 'Clock Out', 'Hours', 'In Source', 'Out Source', 'Auto Closed', 'Flagged']);
    assert.deepEqual(rows[1].slice(3), ['2026-11-30', '2026-11-30 08:00', '2026-11-30 17:00', '9.00', 'admin', 'admin', 'No', 'No']);
    await admin.patch('/api/admin/settings', { rounding_minutes: 0 });
  });

  test('BUG-6: punches.csv Date column should match the (rounded) Clock In date', async () => {
    // Raw 23:53 rounds to 00:00 next day; Date column still says the previous day, while the timesheet
    // counts the hours on the next day.
    await admin.post('/api/admin/entries', { employee_id: weird.id, clock_in: iso(2026, 11, 28, 23, 53), clock_out: iso(2026, 11, 29, 2, 0), reason: 'x' });
    await admin.patch('/api/admin/settings', { rounding_minutes: 15 });
    try {
      const rows = parse((await admin.get(`/api/admin/export/punches.csv?start=2026-11-28&end=2026-11-29&employee_id=${weird.id}`)).data);
      const row = rows.find((x) => x[5] === '2026-11-29 02:00');
      assert.equal(row[4], '2026-11-29 00:00');
      assert.equal(row[3], row[4].slice(0, 10));
    } finally {
      await admin.patch('/api/admin/settings', { rounding_minutes: 0 });
    }
  });

  test('CSV with bad range → 400 JSON, not a CSV', async () => {
    const r = await admin.get('/api/admin/export/payroll.csv?start=2026-12-12&end=2026-11-29');
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'BAD_REQUEST');
  });
});
