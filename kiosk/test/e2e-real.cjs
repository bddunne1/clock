// Kiosk end-to-end check against the REAL backend (node server/src/index.js).
// Run: node kiosk/test/e2e-real.cjs [screenshot-dir]
// Starts the server on a random free port with a fresh temp PUNCHCLOCK_DATA_DIR, seeds it through the
// API (setup + admin employees/settings), drives the kiosk with Playwright, kills and restarts the
// server, then cleans up. Never uses a fixed port (other agents run servers at the same time).
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const REPO = path.resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'punchclock-kiosk-e2e-'));
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'kiosk-real-shots'));
fs.mkdirSync(OUT, { recursive: true });

const MARIA = { first_name: 'Maria', last_name: 'Lopez', badge_id: '0004521987', pin: '1234',
  message: 'Safety training is Thursday at 9 AM.' };
const JAMES = { first_name: 'James', last_name: 'Chen', badge_id: '0007700112' };
const GONE = { first_name: 'Olive', last_name: 'Grant', badge_id: '0003300999', active: false };
const ANNOUNCEMENT = 'Holiday party Friday at 4 PM in the break room.';

let port = 0;
let child = null;
let serverLog = '';
const base = () => `http://127.0.0.1:${port}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function startServer() {
  serverLog += `--- start on port ${port}\n`;
  const proc = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server/src/index.js'], {
    cwd: REPO,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child = proc;
  proc.stdout.on('data', (d) => { serverLog += d; });
  proc.stderr.on('data', (d) => { serverLog += d; });
  const exited = new Promise((r) => proc.once('exit', (code) => r(code)));
  proc.exited = exited;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`server exited (${proc.exitCode})`);
    try {
      const r = await fetch(base() + '/api/health');
      if (r.ok) return proc;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become healthy in 15 s');
}

async function stopServer(signal = 'SIGTERM') {
  const proc = child;
  child = null;
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  proc.kill(signal);
  const t = setTimeout(() => proc.kill('SIGKILL'), 5000);
  await proc.exited;
  clearTimeout(t);
}

// --- tiny API client with a cookie jar -------------------------------------
let cookie = '';
async function api(method, url, body) {
  const res = await fetch(base() + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of set) if (c.startsWith('pc_session=')) cookie = c.split(';')[0];
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${url} ${JSON.stringify(body || '')} -> ${res.status} ${text}`);
  return data;
}

async function seed() {
  assert.deepEqual(await api('GET', '/api/setup/status'), { needs_setup: true });
  await api('POST', '/api/setup', { username: 'owner', password: 'correct horse 42' });
  assert.ok(cookie, 'setup sets pc_session cookie');
  await api('PATCH', '/api/admin/settings', { company_name: 'Acme Plumbing', announcement: ANNOUNCEMENT });
  const ids = {};
  for (const [k, e] of Object.entries({ MARIA, JAMES, GONE })) {
    const r = await api('POST', '/api/admin/employees', e);
    ids[k] = r.employee.id;
    assert.equal(r.employee.badge_id, e.badge_id, `${k} keeps badge on create`);
    assert.equal(r.employee.active, e.active !== false);
  }
  const s = (await api('GET', '/api/admin/settings')).settings;
  assert.equal(s.min_punch_interval_seconds, 60, 'default debounce is 60 s');
  return ids;
}

function cleanup() {
  if (child && child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* best effort */ }
}
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

