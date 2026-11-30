// QA round 2 (independent): try to break the round-1 fixes — login limiter slot reservation, PIN
// lockout window math, static guard ':'/'~' rule, EMPLOYEE_INACTIVE, non-retroactive auto clock-out
// (_auto_clockout_changed_at), entry year bounds.
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { runAutoClockout } from '../src/jobs/autoClockout.js';
import { isBlockedStaticPath } from '../src/lib/staticGuard.js';
import { startServer, setupAdmin, local, iso } from './helpers/server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const login = (c, ip, password = 'password123') => c.post('/api/admin/login', { username: 'boss', password }, { 'x-test-ip': ip });

describe('login limiter slot reservation', () => {
  let srv;
  before(async () => { srv = await startServer({ at: local(2026, 11, 30, 9, 0) }); await setupAdmin(srv); });
  after(() => srv.stop());

  test('successful logins give their slot back: 12 sequential good logins in one minute all succeed', async () => {
    for (let i = 0; i < 12; i++) assert.equal((await login(srv.client(), '10.9.0.1')).status, 200, `login #${i + 1}`);
  });

  test('4 wrong + 1 right succeeds; the 4 failures still count (5th failure blocks), and expire after 60 s', async () => {
    const ip = '10.9.0.2';
    for (let i = 0; i < 4; i++) assert.equal((await login(srv.client(), ip, 'nope-nope')).status, 401);
    assert.equal((await login(srv.client(), ip)).status, 200);
    assert.equal((await login(srv.client(), ip, 'nope-nope')).status, 401);
    const blocked = await login(srv.client(), ip);
    assert.equal(blocked.status, 429);
    assert.ok(blocked.data.retry_after >= 1 && blocked.data.retry_after <= 60, JSON.stringify(blocked.data));
    srv.advance(60_000);
    assert.equal((await login(srv.client(), ip)).status, 200, 'never a permanent lockout');
  });

  test('a legit admin on another IP is never affected by an attacker', async () => {
    for (let i = 0; i < 8; i++) await login(srv.client(), '10.9.0.3', 'bad-bad-bad');
    assert.equal((await login(srv.client(), '10.9.0.4')).status, 200);
  });

  test('a thrown error during the password check leaks its slot only until the window passes', async () => {
    // Corrupt hash (N not a power of two) makes scrypt throw → 500. The slot stays counted (as a failure).
    srv.ctx.db.prepare("INSERT INTO admins (username, password_hash, created_at) VALUES ('broken', 'scrypt$1000$8$1$AAAA$AAAA', ?)")
      .run(new Date().toISOString());
    const ip = '10.9.0.5';
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await srv.client().post('/api/admin/login', { username: 'broken', password: 'whatever1' }, { 'x-test-ip': ip })).status);
    assert.ok(codes.every((c) => c === 500 || c === 401), codes.join());
    srv.advance(60_000);
    assert.equal((await login(srv.client(), ip)).status, 200);
  });

  test('R2-BUG-7: a backward wall-clock change keeps an IP locked out for the whole jump', { todo: 'R2-BUG-7' }, async () => {
    const ip = '10.9.0.6';
    for (let i = 0; i < 5; i++) await login(srv.client(), ip, 'nope-nope');
    srv.advance(-2 * 3600_000); // PC clock corrected back 2 h (time sync)
    srv.advance(61_000);
    assert.equal((await login(srv.client(), ip)).status, 200, 'still 429 for ~2 h');
    srv.advance(2 * 3600_000);
  });
});

