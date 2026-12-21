// Pay rules + Excel timesheet (API, added 2026-12-02): settings, kiosk hours_today, rounding_minutes
// removal, timesheet.xlsx structure (zip parts, styles, frozen panes, page setup, totals row).
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';
import { initSettings } from '../src/services/store.js';

let srv, c, ann, zed;
const add = (id, a, b) => c.post('/api/admin/entries', { employee_id: id, clock_in: a, clock_out: b, reason: 'seed' });
const punch = () => srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'ANN' });

before(async () => {
  srv = await startServer({ at: local(2026, 11, 20, 9, 0) });
  c = await setupAdmin(srv);
  await c.patch('/api/admin/settings', { pay_period_anchor: '2026-11-29', company_name: 'Acme & Sons <HQ>' });
  ann = (await c.post('/api/admin/employees', { first_name: 'Ann', last_name: 'Lee', employee_code: 'A1', badge_id: 'ANN' })).data.employee;
  zed = (await c.post('/api/admin/employees', { first_name: 'Zed', last_name: 'Young', employee_code: 'Z1' })).data.employee;
  srv.setTime(local(2026, 12, 2, 7, 0));
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
  // Period Nov 29 – Dec 12 (Sun start). Ann: Mon 8–12 + 12:20–16:55; Tue 8:00–17:12. Zed: Fri Dec 4 8:00–14:26.
  await add(ann.id, iso(2026, 11, 30, 8, 0), iso(2026, 11, 30, 12, 0));
  await add(ann.id, iso(2026, 11, 30, 12, 20), iso(2026, 11, 30, 16, 55));
  await add(ann.id, iso(2026, 12, 1, 8, 0), iso(2026, 12, 1, 17, 12));
  await add(zed.id, iso(2026, 11, 27, 8, 0), iso(2026, 11, 27, 14, 26)); // previous period
  await c.post('/api/admin/holidays', { date: '2026-12-03', name: 'Founders', hours: 8 });
});
after(() => srv.stop());

test('settings: defaults returned, rounding_minutes gone; a stale stored row is ignored and removed at startup', async () => {
  const s = (await c.get('/api/admin/settings')).data.settings;
  assert.deepEqual([s.close_time, s.close_time_friday, s.close_grace_minutes, s.lunch_minutes, s.lunch_after_hours, s.lunch_after_hours_friday],
    ['17:00', '14:30', 10, 30, 6, 7]);
  assert.equal('rounding_minutes' in s, false);
  const db = srv.ctx.db;
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('rounding_minutes', '15')").run();
  assert.equal('rounding_minutes' in (await c.get('/api/admin/settings')).data.settings, false);
  initSettings(db, srv.now()); // what app start runs
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'rounding_minutes'").get().n, 0);
  const r = await c.patch('/api/admin/settings', { rounding_minutes: 0 });
  assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', 'rounding_minutes']);
});

test('settings: pay-rule keys validated + audited', async () => {
  let r = await c.patch('/api/admin/settings', { close_time: '16:30', close_grace_minutes: '5' });
  assert.deepEqual([r.status, r.data.settings.close_time, r.data.settings.close_grace_minutes], [200, '16:30', 5]);
  const it = (await c.get('/api/admin/audit?entity=settings')).data.items[0];
  assert.deepEqual([it.before, it.after], [{ close_time: '17:00', close_grace_minutes: 10 }, { close_time: '16:30', close_grace_minutes: 5 }]);
  for (const [k, v] of [['close_time', '4:30'], ['close_time_friday', '14:30 '], ['close_grace_minutes', 121], ['lunch_minutes', 1.5], ['lunch_after_hours', 25],
    ['lunch_after_hours_friday', 25], ['lunch_after_hours_friday', 6.5], ['lunch_after_hours_friday', '7h'], ['lunch_after_hours_friday', null]]) {
    r = await c.patch('/api/admin/settings', { [k]: v });
    assert.deepEqual([r.status, r.data.error, r.data.field], [400, 'INVALID_SETTING', k], `${k}=${v}`);
  }
  await c.patch('/api/admin/settings', { close_time: '17:00', close_grace_minutes: 10 });
});

test('kiosk hours_today uses the pay rules for today', async () => {
  srv.setTime(local(2026, 12, 2, 8, 0)); // Wed
  assert.equal((await punch()).data.action, 'IN');
  srv.setTime(local(2026, 12, 2, 12, 0));
  assert.equal((await punch()).data.hours_today, 4); // half day so far: no lunch
  srv.setTime(local(2026, 12, 2, 12, 15));
  let r = await punch();
  assert.deepEqual([r.data.action, r.data.hours_today], ['IN', 4]); // open entry not counted
  srv.setTime(local(2026, 12, 2, 17, 8));
  r = await punch();
  // 12:15 → 17:08 paid as punched (4h53m; 2026-12-18, was capped at 17:00); 8h53m worked > 6 h,
  // 15 min break → 15 min deducted = 8h38m
  assert.deepEqual([r.data.action, r.data.hours_today], ['OUT', 8.63]);
});