(async () => {
  const failures = [];
  const check = async (name, fn) => {
    try { await fn(); console.log('ok  ', name); }
    catch (e) { failures.push(name); console.log('FAIL', name, '\n     ', e.message.split('\n').slice(0, 3).join('\n      ')); }
  };

  // Start on a random port; retry if another process grabbed it in between.
  for (let attempt = 0; ; attempt++) {
    port = await freePort();
    try { await startServer(); break; }
    catch (e) { if (attempt >= 3) throw e; }
  }
  const ids = await seed();
  const { REPEAT_BUFFER_MS } = await import('../js/repeat-guard.js');
  let mariaInAt = 0; // when Maria's first badge punch was confirmed

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, hasTouch: true });
  const page = await ctx.newPage();

  // Console hygiene: the only allowed console errors are Chrome's "Failed to load resource" lines for
  // kiosk API calls that are expected to fail (4xx results, server down).
  const consoleErrors = [];
  const fontResponses = [];
  const badStatic = [];
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = (m.location() && m.location().url) || '';
    if (/Failed to load resource/.test(m.text()) && /\/api\/kiosk\/(punch|status)$/.test(url)) return;
    consoleErrors.push(`console: ${m.text()} (${url})`);
  });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/shared/fonts/')) fontResponses.push({ path: u.pathname, status: r.status(), type: r.headers()['content-type'] });
    if (!u.pathname.startsWith('/api/') && r.status() >= 400) badStatic.push(`${r.status()} ${u.pathname}`);
  });
  page.on('requestfailed', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) badStatic.push(`failed ${u.pathname} ${r.failure() && r.failure().errorText}`);
  });

  const punches = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/kiosk/punch')) punches.push(JSON.parse(r.postData())); });
  let lastPunchBody = null; // the server still sends hours_today; the kiosk must not show it (12-23)
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/kiosk/punch') && r.status() === 200) lastPunchBody = await r.json().catch(() => null);
  });
  const noHours = async (what) => {
    assert.equal(await page.locator('#result-detail').isVisible(), false, `no detail line on ${what}`);
    assert.doesNotMatch(await page.locator('#result').innerText(), /hours/i, `no hours on ${what}`);
  };

  const shot = (name) => page.screenshot({ path: path.join(OUT, name + '.png') });
  const title = () => page.locator('#result-title').textContent();
  const detail = () => page.locator('#result-detail').textContent();
  const dismiss = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('#result', { state: 'hidden' }); };
  const waitResult = (kind) => page.waitForSelector(`#result.result-${kind}`, { timeout: 5000 });
  const tapPin = async (pin) => { for (const k of [...pin, 'ok']) await page.locator(`[data-key="${k}"]`).tap(); };
  const scan = async (badge, enter) => { await page.keyboard.type(badge, { delay: 5 }); if (enter) await page.keyboard.press('Enter'); };

  await page.goto(base() + '/');
  await page.waitForFunction(() => document.getElementById('company').textContent.includes('Acme'));

  await check('idle shows company, synced clock, announcement', async () => {
    assert.equal(await page.locator('#announcement').isVisible(), true);
    assert.equal(await page.locator('#announcement-text').textContent(), ANNOUNCEMENT);
    assert.match(await page.locator('#clock-hm').textContent(), /^\d{1,2}:\d{2}$/);
    await shot('real-idle');
  });

  await check('fonts load from /shared on the real server', async () => {
    await page.evaluate(() => document.fonts.ready);
    const ok = await page.evaluate(() => ({
      display: document.fonts.check('800 40px "Big Shoulders"'),
      body: document.fonts.check('400 20px "Atkinson Next"'),
    }));
    assert.deepEqual(ok, { display: true, body: true });
    assert.ok(fontResponses.some((f) => f.path.includes('big-shoulders-display-latin-800')), 'Big Shoulders 800 fetched');
    for (const f of fontResponses) {
      assert.ok([200, 304].includes(f.status), `${f.path} -> ${f.status}`);
      if (f.status === 200) assert.match(f.type || '', /font\/woff2/, `${f.path} content-type`);
    }
    const css = await fetch(base() + '/shared/tokens.css');
    assert.equal(css.status, 200);
  });

  await check('static guard hides kiosk/test and CLAUDE.md', async () => {
    for (const p of ['/test/e2e-real.cjs', '/CLAUDE.md']) {
      assert.equal((await fetch(base() + p)).status, 404, p);
    }
  });

  await check('badge burst + Enter -> Clocked in, message + announcement shown', async () => {
    punches.length = 0;
    await scan(MARIA.badge_id, true);
    await waitResult('in');
    assert.deepEqual(punches, [{ method: 'badge', value: MARIA.badge_id }]);
    assert.equal(await title(), 'Clocked in');
    assert.equal(await page.locator('#result-name').textContent(), 'Maria');
    assert.equal(await page.locator('#result-message').isVisible(), true);
    assert.match(await page.locator('#result-message').textContent(), /Safety training is Thursday/);
    await noHours('clock-in');
    assert.equal(await page.locator('#result-announcement').isVisible(), true);
    assert.match(await page.locator('#result-announcement').textContent(), /Holiday party Friday/);
    mariaInAt = Date.now();
    await shot('real-clocked-in');
  });

  // Reader repeat: the same card arrives again < 1 s later. The kiosk drops it silently (no request),
  // so the server records one punch and the confirmation stays up (no TOO_SOON screen).
  await check('same badge twice within 1 s -> one punch recorded, confirmation stays', async () => {
    await page.waitForTimeout(Math.max(0, mariaInAt + 700 - Date.now()));
    await scan(MARIA.badge_id, true);
    await page.waitForTimeout(600);
    assert.ok(Date.now() - mariaInAt < REPEAT_BUFFER_MS, 'still inside the repeat window');
    assert.deepEqual(punches, [{ method: 'badge', value: MARIA.badge_id }], 'one /api/kiosk/punch request');
    assert.equal(await page.locator('#result').getAttribute('class'), 'result result-in');
    assert.equal(await page.locator('#result').isVisible(), true);
    assert.equal(await title(), 'Clocked in');
    const { entries } = await api('GET', `/api/admin/entries?from=2000-01-01&to=2100-12-31&employee_id=${ids.MARIA}`);
    assert.equal(entries.length, 1, 'one entry on the server');
    assert.equal(entries[0].clock_out, null, 'still clocked in');
    await dismiss();
  });

  await check('badge burst without Enter -> Clocked in (no message)', async () => {
    punches.length = 0;
    await scan(JAMES.badge_id, false);
    await waitResult('in');
    assert.deepEqual(punches, [{ method: 'badge', value: JAMES.badge_id }]);
    assert.equal(await page.locator('#result-name').textContent(), 'James');
    assert.equal(await page.locator('#result-message').isVisible(), false);
    await dismiss();
  });

  // Deliberate re-swipe after the repeat window (still inside the server's 60 s interval)
  // -> the TOO_SOON countdown is useful feedback and must still show.
  await check('same badge again after the repeat window -> TOO_SOON with live countdown', async () => {
    await page.waitForTimeout(Math.max(0, mariaInAt + REPEAT_BUFFER_MS + 500 - Date.now()));
    punches.length = 0;
    await scan(MARIA.badge_id, true);
    await waitResult('error');
    assert.match(await title(), /just clocked in or out/);
    assert.deepEqual(punches, [{ method: 'badge', value: MARIA.badge_id }]);
    const first = Number((await detail()).match(/punch again in (\d+) seconds?/)[1]);
    assert.ok(first > 40 && first <= 60, 'retry_after from server: ' + first);
    await shot('real-too-soon');
    await page.waitForTimeout(2100);
    const later = Number((await detail()).match(/punch again in (\d+) seconds?/)[1]);
    assert.ok(later < first, `countdown ticks (${first} -> ${later})`);
    await dismiss();
  });

  await check('min interval 0 -> same badge -> Clocked out, no hours shown', async () => {
    const r = await api('PATCH', '/api/admin/settings', { min_punch_interval_seconds: 0 });
    assert.equal(r.settings.min_punch_interval_seconds, 0);
    lastPunchBody = null;
    await scan(MARIA.badge_id, true);
    await waitResult('out');
    assert.equal(await title(), 'Clocked out');
    for (let i = 0; i < 50 && !lastPunchBody; i++) await page.waitForTimeout(20); // response handler is async
    assert.equal(lastPunchBody && lastPunchBody.action, 'OUT');
    assert.equal(typeof lastPunchBody.hours_today, 'number', 'API still returns hours_today');
    await noHours('clock-out');
    await shot('real-clocked-out');
    await dismiss();
  });

  await check('PIN via touch keypad -> IN, PIN via keyboard -> OUT', async () => {
    punches.length = 0;
    await tapPin(MARIA.pin);
    await waitResult('in');
    assert.equal(await page.locator('#result-name').textContent(), 'Maria');
    await dismiss();
    await page.keyboard.type(MARIA.pin, { delay: 150 }); // human speed -> PIN digits, not a badge
    await page.keyboard.press('Enter');
    await waitResult('out');
    assert.deepEqual(punches, [{ method: 'pin', value: '1234' }, { method: 'pin', value: '1234' }]);
    await noHours('PIN clock-out');
    await dismiss();
  });

  await check('unknown badge -> UNKNOWN_BADGE', async () => {
    await scan('0009999999', true);
    await waitResult('error');
    assert.match(await title(), /recognize that badge/);
    await shot('real-unknown-badge');
    await dismiss();
  });

  await check('inactive employee -> INACTIVE', async () => {
    await scan(GONE.badge_id, true);
    await waitResult('error');
    assert.match(await title(), /account is turned off/);
    await dismiss();
  });

  await check('wrong PIN x5 -> LOCKED_OUT (correct PIN still locked)', async () => {
    for (let i = 1; i <= 4; i++) {
      await tapPin('9999');
      await waitResult('error');
      assert.match(await title(), /PIN didn[’']t match/, `attempt ${i}`);
      await dismiss();
    }
    await tapPin('9999');
    await waitResult('error');
    assert.match(await title(), /Too many wrong PINs/);
    const s = Number((await detail()).match(/Try again in (\d+) seconds?/)[1]);
    assert.ok(s > 25 && s <= 30, 'lockout countdown ' + s);
    await shot('real-locked-out');
    await dismiss();
    await tapPin(MARIA.pin);
    await waitResult('error');
    assert.match(await title(), /Too many wrong PINs/);
    await dismiss();
  });

  await check('server killed -> punch fails -> Reconnecting overlay', async () => {
    await stopServer('SIGKILL');
    await scan(JAMES.badge_id, true);
    await waitResult('error');
    assert.match(await title(), /Can[’']t reach/);
    await dismiss();
    await page.waitForSelector('#offline', { state: 'visible', timeout: 5000 });
    assert.match(await page.locator('#offline-title').textContent(), /Reconnecting/);
    await shot('real-reconnecting');
  });

  await check('server restarted (same data dir + port) -> recovers, data kept', async () => {
    await startServer();
    await page.waitForSelector('#offline', { state: 'hidden', timeout: 15000 });
    assert.equal(await page.locator('#announcement-text').textContent(), ANNOUNCEMENT);
    punches.length = 0;
    await scan(JAMES.badge_id, true); // James was IN before the crash -> OUT now
    await waitResult('out');
    assert.equal(await page.locator('#result-name').textContent(), 'James');
    await dismiss();
    const emps = (await api('GET', '/api/admin/employees?active=all')).employees;
    assert.equal(emps.find((e) => e.id === ids.JAMES).clocked_in, false);
  });

  await check('no console errors / failed static loads', async () => {
    assert.deepEqual(consoleErrors, []);
    assert.deepEqual(badStatic, []);
  });

  await browser.close();
  await stopServer('SIGTERM');
  console.log(`\nscreenshots: ${OUT}`);
  if (failures.length) {
    console.log('FAILURES:\n  ' + failures.join('\n  '));
    console.log('\n--- server log (tail)\n' + serverLog.split('\n').slice(-30).join('\n'));
    process.exit(1);
  }
  console.log('all passed');
})().catch((e) => {
  console.error(e);
  console.error('\n--- server log (tail)\n' + serverLog.split('\n').slice(-30).join('\n'));
  process.exit(1);
});
