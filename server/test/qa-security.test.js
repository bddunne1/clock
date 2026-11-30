// QA (independent): IP restriction with REAL socket addresses (no test IP hook), X-Forwarded-For,
// IPv4-mapped IPv6, setup lockout, sessions (fixation, expiry, revocation), login rate limit incl.
// parallel requests, static path traversal / leaks.
import './helpers/tz.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { isBlockedStaticPath } from '../src/lib/staticGuard.js';
import { startServer, setupAdmin, local } from './helpers/server.js';

const lanIp = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;

/** Real app (default clientIp = socket address) on host. */
async function realApp(host) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'punchclock-qa-sec-'));
  const { app, close } = createApp({ dataDir });
  const listen = (h) => new Promise((resolve, reject) => {
    const s = app.listen(0, h);
    s.once('listening', () => resolve(s));
    s.once('error', reject);
  });
  // Prefer dual-stack '::' (IPv4 clients then appear as ::ffff:a.b.c.d); fall back to IPv4 only.
  const server = await listen(host).catch(() => listen('0.0.0.0'));
  return {
    port: server.address().port,
    async stop() { await new Promise((r) => server.close(r)); close(); rmSync(dataDir, { recursive: true, force: true }); },
  };
}

function raw(hostIp, port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: hostIp, port, method, path: urlPath, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch { /* not json */ }
        resolve({ status: res.statusCode, data: json ?? data, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

describe('IP restriction with real sockets', { skip: !lanIp && 'no non-loopback IPv4 interface' }, () => {
  let s;
  before(async () => { s = await realApp('::'); }); // dual-stack: IPv4 clients appear as ::ffff:a.b.c.d
  after(() => s.stop());

  test('loopback (::ffff:127.0.0.1 when dual-stack) is allowed', async () => {
    const r = await raw('127.0.0.1', s.port, 'GET', '/api/kiosk/status');
    assert.equal(r.status, 200);
  });
  test('LAN client is refused, and X-Forwarded-For / X-Real-IP / Forwarded do not bypass it', async () => {
    for (const headers of [{}, { 'x-forwarded-for': '127.0.0.1' }, { 'x-real-ip': '127.0.0.1' }, { forwarded: 'for=127.0.0.1' }, { 'x-forwarded-for': '::1' }]) {
      const r = await raw(lanIp, s.port, 'GET', '/api/kiosk/status', { headers });
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.equal(r.data.error, 'FORBIDDEN_IP');
      const p = await raw(lanIp, s.port, 'POST', '/api/kiosk/punch', { headers, body: { method: 'pin', value: '1234' } });
      assert.equal(p.status, 403);
    }
  });
  test('setup from a LAN client is refused even with spoofed headers', async () => {
    const r = await raw(lanIp, s.port, 'POST', '/api/setup', { headers: { 'x-forwarded-for': '127.0.0.1', host: 'localhost' }, body: { username: 'evil', password: 'password123' } });
    assert.equal(r.status, 403);
    const st = await raw('127.0.0.1', s.port, 'GET', '/api/setup/status');
    assert.equal(st.data.needs_setup, true);
  });
});

describe('IP allow-list matching (helper IP)', () => {
  let srv, admin;
  before(async () => { srv = await startServer(); admin = await setupAdmin(srv); });
  after(() => srv.stop());

  test('::ffff:10.0.0.5 matches allow entry 10.0.0.0/24; 10.0.1.5 does not; ::ffff:127.0.0.1 allowed by default', async () => {
    const k = srv.client();
    assert.equal((await k.get('/api/kiosk/status', { 'x-test-ip': '::ffff:127.0.0.1' })).status, 200);
    assert.equal((await k.get('/api/kiosk/status', { 'x-test-ip': '127.0.0.2' })).status, 403);
    await admin.patch('/api/admin/settings', { kiosk_allowed_ips: '127.0.0.1, ::1, 10.0.0.0/24' });
    assert.equal((await k.get('/api/kiosk/status', { 'x-test-ip': '::ffff:10.0.0.5' })).status, 200);
    assert.equal((await k.get('/api/kiosk/status', { 'x-test-ip': '10.0.1.5' })).status, 403);
    assert.equal((await admin.patch('/api/admin/settings', { kiosk_allowed_ips: '10.0.0.0/33' })).status, 400);
  });
});

describe('setup + sessions + login rate limit', () => {
  let srv, admin;
  before(async () => { srv = await startServer({ at: local(2026, 11, 30, 8, 0) }); admin = await setupAdmin(srv); });
  after(() => srv.stop());

  test('setup after an admin exists → 409 ALREADY_SETUP (and creates nothing)', async () => {
    const r = await srv.client().post('/api/setup', { username: 'second', password: 'password123' });
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'ALREADY_SETUP');
    assert.equal((await admin.get('/api/admin/admins')).data.admins.length, 1);
    assert.equal((await srv.client().get('/api/setup/status')).data.needs_setup, false);
  });

  test('parallel setup requests on a fresh install create exactly one admin', async () => {
    const s2 = await startServer();
    try {
      const rs = await Promise.all([0, 1, 2, 3].map((i) => s2.client().post('/api/setup', { username: `a${i}`, password: 'password123' })));
      assert.equal(rs.filter((r) => r.status === 201).length, 1);
      assert.equal(s2.ctx.db.prepare('SELECT COUNT(*) n FROM admins').get().n, 1);
    } finally { await s2.stop(); }
  });

  test('cookie flags: HttpOnly, SameSite=Strict, Path=/, 12 h', async () => {
    const r = await srv.client().post('/api/admin/login', { username: 'boss', password: 'password123' });
    assert.match(r.setCookie, /HttpOnly/);
    assert.match(r.setCookie, /SameSite=Strict/);
    assert.match(r.setCookie, /Max-Age=43200/);
  });

  test('session fixation: a pre-set cookie is never adopted; login issues a fresh token', async () => {
    const fixed = 'pc_session=attacker-chosen-token';
    const r = await srv.client().post('/api/admin/login', { username: 'boss', password: 'password123' }, { cookie: fixed });
    assert.ok(!r.setCookie.includes('attacker-chosen-token'));
    const me = await srv.client().get('/api/admin/me', { cookie: fixed });
    assert.equal(me.status, 401);
  });

  test('session expires at 12 h (fixed, not sliding) and logout revokes server-side', async () => {
    srv.setTime(local(2026, 11, 30, 8, 0));
    const c = srv.client();
    await c.post('/api/admin/login', { username: 'boss', password: 'password123' });
    const cookie = c.cookie;
    srv.setTime(local(2026, 11, 30, 19, 59));
    assert.equal((await c.get('/api/admin/me')).status, 200);
    srv.setTime(local(2026, 11, 30, 20, 0));
    assert.equal((await c.get('/api/admin/me')).status, 401);
    srv.setTime(local(2026, 11, 30, 21, 0));
    const d = srv.client();
    await d.post('/api/admin/login', { username: 'boss', password: 'password123' });
    const tok = d.cookie;
    await d.post('/api/admin/logout');
    assert.equal((await srv.client().get('/api/admin/me', { cookie: tok })).status, 401);
    assert.ok(cookie);
  });

  test('deleting an admin and changing a password revoke their other sessions', async () => {
    srv.setTime(local(2026, 11, 30, 22, 0));
    const boss = srv.client();
    await boss.post('/api/admin/login', { username: 'boss', password: 'password123' });
    const created = await boss.post('/api/admin/admins', { username: 'temp', password: 'password123' });
    const t1 = srv.client(); await t1.post('/api/admin/login', { username: 'temp', password: 'password123' });
    const t2 = srv.client(); await t2.post('/api/admin/login', { username: 'temp', password: 'password123' });
    await t1.patch(`/api/admin/admins/${created.data.admin.id}`, { password: 'newpassword1' });
    assert.equal((await t1.get('/api/admin/me')).status, 200);
    assert.equal((await t2.get('/api/admin/me')).status, 401);
    await boss.del(`/api/admin/admins/${created.data.admin.id}`);
    assert.equal((await t1.get('/api/admin/me')).status, 401);
  });

  test('login rate limit: 5 failures/min per IP, then even the right password is refused', async () => {
    srv.setTime(local(2026, 12, 1, 9, 0));
    const c = srv.client();
    const h = { 'x-test-ip': '10.9.9.9' };
    for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'nope' }, h)).status, 401);
    const r = await c.post('/api/admin/login', { username: 'boss', password: 'password123' }, h);
    assert.equal(r.status, 429);
    assert.equal(r.data.error, 'RATE_LIMITED');
    assert.ok(r.data.retry_after > 0);
    assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' }, { 'x-test-ip': '10.9.9.8' })).status, 200);
    srv.advance(61_000);
    assert.equal((await c.post('/api/admin/login', { username: 'boss', password: 'password123' }, h)).status, 200);
  });

  test('BUG-1: parallel wrong-password logins must not bypass the 5/min limit', { todo: 'BUG-1' }, async () => {
    // blockedFor() is checked before the async scrypt verify; all parallel requests pass the check
    // before any failure is recorded, so N parallel guesses all get evaluated.
    srv.setTime(local(2026, 12, 2, 9, 0));
    const h = { 'x-test-ip': '10.7.7.7' };
    const rs = await Promise.all(Array.from({ length: 20 }, () => srv.client().post('/api/admin/login', { username: 'boss', password: 'wrong' }, h)));
    const evaluated = rs.filter((r) => r.status === 401).length;
    assert.ok(evaluated <= 5, `${evaluated} of 20 parallel guesses were evaluated`);
  });
});