describe('PIN lockout window math', () => {
  let srv, admin;
  const pin = (value, ip) => srv.client().post('/api/kiosk/punch', { method: 'pin', value }, { 'x-test-ip': ip });
  before(async () => {
    srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
    admin = await setupAdmin(srv);
    await admin.patch('/api/admin/settings', { kiosk_allowed_ips: ['127.0.0.1', '::1', '10.8.0.0/16'] });
    await admin.post('/api/admin/employees', { first_name: 'Bea', last_name: 'Badge', badge_id: 'BB-1', pin: '4242' });
  });
  after(() => srv.stop());

  test('5th failure at +59.999 s locks for 30 s; at +60 s the oldest failure has aged out', async () => {
    for (let i = 0; i < 4; i++) assert.equal((await pin('0000', '10.8.0.1')).status, 401);
    srv.advance(59_999);
    const r = await pin('0000', '10.8.0.1');
    assert.equal(r.status, 429);
    assert.equal(r.data.retry_after, 30);
    for (let i = 0; i < 4; i++) assert.equal((await pin('0000', '10.8.0.2')).status, 401);
    srv.advance(60_000);
    assert.equal((await pin('0000', '10.8.0.2')).status, 401);
  });

  test('lock lasts exactly 30 s; afterwards the counter starts from zero', async () => {
    const ip = '10.8.0.3';
    for (let i = 0; i < 5; i++) await pin('1111', ip);
    srv.advance(29_999);
    const still = await pin('4242', ip);
    assert.equal(still.status, 429, 'correct PIN is also refused while locked');
    assert.equal(still.data.retry_after, 1);
    srv.advance(1);
    for (let i = 0; i < 4; i++) assert.equal((await pin('1111', ip)).status, 401, `fresh failure #${i + 1}`);
    assert.equal((await pin('1111', ip)).status, 429);
    srv.advance(30_000);
  });

  test('badge scans keep working while the kiosk IP is PIN-locked', async () => {
    const ip = '10.8.0.4';
    for (let i = 0; i < 5; i++) await pin('2222', ip);
    assert.equal((await pin('2222', ip)).status, 429);
    const b = await srv.client().post('/api/kiosk/punch', { method: 'badge', value: 'BB-1' }, { 'x-test-ip': ip });
    assert.equal(b.status, 200, JSON.stringify(b.data));
  });

  test('wrong-format PINs (letters, 3 or 7 digits) count as failures too', async () => {
    const ip = '10.8.0.5';
    for (const v of ['abc', '123', '1234567', '12a4']) assert.equal((await pin(v, ip)).status, 401);
    assert.equal((await pin('9', ip)).status, 429);
  });
});

describe('static guard ":" / "~" rule', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.stop());

  const servable = [];
  const walk = (dir, url) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) { if (name !== 'test' && name !== 'screenshots') walk(full, `${url}${name}/`); }
      else if (name !== 'CLAUDE.md') servable.push(`${url}${name}`);
    }
  };
  walk(path.join(ROOT, 'kiosk'), '/');
  walk(path.join(ROOT, 'admin'), '/admin/');
  walk(path.join(ROOT, 'shared', 'fonts'), '/shared/fonts/');
  servable.push('/shared/tokens.css');

  test('every shipped kiosk/admin/font/css file is still served (none blocked by the new rule)', async () => {
    const bad = [];
    for (const u of servable) {
      const r = await fetch(srv.base + u);
      if (r.status !== 200) bad.push(`${u} → ${r.status}`);
    }
    assert.deepEqual(bad, []);
    assert.ok(servable.length > 20);
  });

  test('":" and "~" in the query string do not block (cache-busters, times)', async () => {
    for (const u of ['/admin/?t=10:00', '/kiosk.css?v=~1', '/shared/tokens.css?x=a:b~c', '/api/health?x=a:b']) {
      assert.equal((await fetch(srv.base + u)).status, 200, u);
    }
  });

  test('encoded and raw ":"/"~" in the path are refused', async () => {
    for (const u of ['/index.html::$DATA', '/index.html%3A%3A$DATA', '/ADMIN~1/index.html', '/admin/%7e/x', '/shared/fonts/a~b.woff2']) {
      assert.equal(isBlockedStaticPath(u), true, u);
      assert.equal((await fetch(srv.base + u)).status, 404, u);
    }
  });

  test('note: hashed/versioned names that contain "~" (e.g. vendor~app.js) would be refused', () => {
    // No shipped file uses one today; documents the trade-off for future bundled assets.
    assert.equal(isBlockedStaticPath('/admin/js/vendor~app.3f9a.js'), true);
  });
});

