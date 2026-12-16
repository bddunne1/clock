// QA (independent): admin entry edits (overlap edges, open entries, future), audit completeness,
// soft-deleted entries excluded everywhere, Excel export: text cells never formulas, XML escaping, pay rules.
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

let srv, admin, emp;
before(async () => {
  srv = await startServer({ at: local(2026, 12, 4, 18, 0) });
  admin = await setupAdmin(srv);
  await admin.patch('/api/admin/settings', { ot_enabled: true }); // OT is off by default; these export checks expect it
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

  test('entries list, flagged queue, dashboard, employee clocked_in, timesheet, xlsx', async () => {
    const ents = (await admin.get(`/api/admin/entries?from=2026-11-01&to=2026-12-31&employee_id=${other.id}`)).data.entries;
    assert.equal(ents.length, 0);
    const flagged = (await admin.get('/api/admin/entries?flagged=1')).data.entries;
    assert.ok(!flagged.some((e) => e.id === delClosed));
    const d = (await admin.get('/api/admin/dashboard')).data;
    assert.ok(!d.clocked_in.some((c) => c.employee_id === other.id));
    assert.equal((await admin.get(`/api/admin/employees/${other.id}`)).data.employee.clocked_in, false);
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${other.id}`)).data.employees[0];
    assert.deepEqual([t.total, t.entries.length, t.open_entries, t.flagged_entries], [0, 0, 0, 0]);
    const x = readXlsx((await admin.get('/api/admin/export/timesheet.xlsx?start=2026-11-29&end=2026-12-12')).data);
    const rowNo = [...x.cells].find(([, c]) => c.v === 'Del, Gus')[0].slice(1);
    // name, 14 empty day cells, Regular/Overtime/Holiday/PTO/Vacation/Total all 0
    assert.deepEqual(rowValues(x.cells, rowNo), ['Del, Gus', ...Array(14).fill(null), 0, 0, 0, 0, 0, 0]);
    // kiosk sees no open entry: next punch is IN
    const k = await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'GD' });
    assert.equal(k.data.action, 'IN');
  });
});

describe('Excel export (timesheet.xlsx)', () => {
  let weird;
  before(async () => {
    weird = (await admin.post('/api/admin/employees', { first_name: 'Ann "AJ", Jr', last_name: '=HYPERLINK("http://x","y")', employee_code: '+1-2' })).data.employee;
    await admin.post('/api/admin/entries', { employee_id: weird.id, clock_in: iso(2026, 11, 30, 8, 7), clock_out: iso(2026, 11, 30, 16, 53), reason: 'x' });
    await admin.post('/api/admin/employees', { first_name: '@SUM(1)', last_name: '-cmd|calc', employee_code: '=1' });
  });
  const get = async (q = 'start=2026-11-29&end=2026-12-12') => readXlsx((await admin.get(`/api/admin/export/timesheet.xlsx?${q}`)).data);
  const rowOf = (x, name) => {
    const hit = [...x.cells].find(([, c]) => c.v === name);
    assert.ok(hit, name);
    return rowValues(x.cells, hit[0].replace(/^[A-Z]+/, ''));
  };

  test('names are inline text cells (never formulas), XML-escaped and round-tripped exactly', async () => {
    const x = await get();
    assert.ok(x.sheet.includes('=HYPERLINK(&quot;http://x&quot;,&quot;y&quot;), Ann &quot;AJ&quot;, Jr'));
    const w = rowOf(x, '=HYPERLINK("http://x","y"), Ann "AJ", Jr');
    // Mon 11/30 (column C): 8:07 → 16:53; 16:53 → 16:50 (grace) = 8h43m, − 30 min lunch = 8h13m
    assert.equal(w[2], 8.22);
    assert.deepEqual(w.slice(15), [8.22, 0, 0, 0, 0, 8.22]);
    assert.deepEqual(rowOf(x, '-cmd|calc, @SUM(1)').slice(15), [0, 0, 0, 0, 0, 0]);
    // The only formulas are the SUMs of the Total row.
    const formulas = [...x.cells.values()].filter((c) => c.f);
    assert.ok(formulas.length > 0 && formulas.every((c) => /^SUM\([A-Z]+\d+:[A-Z]+\d+\)$/.test(c.f)));
    assert.ok(!/<f>[^S]/.test(x.sheet));
  });

  test('a shift crossing midnight is not rounded and splits across the two days', async () => {
    await admin.post('/api/admin/entries', { employee_id: weird.id, clock_in: iso(2026, 11, 28, 23, 53), clock_out: iso(2026, 11, 29, 2, 0), reason: 'x' });
    const t = (await admin.get(`/api/admin/reports/timesheet?start=2026-11-28&end=2026-11-29&employee_id=${weird.id}`)).data.employees[0];
    const [sat, sun] = t.weeks.flatMap((w) => w.days);
    assert.deepEqual([sat.hours, sat.clock_out_rounded, sun.hours], [0.12, null, 2]);
    assert.equal(t.entries.find((e) => e.clock_in === iso(2026, 11, 28, 23, 53)).paid_clock_out, iso(2026, 11, 29, 2, 0));
    const x = await get('start=2026-11-29&end=2026-11-29');
    assert.deepEqual(rowOf(x, '=HYPERLINK("http://x","y"), Ann "AJ", Jr'), ['=HYPERLINK("http://x","y"), Ann "AJ", Jr', 2, 2, 0, 0, 0, 0, 2]);
  });

  test('bad range → 400 JSON, not a spreadsheet', async () => {
    const r = await admin.get('/api/admin/export/timesheet.xlsx?start=2026-12-12&end=2026-11-29');
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'BAD_REQUEST');
  });
});