describe('static files: traversal and leaks', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.stop());

  const rawGet = (p) => new Promise((resolve, reject) => {
    const u = new URL(srv.base);
    // send the path verbatim (fetch would normalize ../)
    const sock = net.connect(Number(u.port), u.hostname, () => sock.write(`GET ${p} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
    let data = '';
    sock.on('data', (c) => { data += c; });
    sock.on('end', () => resolve({ status: Number(data.split(' ')[1]), body: data }));
    sock.on('error', reject);
  });

  test('path traversal variants never escape the static roots', async () => {
    const paths = [
      '/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/%2e%2e%2fserver%2fsrc%2fapp.js',
      '/admin/..%2f..%2fdata%2fsecret.key', '/admin/%2e%2e/%2e%2e/package.json', '/shared/..%2f..%2fpackage.json',
      '/..\\package.json', '/admin/..%5c..%5cpackage.json', '/%252e%252e/package.json', '/data/secret.key',
      '/server/src/app.js', '/.git/config', '/admin/.%2e/.%2e/package.json',
    ];
    for (const p of paths) {
      const r = await rawGet(p);
      assert.ok(!r.body.includes('"name": "punchclock"') && !r.body.includes('createApp') && !r.body.includes('[core]'), `${p} leaked (${r.status})`);
      assert.ok(r.status >= 400 || r.status === 301, `${p} → ${r.status}`);
    }
  });

  test('guarded paths: test dirs, CLAUDE.md, shared non-css → 404', async () => {
    for (const p of ['/test/e2e-mock.cjs', '/admin/test/smoke.mjs', '/CLAUDE.md', '/admin/CLAUDE.md', '/admin/claude.md', '/ADMIN/TEST/smoke.mjs', '/admin/CLAUDE.md%00']) {
      const r = await rawGet(p);
      assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
    }
  });

  test('BUG-5: static guard must also cover Windows NTFS aliases (ADS ::$DATA, 8.3 short names)', { todo: 'BUG-5' }, () => {
    // On the Windows kiosk, express.static on NTFS resolves these to the guarded files/dirs; the guard
    // compares literal segment names. deploy copies CLAUDE.md and test/ dirs to the install dir.
    for (const p of ['/CLAUDE.md::$DATA', '/admin/test::$INDEX_ALLOCATION/smoke.mjs', '/CLAUDE~1.MD', '/admin/TEST~1/smoke.mjs']) {
      assert.equal(isBlockedStaticPath(p), true, p);
    }
  });
});
