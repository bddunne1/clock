// QA round 2 (independent): areas round 1 covered thinly — settings validation for every key in
// docs/SCHEMA.md (types, backup_dir paths, kiosk_allowed_ips formats), several admins at once, and
// pay-period listing around the anchor.
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { saveSettings } from '../src/services/store.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

describe('settings validation (every key)', () => {
  let srv, admin;
  before(async () => { srv = await startServer({ at: local(2026, 11, 30, 9, 0) }); admin = await setupAdmin(srv); });
  after(() => srv.stop());

  const long = (n) => 'x'.repeat(n);
  const BAD = {
    company_name: [123, null, '', '   ', long(101), [], {}],
    announcement: [5, null, long(501), ['a']],
    week_start_day: [7, -1, 1.5, '1.5', true, null, '', 'mon'],
    pay_period_anchor: ['2026-11-31', '2026/11/29', 20261129, '', null, '2026-11-30', '29-11-2026'],
    ot_weekly_threshold_hours: [0, -1, 169, 'abc', null, true, ''],
    rounding_minutes: [0, 15, '15', null], // removed setting (2026-12-02): any value → 400
    close_time: ['24:00', '5:00', '17:00:00', 1700, null, '', ' 17:00', true],
    close_time_friday: ['14:60', '2:30 PM', null, 1430],
    close_grace_minutes: [-1, 121, 2.5, '10m', null, true, ''],
    lunch_minutes: [-1, 121, 0.5, 'x', null, ''],
    lunch_after_hours: [-1, 25, 6.5, '6h', null, ''],
    lunch_after_hours_friday: [-1, 25, 7.5, '7h', null, '', true, '1e1'],
    auto_clockout_time: ['24:00', '7:00', '07:60', '0700', 700, null, '07:00:00', ' 07:00'],
    min_punch_interval_seconds: [-1, 3601, 1.5, null, 'x'],
    kiosk_confirm_seconds: [0, 61, null, 2.5],
    kiosk_allowed_ips: [[], '', '   ', 'localhost', '10.0.0.0/33', '::1/128', '1.2.3', '1.2.3.4/8/2', [1], [null], {},
      '256.1.1.1', '10.0.0.1-10.0.0.9', '10.0.0.0/-1', '*'],
    backup_dir: [5, null, [], long(501)],
    backup_time: ['2:00', '25:00', null, '02:00 AM'],
    backup_keep: [0, 366, 1.5, null],
    last_backup: [null, { at: 'x' }],
    _auto_clockout_changed_at: ['2026-01-01T00:00:00Z'],
    no_such_key: [1],
  };

  test('every bad value → 400 INVALID_SETTING with field = key, nothing saved', async () => {
    const before = (await admin.get('/api/admin/settings')).data.settings;
    const wrong = [];
    for (const [key, values] of Object.entries(BAD)) {
      for (const v of values) {
        const r = await admin.patch('/api/admin/settings', { [key]: v });
        if (r.status !== 400 || r.data.error !== 'INVALID_SETTING' || r.data.field !== key) {
          wrong.push(`${key}=${JSON.stringify(v)} → ${r.status} ${JSON.stringify(r.data.settings?.[key] ?? r.data)}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual((await admin.get('/api/admin/settings')).data.settings, before);
  });

  test('a patch with one bad key saves none of it (no partial writes, no audit row)', async () => {
    const auditN = (await admin.get('/api/admin/audit?entity=settings')).data.total;
    const r = await admin.patch('/api/admin/settings', { company_name: 'Half Saved', backup_keep: 0 });
    assert.equal(r.status, 400);
    assert.equal((await admin.get('/api/admin/settings')).data.settings.company_name, 'PunchClock');
    assert.equal((await admin.get('/api/admin/audit?entity=settings')).data.total, auditN);
  });

  test('non-object bodies → 400', async () => {
    for (const body of [[], 'x', 5, null]) {
      const r = await admin.patch('/api/admin/settings', body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
  });

  test('good values are normalized: trimmed text, numeric strings → numbers, IP list from text', async () => {
    const r = await admin.patch('/api/admin/settings', {
      company_name: '  Acme  ', kiosk_confirm_seconds: '7', ot_weekly_threshold_hours: '37', lunch_minutes: '45', close_grace_minutes: '0',
      kiosk_allowed_ips: '127.0.0.1, ::1\n10.1.0.0/24  ::ffff:10.2.0.5', backup_keep: '10',
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = r.data.settings;
    assert.equal(s.company_name, 'Acme');
    assert.equal(s.kiosk_confirm_seconds, 7);
    assert.equal(s.ot_weekly_threshold_hours, 37); // R2 rule: integer 1–168 (37.5 is now 400)
    assert.deepEqual([s.lunch_minutes, s.close_grace_minutes], [45, 0]);
    assert.equal('rounding_minutes' in s, false);
    assert.equal(s.backup_keep, 10);
    assert.deepEqual(s.kiosk_allowed_ips, ['127.0.0.1', '::1', '10.1.0.0/24', '::ffff:10.2.0.5']);
    assert.equal(Object.keys(s).some((k) => k.startsWith('_')), false, 'internal keys hidden');
  });

  test('kiosk_allowed_ips formats actually match: CIDR, IPv4-mapped entry, host-bits-set CIDR, /0', async () => {
    const k = (ip) => srv.client().get('/api/kiosk/status', { 'x-test-ip': ip });
    assert.equal((await k('10.1.0.200')).status, 200);
    assert.equal((await k('10.1.1.1')).status, 403);
    assert.equal((await k('10.2.0.5')).status, 200, 'entry ::ffff:10.2.0.5 matches plain 10.2.0.5');
    assert.equal((await k('::ffff:10.1.0.9')).status, 200, 'mapped client matches v4 CIDR');
    await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['127.0.0.1', '192.168.5.77/24'] });
    assert.equal((await k('192.168.5.3')).status, 200);
    await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['0.0.0.0/0'] });
    assert.equal((await k('8.8.8.8')).status, 200);
    assert.equal((await k('::1')).status, 200, 'R2 rule: 127.0.0.1/::1 are always allowed');
    await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['127.0.0.1', '::1'] });
  });

  test('R2-BUG-9: numeric settings accept sloppy input ("" → 0 lunch, "0x10", "1e1", 0.01 h OT threshold)', async () => {
    const accepted = [];
    for (const [k, v] of [['lunch_minutes', ''], ['close_grace_minutes', '1e1'], ['kiosk_confirm_seconds', '0x10'], ['week_start_day', '1e0'],
      ['backup_keep', ' 0x1F '], ['ot_weekly_threshold_hours', 0.01]]) {
      const r = await admin.patch('/api/admin/settings', { [k]: v });
      if (r.status === 200) accepted.push(`${k}=${JSON.stringify(v)} → ${JSON.stringify(r.data.settings[k])}`);
    }
    await admin.patch('/api/admin/settings', { lunch_minutes: 30, close_grace_minutes: 10, kiosk_confirm_seconds: 4, week_start_day: 0, backup_keep: 30, ot_weekly_threshold_hours: 40 });
    assert.deepEqual(accepted, []);
  });
});

describe('backup_dir pointing at odd places', () => {
  let srv, admin;
  before(async () => { srv = await startServer({ at: local(2026, 11, 30, 9, 0) }); admin = await setupAdmin(srv); });
  after(() => srv.stop());

  test('backup_dir = the data dir: backup works and pruning (keep 1) never touches punchclock.db', async () => {
    await admin.patch('/api/admin/settings', { backup_dir: srv.dataDir, backup_keep: 1 });
    for (let i = 0; i < 3; i++) {
      assert.equal((await admin.post('/api/admin/backup/run')).status, 200);
      srv.advance(60_000);
    }
    const files = readdirSync(srv.dataDir);
    assert.ok(files.includes('punchclock.db'));
    assert.equal(files.filter((f) => /^punchclock-\d{8}-\d{4}/.test(f)).length, 1);
    assert.equal((await admin.get('/api/admin/me')).status, 200, 'DB still alive');
  });

  test('backup_dir = an existing file or a path with NUL → 500 BACKUP_FAILED recorded, server keeps running', async () => {
    const file = path.join(srv.dataDir, 'not-a-dir.txt');
    writeFileSync(file, 'x');
    for (const dir of [file, 'bad\u0000dir', '/bad\u0000dir']) {
      // R2 rule: refused on save; a value that is already stored still fails safely at run time.
      assert.equal((await admin.patch('/api/admin/settings', { backup_dir: dir })).status, 400, JSON.stringify(dir));
      saveSettings(srv.ctx.db, { backup_dir: dir });
      const r = await admin.post('/api/admin/backup/run');
      assert.equal(r.status, 500, dir);
      assert.equal(r.data.error, 'BACKUP_FAILED');
      assert.equal((await admin.get('/api/admin/dashboard')).data.last_backup.ok, false);
    }
    await admin.patch('/api/admin/settings', { backup_dir: '' });
  });

  test('R2-BUG-4: a relative backup_dir resolves against the process cwd (service: System32/WinSW dir), not the data dir', async () => {
    const r = await admin.patch('/api/admin/settings', { backup_dir: 'my-backups' });
    const dir = (await admin.get('/api/admin/backup/status')).data.backup_dir;
    await admin.patch('/api/admin/settings', { backup_dir: '' });
    assert.ok(r.status === 400 || dir.startsWith(srv.dataDir), `accepted (${r.status}); backups would go to ${dir}`);
  });

  test('R2-BUG-3: backup_dir inside a served static folder makes the whole DB downloadable without login', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'punchclock-qa2-bk-'));
    const kioskRoot = mkdtempSync(path.join(tmpdir(), 'punchclock-qa2-kiosk-'));
    writeFileSync(path.join(kioskRoot, 'index.html'), '<!doctype html>kiosk');
    const { app, close } = createApp({ dataDir, now: () => local(2026, 11, 30, 9, 0), staticRoots: { kiosk: kioskRoot, admin: kioskRoot } });
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'boss', password: 'password123' }) });
      const cookie = setup.headers.get('set-cookie').split(';')[0];
      const call = (m, u, b) => fetch(base + u, { method: m, headers: { 'content-type': 'application/json', cookie }, body: b && JSON.stringify(b) });
      const p = await call('PATCH', '/api/admin/settings', { backup_dir: kioskRoot });
      const run = await (await call('POST', '/api/admin/backup/run')).json().catch(() => ({}));
      const name = run.last_backup ? path.basename(run.last_backup.path) : 'punchclock-20261130-0900.db';
      const leak = await fetch(`${base}/${name}`); // no cookie
      const bytes = Buffer.from(await leak.arrayBuffer());
      assert.ok(p.status === 400 || leak.status === 404,
        `GET /${name} without login → ${leak.status}, ${bytes.length} bytes, starts "${bytes.subarray(0, 15).toString()}"`);
    } finally {
      await new Promise((r) => server.close(r));
      close();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(kioskRoot, { recursive: true, force: true });
    }
  });
});

describe('several admins at once', () => {
  let srv, a, b, emp;
  before(async () => {
    srv = await startServer({ at: local(2026, 11, 30, 18, 0) });
    a = await setupAdmin(srv);
    await a.post('/api/admin/admins', { username: 'second', password: 'password456' });
    b = srv.client();
    await b.post('/api/admin/login', { username: 'second', password: 'password456' });
    emp = (await a.post('/api/admin/employees', { first_name: 'Shared', last_name: 'Entry' })).data.employee;
  });
  after(() => srv.stop());

  const mk = async (h1, h2) => (await a.post('/api/admin/entries', { employee_id: emp.id, clock_in: iso(2026, 11, 30, h1), clock_out: iso(2026, 11, 30, h2), reason: 'qa2' })).data.entry;

  test('parallel edits of different fields both land; audit "before" of the 2nd equals "after" of the 1st', async () => {
    const e = await mk(8, 12);
    const [r1, r2] = await Promise.all([
      a.patch(`/api/admin/entries/${e.id}`, { clock_in: iso(2026, 11, 30, 7, 30), reason: 'A fixes in' }),
      b.patch(`/api/admin/entries/${e.id}`, { clock_out: iso(2026, 11, 30, 12, 30), reason: 'B fixes out' }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const items = (await a.get(`/api/admin/audit?entity=entry&entity_id=${e.id}`)).data.items.filter((x) => x.action === 'entry.update').reverse();
    assert.equal(items.length, 2);
    assert.deepEqual(items[1].before, items[0].after);
    const final = (await a.get(`/api/admin/entries?from=2026-11-30&to=2026-11-30&employee_id=${emp.id}`)).data.entries.find((x) => x.id === e.id);
    assert.equal(final.clock_in, iso(2026, 11, 30, 7, 30));
    assert.equal(final.clock_out, iso(2026, 11, 30, 12, 30));
  });

  test('same field from two admins: last write wins silently (no conflict detection) — see spec ambiguity', async () => {
    const e = await mk(13, 14);
    await a.patch(`/api/admin/entries/${e.id}`, { clock_out: iso(2026, 11, 30, 14, 15), reason: 'A' });
    const r = await b.patch(`/api/admin/entries/${e.id}`, { clock_out: iso(2026, 11, 30, 14, 45), reason: 'B (stale page)' });
    assert.equal(r.status, 200);
    assert.equal(r.data.entry.clock_out, iso(2026, 11, 30, 14, 45));
  });

  test('A deletes while B edits/resolves the same entry → B gets 404, nothing resurrected', async () => {
    const e = await mk(15, 16);
    await a.del(`/api/admin/entries/${e.id}`, { reason: 'dup' });
    assert.equal((await b.patch(`/api/admin/entries/${e.id}`, { clock_out: iso(2026, 11, 30, 16, 30), reason: 'B' })).status, 404);
    assert.equal((await b.post(`/api/admin/entries/${e.id}/resolve`, {})).status, 404);
    assert.equal((await b.del(`/api/admin/entries/${e.id}`, { reason: 'again' })).status, 404);
  });

  test('parallel overlapping creates for one employee → exactly one 201', async () => {
    const rs = await Promise.all([a, b, a, b].map((c, i) => c.post('/api/admin/entries', {
      employee_id: emp.id, clock_in: iso(2026, 11, 29, 9, i * 5), clock_out: iso(2026, 11, 29, 11), reason: `p${i}`,
    })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, rs.map((r) => r.status).join());
    assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.data.error === 'OVERLAP'));
  });

  test('parallel open entries (clock_out null) → one 201, others ALREADY_OPEN/OVERLAP', async () => {
    const other = (await a.post('/api/admin/employees', { first_name: 'Open', last_name: 'Twice' })).data.employee;
    const rs = await Promise.all([a, b].map((c, i) => c.post('/api/admin/entries', { employee_id: other.id, clock_in: iso(2026, 11, 30, 9 + i), clock_out: null, reason: 'x' })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  });

  test('same PIN given to two employees by two admins at once → one DUPLICATE_PIN', async () => {
    const e1 = (await a.post('/api/admin/employees', { first_name: 'P', last_name: 'One' })).data.employee;
    const e2 = (await a.post('/api/admin/employees', { first_name: 'P', last_name: 'Two' })).data.employee;
    const rs = await Promise.all([a.patch(`/api/admin/employees/${e1.id}`, { pin: '8642' }), b.patch(`/api/admin/employees/${e2.id}`, { pin: '8642' })]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  });

  test('two admins delete each other at the same moment → at least one admin survives', async () => {
    const admins = (await a.get('/api/admin/admins')).data.admins;
    const idA = admins.find((x) => x.username === 'boss').id;
    const idB = admins.find((x) => x.username === 'second').id;
    const rs = await Promise.all([a.del(`/api/admin/admins/${idB}`), b.del(`/api/admin/admins/${idA}`)]);
    const left = srv.ctx.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n;
    assert.equal(left, 1, rs.map((r) => r.status).join());
    assert.equal(rs.filter((r) => r.status === 204).length, 1);
  });
});

describe('pay-period listing around the anchor', () => {
  let srv, admin;
  before(async () => {
    srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
    admin = await setupAdmin(srv);
    assert.equal((await admin.patch('/api/admin/settings', { week_start_day: 0, pay_period_anchor: '2026-11-29' })).status, 200);
  });
  after(() => srv.stop());

  const periodsAt = async (d, count = 3) => {
    srv.setTime(d);
    const c = srv.client();
    await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
    return (await c.get(`/api/admin/periods?count=${count}`)).data.periods;
  };

  test('on the anchor day, the day before, the last day and the first day of the next period', async () => {
    assert.equal((await periodsAt(local(2026, 11, 29, 0, 0)))[0].start, '2026-11-29');
    assert.equal((await periodsAt(local(2026, 11, 28, 23, 59)))[0].start, '2026-11-15');
    const last = await periodsAt(local(2026, 12, 12, 23, 59));
    assert.equal(last[0].start, '2026-11-29');
    assert.equal(last[0].end, '2026-12-12');
    assert.equal((await periodsAt(local(2026, 12, 13, 0, 0)))[0].start, '2026-12-13');
  });

  test('anchor in the future: current period still contains today and is 14-day aligned with the anchor', async () => {
    srv.setTime(local(2026, 11, 30, 9, 0));
    await admin.post('/api/admin/login', { username: 'boss', password: 'password123' });
    assert.equal((await admin.patch('/api/admin/settings', { pay_period_anchor: '2027-02-07' })).status, 200);
    const p = await periodsAt(local(2026, 11, 30, 9, 0));
    assert.ok(p[0].start <= '2026-11-30' && '2026-11-30' <= p[0].end, JSON.stringify(p[0]));
    const diff = (Date.parse('2027-02-07') - Date.parse(p[0].start)) / 86_400_000;
    assert.equal(diff % 14, 0);
    assert.equal(p[0].current, true);
    assert.equal(p.filter((x) => x.current).length, 1);
    await admin.patch('/api/admin/settings', { pay_period_anchor: '2026-11-29' });
  });

  test('consecutive, gap-free, 14 days each, newest first, across DST and New Year (labels show both years)', async () => {
    const p = await periodsAt(local(2027, 1, 5, 12, 0), 12);
    for (let i = 0; i < p.length; i++) {
      assert.equal((Date.parse(p[i].end) - Date.parse(p[i].start)) / 86_400_000, 13);
      if (i) assert.equal((Date.parse(p[i - 1].start) - Date.parse(p[i].end)) / 86_400_000, 1);
    }
    assert.equal(p[0].start, '2026-12-27');
    assert.equal(p[0].label, 'Dec 27, 2026 – Jan 9, 2027');
    assert.ok(p.some((x) => x.start <= '2026-11-01' && '2026-11-01' <= x.end), 'covers the DST fall-back day');
  });

  test('count bounds: 1, 100 cap, junk → default', async () => {
    assert.equal((await periodsAt(local(2026, 11, 30, 9, 0), 1)).length, 1);
    assert.equal((await periodsAt(local(2026, 11, 30, 9, 0), 5000)).length, 100);
    assert.equal((await periodsAt(local(2026, 11, 30, 9, 0), 'abc')).length, 8);
  });

  test('week_start_day change moves the anchor; listing then starts on the new weekday and contains today', async () => {
    srv.setTime(local(2026, 11, 30, 9, 0));
    await admin.post('/api/admin/login', { username: 'boss', password: 'password123' });
    const s = (await admin.patch('/api/admin/settings', { week_start_day: 3 })).data.settings;
    assert.equal(new Date(`${s.pay_period_anchor}T12:00:00`).getDay(), 3);
    const p = await periodsAt(local(2026, 11, 30, 9, 0));
    assert.equal(new Date(`${p[0].start}T12:00:00`).getDay(), 3);
    assert.ok(p[0].start <= '2026-11-30' && '2026-11-30' <= p[0].end);
    const ts = (await admin.get(`/api/admin/reports/timesheet?start=${p[0].start}&end=${p[0].end}`)).data;
    assert.equal(ts.start, p[0].start);
    await admin.patch('/api/admin/settings', { week_start_day: 0, pay_period_anchor: '2026-11-29' });
  });
});
