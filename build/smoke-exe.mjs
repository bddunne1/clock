#!/usr/bin/env node
// Smoke test of the REAL single executable (linux-x64 build of the same code as PunchClockServer.exe).
//   npm run test:exe            (builds dist/punchclock-server first when missing or older than the sources)
//   npm run test:exe -- --rebuild
// Copies the binary to a temp folder, runs it with a temp data dir on a random port and checks:
// health, startup banner, kiosk/admin/shared static files (+ content types), blocked paths, extracted web
// folder, db quick-check / admins / backup-dir, reset-admin (also with the default <exe dir>/data), --version,
// Excel timesheet export (old CSV exports 404) and a clean exit 0 on SIGINT.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildExe } from './build-exe.mjs';
import { unzip } from '../server/test/helpers/xlsx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'dist/punchclock-server');
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
let passed = 0;
const ok = (name) => {
  passed++;
  console.log(`ok ${passed} - ${name}`);
};

function newestSource(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestSource(p) : statSync(p).mtimeMs);
  }
  return t;
}

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

function runCli(exe, args, env) {
  const r = spawnSync(exe, args, { env, encoding: 'utf8', timeout: 30_000, cwd: tmpdir() });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

async function main() {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    console.log(`# skipped: the exe smoke test runs on linux-x64 (this is ${process.platform}-${process.arch})`);
    return;
  }
  const sources = Math.max(...['server/src', 'kiosk', 'admin', 'shared', 'build'].map((d) => newestSource(path.join(ROOT, d))),
    statSync(path.join(ROOT, 'package.json')).mtimeMs);
  if (process.argv.includes('--rebuild') || !existsSync(BIN) || statSync(BIN).mtimeMs < sources) {
    console.log('# building dist/punchclock-server (linux-x64)');
    await buildExe({ target: 'linux-x64', out: 'dist' });
  }

  const tmp = mkdtempSync(path.join(tmpdir(), 'punchclock-exe-'));
  const exe = path.join(tmp, 'app', 'punchclock-server');
  const dataDir = path.join(tmp, 'data');
  let child;
  try {
    mkdirSync(path.dirname(exe), { recursive: true });
    copyFileSync(BIN, exe);
    const port = await freePort();
    const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: dataDir };

    const help = runCli(exe, ['--help'], env);
    assert.equal(help.code, 0);
    assert.match(help.out, /^Usage: PunchClockServer \[command\]/);
    ok('--help names PunchClockServer');

    const v = runCli(exe, ['--version'], env);
    assert.equal(v.code, 0);
    assert.equal(v.out.trim(), VERSION);
    ok(`--version prints ${VERSION}`);

    child = spawn(exe, [], { env, cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));

    const base = `http://127.0.0.1:${port}`;
    let health;
    for (let i = 0; i < 150 && !health; i++) {
      health = await fetch(`${base}/api/health`).then((r) => r.json()).catch(() => null);
      if (!health) await new Promise((r) => setTimeout(r, 100));
    }
    assert.deepEqual(health, { ok: true, version: VERSION }, `server did not start: ${stdout}${stderr}`);
    ok('GET /api/health');

    for (let i = 0; i < 50 && !/listening on /.test(stdout); i++) await new Promise((r) => setTimeout(r, 100));
    const open = `http://127.0.0.1:${port}`;
    assert.ok(stdout.includes(`[punchclock] v${VERSION} running. Open ${open}/ (kiosk) or ${open}/admin/ (admin)  (data: ${dataDir})\n`), stdout);
    assert.ok(stdout.includes(`[punchclock] listening on 127.0.0.1:${port}\n`), stdout);
    ok('startup banner on stdout (kiosk/admin URLs + bind address)');

    const statics = [
      ['/', 'kiosk/index.html', 'text/html'],
      ['/admin/', 'admin/index.html', 'text/html'],
      ['/kiosk.css', 'kiosk/kiosk.css', 'text/css'],
      ['/js/main.js', 'kiosk/js/main.js', 'text/javascript'],
      ['/admin/js/api.js', 'admin/js/api.js', 'text/javascript'],
      ['/shared/tokens.css', 'shared/tokens.css', 'text/css'],
    ];
    for (const [url, file, type] of statics) {
      const res = await fetch(base + url);
      assert.equal(res.status, 200, url);
      assert.ok(res.headers.get('content-type').startsWith(type), `${url}: ${res.headers.get('content-type')}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(path.join(ROOT, file)), `${url} body`);
      ok(`GET ${url} 200 ${type}`);
    }
    const font = readdirSync(path.join(ROOT, 'shared/fonts')).find((f) => f.endsWith('.woff2'));
    const fr = await fetch(`${base}/shared/fonts/${font}`);
    assert.equal(fr.status, 200);
    assert.equal(fr.headers.get('content-type'), 'font/woff2');
    ok('GET /shared/fonts/*.woff2 200 font/woff2');

    for (const url of ['/admin/CLAUDE.md', '/CLAUDE.md', '/test/e2e-mock.cjs', '/admin/test/smoke.mjs', '/punchclock.db', '/shared/fonts', '/x::$DATA']) {
      const r = await fetch(base + url);
      assert.equal(r.status, 404, url);
    }
    ok('blocked static paths 404');

    const apps = readdirSync(path.join(dataDir, 'app'));
    assert.equal(apps.length, 1);
    assert.match(apps[0], new RegExp(`^${VERSION.replace(/\./g, '\\.')}-[0-9a-f]{12}$`));
    assert.ok(existsSync(path.join(dataDir, 'app', apps[0], 'kiosk/index.html')));
    assert.ok(!existsSync(path.join(dataDir, 'app', apps[0], 'kiosk/CLAUDE.md')));
    ok(`web files extracted to data/app/${apps[0]}`);

    const db = path.join(dataDir, 'punchclock.db');
    const qc = runCli(exe, ['db', 'quick-check', db], env);
    assert.deepEqual([qc.code, qc.out.trim()], [0, 'ok|3'], qc.err);
    ok('db quick-check → ok|3');

    const ra = runCli(exe, ['reset-admin', 'smoke', 'smoke-pass-123'], env);
    assert.equal(ra.code, 0, ra.err);
    assert.match(ra.out, /Admin "smoke" created/);
    const ad = runCli(exe, ['db', 'admins', db], env);
    assert.deepEqual([ad.code, ad.out], [0, 'smoke\n']);
    const bd = runCli(exe, ['db', 'backup-dir', db], env);
    assert.deepEqual([bd.code, bd.out], [0, '']);
    const bad = runCli(exe, ['db', 'quick-check', path.join(tmp, 'missing.db')], env);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /not found/);
    ok('reset-admin + db admins / backup-dir / missing file exit 1');

    const login = await fetch(`${base}/api/admin/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'smoke', password: 'smoke-pass-123' }),
    });
    assert.equal(login.status, 200, await login.clone().text());
    ok('running server accepts the reset admin login');

    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    const xr = await fetch(`${base}/api/admin/export/timesheet.xlsx?start=2026-11-29&end=2026-12-05`, { headers: { cookie } });
    assert.equal(xr.status, 200, await xr.clone().text());
    assert.equal(xr.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(xr.headers.get('content-disposition') || '', /attachment; filename="timesheet-2026-11-29-to-2026-12-05\.xlsx"/);
    const xlsx = Buffer.from(await xr.arrayBuffer());
    assert.equal(xlsx.subarray(0, 2).toString('latin1'), 'PK');
    const parts = unzip(xlsx);
    assert.ok(parts.has('xl/worksheets/sheet1.xml'), [...parts.keys()].join(', '));
    assert.match(parts.get('xl/worksheets/sheet1.xml').toString('utf8'), /<sheetData>/);
    ok('GET /api/admin/export/timesheet.xlsx 200, valid xlsx zip with sheet1.xml');
    for (const url of ['/api/admin/export/payroll.csv', '/api/admin/export/punches.csv']) {
      const r = await fetch(`${base}${url}?start=2026-11-29&end=2026-12-05`, { headers: { cookie } });
      assert.equal(r.status, 404, url);
    }
    ok('old CSV exports (payroll.csv, punches.csv) 404');
    const patch = (backup_dir) => fetch(`${base}/api/admin/settings`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ backup_dir }),
    });
    for (const dir of [path.join(dataDir, 'app'), path.join(dataDir, 'app', apps[0], 'kiosk'), path.dirname(exe)]) {
      const r = await patch(dir);
      assert.equal(r.status, 400, `backup_dir ${dir} should be refused`);
    }
    const okDir = path.join(tmp, 'backups-ok');
    mkdirSync(okDir);
    assert.equal((await patch(okDir)).status, 200);
    const bd2 = runCli(exe, ['db', 'backup-dir', db], env);
    assert.deepEqual([bd2.code, bd2.out], [0, `${okDir}\n`]);
    ok('backup_dir refused in extracted web folder / exe folder; db backup-dir prints the saved one');

    const noEnv = { ...process.env };
    delete noEnv.PUNCHCLOCK_DATA_DIR;
    const rd = runCli(exe, ['reset-admin', 'local', 'local-pass-123'], noEnv);
    assert.equal(rd.code, 0, rd.err);
    assert.ok(existsSync(path.join(tmp, 'app', 'data', 'punchclock.db')), 'default data dir = <exe dir>/data');
    ok('default data dir is <exe folder>/data');

    child.kill('SIGINT');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    const exit = await exited;
    clearTimeout(timer);
    assert.deepEqual(exit, { code: 0, signal: null }, stdout + stderr);
    assert.match(stdout, /SIGINT received, shutting down/);
    assert.doesNotMatch(stderr, /ExperimentalWarning|Warning:/, stderr);
    child = null;
    ok('SIGINT → clean exit 0, no warnings on stderr');
    console.log(`# exe smoke test: ${passed} passed`);
  } finally {
    if (child) child.kill('SIGKILL');
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`not ok - ${err.stack || err.message}`);
  process.exit(1);
});