test('timesheet: worked examples + per-day fields', async () => {
  srv.setTime(local(2026, 12, 13, 9, 0));
  assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' })).status, 200);
  const t = (await c.get(`/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12&employee_id=${ann.id}`)).data;
  const a = t.employees[0];
  const [, mon, tue, wed, thu] = a.weeks[0].days;
  assert.deepEqual([mon.hours, mon.punched_hours, mon.lunch_deducted_minutes, mon.clock_out_rounded.to], [8.33, 8.58, 10, iso(2026, 11, 30, 16, 50)]);
  assert.deepEqual([tue.hours, tue.lunch_deducted_minutes, tue.clock_out_rounded], [8.7, 30, null]); // 17:12 as punched
  assert.deepEqual([wed.hours, wed.lunch_deducted_minutes], [8.63, 15]);
  assert.deepEqual([thu.hours, thu.holiday_hours, thu.holiday_name], [0, 8, 'Founders']);
  assert.deepEqual([a.total, a.holiday, a.paid_total], [25.67, 8, 33.67]); // 8h20 + 8h42 + 8h38
  const open = a.entries.filter((e) => !e.clock_out);
  assert.equal(open.length, 0);
  assert.ok(a.entries.every((e) => typeof e.paid_clock_out === 'string'));
  const z = (await c.get(`/api/admin/reports/timesheet?start=2026-11-22&end=2026-11-28&employee_id=${zed.id}`)).data.employees[0];
  assert.equal(z.total, 6.33); // Friday 14:26 → 14:20, ≤ 7 h: no lunch
});

test('timesheet.xlsx: package parts, styles, layout, rows, totals (OT off)', async () => {
  const r = await c.get('/api/admin/export/timesheet.xlsx?start=2026-11-29&end=2026-12-12');
  assert.equal(r.status, 200);
  assert.equal(r.data.subarray(0, 2).toString(), 'PK');
  const x = readXlsx(r.data);
  assert.deepEqual([...x.files.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels',
    'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
  assert.match(x.files.get('xl/workbook.xml').toString(), /<sheet name="Timesheet" sheetId="1" r:id="rId1"\/>/);
  assert.match(x.files.get('[Content_Types].xml').toString(), /spreadsheetml\.worksheet\+xml/);
  // Styles: 0.00 number format, bold fonts, thin borders
  assert.match(x.styles, /<numFmt numFmtId="164" formatCode="0.00"\/>/);
  assert.match(x.styles, /<font><b\/>/);
  assert.match(x.styles, /<left style="thin">/);
  // Layout: frozen header row (row 4) + first column, landscape, fit to one page wide, column widths
  assert.match(x.sheet, /<pane xSplit="1" ySplit="4" topLeftCell="B5" activePane="bottomRight" state="frozen"\/>/);
  assert.match(x.sheet, /<pageSetUpPr fitToPage="1"\/>/);
  assert.match(x.sheet, /<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/);
  assert.match(x.sheet, /<col min="2" max="2" width="10" customWidth="1"\/>/);
  // Title rows
  assert.deepEqual(x.cells.get('A1'), { v: 'Acme & Sons <HQ>', s: 1, f: null }); // bold, large
  assert.equal(x.cells.get('A2').v, 'Pay period: Nov 29 – Dec 12, 2026');
  assert.deepEqual(rowValues(x.cells, 3), []);
  // Header: Employee, 14 dates (holiday adds its name on a second line), Worked/Holiday/PTO/Vacation/Total
  const head = rowValues(x.cells, 4);
  assert.equal(head.length, 20);
  assert.deepEqual([head[0], head[1], head[2], head[5], head[14]], ['Employee', 'Sun 11/29', 'Mon 11/30', 'Thu 12/3\nFounders', 'Sat 12/12']);
  assert.deepEqual(head.slice(15), ['Worked', 'Holiday', 'PTO', 'Vacation', 'Total']);
  assert.ok(['A4', 'B4', 'S4'].every((ref) => [2, 3].includes(x.cells.get(ref).s))); // bold + borders
  // Employees sorted like the timesheet; day cells numeric 0.00 (blank when 0)
  const ann5 = rowValues(x.cells, 5);
  assert.deepEqual(ann5.slice(0, 6), ['Lee, Ann', null, 8.33, 8.7, 8.63, null]);
  assert.deepEqual(ann5.slice(15), [25.67, 8, 0, 0, 33.67]);
  assert.deepEqual(x.cells.get('C5'), { v: 8.33, s: 4, f: null });
  assert.deepEqual(rowValues(x.cells, 6), ['Young, Zed', ...Array(14).fill(null), 0, 8, 0, 0, 8]);
  // Total row: bold+border, SUM formulas with cached values over every numeric column
  assert.deepEqual(rowValues(x.cells, 7).slice(0, 4), ['Total', 0, 8.33, 8.7]);
  assert.deepEqual(rowValues(x.cells, 7).slice(15), [25.67, 16, 0, 0, 41.67]);
  assert.deepEqual(x.cells.get('C7'), { v: 8.33, s: 6, f: 'SUM(C5:C6)' });
  assert.deepEqual(x.cells.get('A7'), { v: 'Total', s: 5, f: null });
});

test('timesheet.xlsx: no employees → header + zero Total row; one-day range', async () => {
  await c.patch(`/api/admin/employees/${zed.id}`, { active: false });
  const x = readXlsx((await c.get('/api/admin/export/timesheet.xlsx?start=2027-02-01&end=2027-02-01')).data);
  // Ann (active) listed with nothing; Zed inactive with no entries/holidays → not listed
  assert.deepEqual(rowValues(x.cells, 4), ['Employee', 'Mon 2/1', 'Worked', 'Holiday', 'PTO', 'Vacation', 'Total']);
  assert.deepEqual(rowValues(x.cells, 5), ['Lee, Ann', null, 0, 0, 0, 0, 0]);
  assert.deepEqual(rowValues(x.cells, 6), ['Total', 0, 0, 0, 0, 0, 0]);
  assert.equal(x.cells.get('A2').v, 'Pay period: Feb 1 – Feb 1, 2027');
});