describe('EMPLOYEE_INACTIVE', () => {
  let srv, admin, emp;
  before(async () => {
    srv = await startServer();
    admin = await setupAdmin(srv);
    emp = (await admin.post('/api/admin/employees', { first_name: 'In', last_name: 'Active', pin: '3131', badge_id: 'IA' })).data.employee;
    await admin.patch(`/api/admin/employees/${emp.id}`, { active: false });
  });
  after(() => srv.stop());

  const patch = (body) => admin.patch(`/api/admin/employees/${emp.id}`, body);

  test('pin or badge on an inactive employee → 409, nothing changes, no audit row', async () => {
    const auditBefore = (await admin.get(`/api/admin/audit?entity=employee&entity_id=${emp.id}`)).data.total;
    for (const body of [{ pin: '3131' }, { badge_id: 'IA' }, { pin: 1234 }, { message: 'hi', badge_id: 'X9' }, { active: 'nope', pin: '1111' }]) {
      const r = await patch(body);
      assert.ok(r.status === 409 || r.status === 400, `${JSON.stringify(body)} → ${r.status}`);
      if (r.status === 409) assert.equal(r.data.error, 'EMPLOYEE_INACTIVE');
    }
    const e = (await admin.get(`/api/admin/employees/${emp.id}`)).data.employee;
    assert.equal(e.has_pin, false);
    assert.equal(e.badge_id, null);
    assert.equal(e.message, null);
    assert.equal((await admin.get(`/api/admin/audit?entity=employee&entity_id=${emp.id}`)).data.total, auditBefore);
  });

  test('clearing (pin:null, badge_id:"") and other edits on an inactive employee are allowed', async () => {
    assert.equal((await patch({ pin: null, badge_id: '', message: 'left 2026' })).status, 200);
    assert.equal((await patch({ first_name: 'Inn' })).status, 200);
  });

  test('active:false (also "false"/0) with credentials on an inactive employee ignores them (200)', async () => {
    for (const active of [false, 'false', 0]) {
      const r = await patch({ active, pin: '5151', badge_id: 'NEW' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.employee.has_pin, false);
    }
  });

  test('re-activating with credentials in the same request works; the PIN then punches', async () => {
    const r = await patch({ active: true, pin: '3131', badge_id: 'IA' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const k = await srv.client().post('/api/kiosk/punch', { method: 'pin', value: '3131' });
    assert.equal(k.status, 200);
  });
});

describe('non-retroactive auto clock-out', () => {
  let srv, admin, n = 0;
  const newEmp = async () => (await admin.post('/api/admin/employees', { first_name: 'Auto', last_name: `T${++n}`, badge_id: `AT${n}` })).data.employee;
  const openAt = async (emp, d) => { srv.setTime(d); return (await srv.client().post('/api/kiosk/punch', { method: 'badge', value: emp.badge_id })).data; };
  const entry = async (id) => (await admin.get(`/api/admin/entries?from=2026-01-01&to=2027-12-31`)).data.entries.find((e) => e.id === id);
  const relogin = async () => { admin = srv.client(); await admin.post('/api/admin/login', { username: 'boss', password: 'password123' }); };
  const setCutoff = async (d, hm) => { srv.setTime(d); await relogin(); const r = await admin.patch('/api/admin/settings', { auto_clockout_time: hm }); assert.equal(r.status, 200); };

  before(async () => { srv = await startServer({ at: local(2026, 12, 7, 7, 0) }); admin = await setupAdmin(srv); });
  after(() => srv.stop());

  test('changed twice: the latest change rules; an earlier cutoff set then reverted never fires', async () => {
    await setCutoff(local(2026, 12, 7, 7, 0), '23:59');
    const e = await newEmp();
    const p = await openAt(e, local(2026, 12, 7, 8, 0));
    await setCutoff(local(2026, 12, 7, 10, 0), '12:00');
    await setCutoff(local(2026, 12, 7, 11, 0), '23:59');
    srv.setTime(local(2026, 12, 7, 12, 30));
    assert.equal(runAutoClockout(srv.ctx), 0);
    srv.setTime(local(2026, 12, 7, 23, 59));
    assert.equal(runAutoClockout(srv.ctx), 1);
    await relogin();
    assert.equal((await entry(p.entry_id)).clock_out, iso(2026, 12, 7, 23, 59));
  });

  test('changed to a later-today time: applies today to entries already open', async () => {
    await setCutoff(local(2026, 12, 8, 7, 0), '23:59');
    const e = await newEmp();
    const p = await openAt(e, local(2026, 12, 8, 8, 0));
    await setCutoff(local(2026, 12, 8, 10, 0), '18:00');
    srv.setTime(local(2026, 12, 8, 18, 0));
    assert.equal(runAutoClockout(srv.ctx), 1);
    await relogin();
    assert.equal((await entry(p.entry_id)).clock_out, iso(2026, 12, 8, 18, 0));
  });

  test('change survives a restart: startup catch-up on the same data dir does not retro-close', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'punchclock-qa2-restart-'));
    const clock = { t: local(2026, 12, 9, 8, 0).getTime() };
    const now = () => new Date(clock.t);
    try {
      let app = createApp({ dataDir, now });
      const db1 = app.ctx.db;
      db1.prepare("INSERT INTO employees (first_name, last_name, created_at, updated_at) VALUES ('R', 'S', 'x', 'x')").run();
      db1.prepare("INSERT INTO time_entries (employee_id, clock_in, in_source, created_at, updated_at) VALUES (1, ?, 'pin', 'x', 'x')")
        .run(local(2026, 12, 9, 8, 0).toISOString());
      clock.t = local(2026, 12, 9, 15, 0).getTime();
      db1.prepare("UPDATE settings SET value = '\"14:00\"' WHERE key = 'auto_clockout_time'").run();
      (await import('../src/jobs/autoClockout.js')).noteAutoClockoutChange(db1, now());
      app.close();
      clock.t = local(2026, 12, 9, 16, 0).getTime();
      app = createApp({ dataDir, now });
      assert.equal(runAutoClockout(app.ctx), 0, 'restart must not retro-close at 14:00');
      clock.t = local(2026, 12, 10, 14, 0).getTime();
      assert.equal(runAutoClockout(app.ctx), 1);
      app.close();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('entries opened after the change use the normal rule (same day if before the cutoff)', async () => {
    await setCutoff(local(2026, 12, 11, 6, 0), '12:00');
    const a = await newEmp();
    const b = await newEmp();
    const pa = await openAt(a, local(2026, 12, 11, 7, 0));
    const pb = await openAt(b, local(2026, 12, 11, 12, 30));
    srv.setTime(local(2026, 12, 11, 12, 0));
    assert.equal(runAutoClockout(srv.ctx), 1);
    srv.setTime(local(2026, 12, 12, 12, 0));
    assert.equal(runAutoClockout(srv.ctx), 1);
    await relogin();
    assert.equal((await entry(pa.entry_id)).clock_out, iso(2026, 12, 11, 12, 0));
    assert.equal((await entry(pb.entry_id)).clock_out, iso(2026, 12, 12, 12, 0));
    await setCutoff(local(2026, 12, 12, 13, 0), '23:59');
  });

  test('R2-BUG-1: moving the cutoff earlier than "now" lets already-open entries skip that night (next-morning badge = OUT)', { todo: 'R2-BUG-1' }, async () => {
    // 08:00 punch-in, forgot to punch out. At 14:00 the admin changes 23:59 → 13:00. The entry's pending
    // 23:59 close is dropped and the next 13:00 is TOMORROW, so the next morning's badge clocks OUT a 24 h shift.
    await setCutoff(local(2026, 12, 14, 7, 0), '23:59');
    const e = await newEmp();
    await openAt(e, local(2026, 12, 14, 8, 0));
    await setCutoff(local(2026, 12, 14, 14, 0), '13:00');
    for (let h = 15; h <= 31; h++) { srv.setTime(new Date(local(2026, 12, 14, 0, 0).getTime() + h * 3600_000)); runAutoClockout(srv.ctx); }
    srv.setTime(local(2026, 12, 15, 8, 0));
    const r = await srv.client().post('/api/kiosk/punch', { method: 'badge', value: e.badge_id });
    await setCutoff(local(2026, 12, 15, 14, 0), '23:59');
    assert.equal(r.data.action, 'IN', 'yesterday must have been auto-closed (by the old 23:59 or at the change)');
  });

  test('DST spring-forward: a cutoff inside the gap (02:30) fires at 03:30 CDT', async () => {
    await setCutoff(local(2026, 3, 7, 12, 0), '02:30');
    const e = await newEmp();
    const p = await openAt(e, local(2026, 3, 7, 20, 0));
    srv.setTime(new Date('2026-03-08T08:29:00Z')); // 03:29 CDT
    assert.equal(runAutoClockout(srv.ctx), 0);
    srv.setTime(new Date('2026-03-08T08:30:00Z')); // 03:30 CDT
    assert.equal(runAutoClockout(srv.ctx), 1);
    await relogin();
    assert.equal((await entry(p.entry_id)).clock_out, '2026-03-08T08:30:00.000Z');
    await setCutoff(local(2026, 3, 8, 12, 0), '23:59');
  });

  test('R2-BUG-8: DST fall-back: entry opened 01:45 CDT with cutoff 01:30 skips the 01:30 CST that follows', { todo: 'R2-BUG-8' }, async () => {
    await setCutoff(local(2026, 10, 31, 12, 0), '01:30');
    const e = await newEmp();
    const p = await openAt(e, new Date('2026-11-01T06:45:00Z')); // 01:45 CDT
    srv.setTime(new Date('2026-11-01T07:31:00Z')); // 01:31 CST
    const closed = runAutoClockout(srv.ctx);
    srv.setTime(new Date('2026-11-02T08:00:00Z'));
    runAutoClockout(srv.ctx);
    await setCutoff(local(2026, 11, 2, 12, 0), '23:59');
    assert.equal(closed, 1, `closed at ${(await entry(p.entry_id)).clock_out} instead of 2026-11-01T07:30Z`);
  });
});

describe('entry year bounds', () => {
  let srv, admin, emp;
  before(async () => {
    srv = await startServer({ at: local(2026, 11, 30, 9, 0) });
    admin = await setupAdmin(srv);
    emp = (await admin.post('/api/admin/employees', { first_name: 'Year', last_name: 'Bound' })).data.employee;
  });
  after(() => srv.stop());
  const create = (clock_in, clock_out) => admin.post('/api/admin/entries', { employee_id: emp.id, clock_in, clock_out, reason: 'qa2' });

  test('2000-01-01T00:00Z is accepted, 1999-12-31T23:59:59.999Z is not; expanded years are rejected', async () => {
    assert.equal((await create('2000-01-01T00:00:00.000Z', '2000-01-01T01:00:00.000Z')).status, 201);
    const r = await create('1999-12-31T22:00:00.000Z', '1999-12-31T23:59:59.999Z');
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'INVALID_RANGE');
    for (const v of ['-000001-01-01T00:00:00Z', '+010000-01-01T00:00:00Z', '+275760-09-13T00:00:00Z']) {
      assert.equal((await create(v, null)).data.error, 'INVALID_RANGE', v);
    }
  });

  test('expanded-year notation for a sane year is normalized to a 4-digit ISO string', async () => {
    const r = await create('+002026-11-02T14:00:00.000Z', '+002026-11-02T15:00:00.000Z');
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.entry.clock_in, '2026-11-02T14:00:00.000Z');
  });

  test('PATCH applies the same bounds (clock_out in 2101 / clock_in in 1999)', async () => {
    const id = (await create('2026-11-03T14:00:00.000Z', '2026-11-03T15:00:00.000Z')).data.entry.id;
    assert.equal((await admin.patch(`/api/admin/entries/${id}`, { clock_in: '1999-06-01T00:00:00Z', reason: 'x' })).data.error, 'INVALID_RANGE');
    assert.equal((await admin.patch(`/api/admin/entries/${id}`, { clock_out: '2101-01-01T00:00:00Z', reason: 'x' })).data.error, 'INVALID_RANGE');
  });

  test('R2-BUG-6: non-ISO strings are parsed leniently ("1" → 2001-01-01, "Dec 4" → 2001-12-04)', { todo: 'R2-BUG-6' }, async () => {
    const r1 = await create('1', '2'); // V8: 2001-01-01 → 2001-02-01 local
    const r2 = await create('Dec 4', 'Dec 5');
    assert.equal(r1.status, 400, `"1" → ${r1.status} ${r1.data.entry?.clock_in ?? ''}`);
    assert.equal(r2.status, 400, `"Dec 4" → ${r2.status} ${r2.data.entry?.clock_in ?? ''}`);
  });
});
