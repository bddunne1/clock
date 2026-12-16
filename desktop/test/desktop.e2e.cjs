'use strict';
// Desktop app e2e: drives the packaged linux build (dist/desktop/PunchClock-linux-x64) with Playwright's
// _electron against a real server. Run via `npm run test:desktop` (builds first, runs under xvfb-run).
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { REPO, sleep, freePort, waitFor, Server, seed } = require('./helpers.cjs');
const packaged = require('./packaged.cjs');
const startup = require('./startup.e2e.cjs');
const printPreview = require('./print.e2e.cjs');

const APP_DIR = path.join(REPO, 'dist', 'desktop', 'PunchClock-linux-x64');
const EXE = path.join(APP_DIR, 'PunchClock');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'punchclock-desktop-e2e-'));
const DATA = path.join(TMP, 'data');
const MARIA = { first_name: 'Maria', last_name: 'Lopez', badge_id: '0004521987', pin: '1234' };

// Electron must not inherit this shell's Node options or proxy settings.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NODE_OPTIONS|https?_proxy|all_proxy|no_proxy)$/i.test(k)));
const servers = [];
let electronApp = null;

function cleanup() {
  for (const s of servers) s.kill();
  try { electronApp && electronApp.process().kill('SIGKILL'); } catch { /* gone */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort */ }
}
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

const launch = (args) => _electron.launch({ executablePath: EXE, args: ['--no-sandbox', ...args], env: ENV, timeout: 30000 });
const windows = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({
  id: w.id, title: w.getTitle(), url: w.webContents.getURL(), kiosk: w.isKiosk(), fullScreen: w.isFullScreen(),
  menuBar: w.isMenuBarVisible(), visible: w.isVisible(), bounds: w.getBounds(), devTools: w.webContents.isDevToolsOpened(),
})));
// Native key event into a window (fires before-input-event, unlike Playwright's CDP keyboard).
const press = (app, key, modifiers = [], id = null) => app.evaluate(({ BrowserWindow }, [k, mods, winId]) => {
  const w = winId ? BrowserWindow.fromId(winId) : BrowserWindow.getAllWindows().find((x) => !x.getParentWindow());
  w.webContents.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: mods });
  w.webContents.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: mods });
}, [key, modifiers, id]);
const pageAt = (app, prefix) => waitFor(() => app.windows().find((p) => p.url().startsWith(prefix)), { what: `window at ${prefix}` });

(async () => {
  assert.ok(fs.existsSync(EXE), `${EXE} missing: run npm run build:desktop -- --target linux-x64`);
  const failures = [];
  const check = async (name, fn) => {
    try { await fn(); console.log('ok  ', name); } catch (e) {
      failures.push(name);
      console.log('FAIL', name, '\n     ', String(e.message).split('\n').slice(0, 4).join('\n      '));
    }
  };

  await check('packaged resources', () => packaged.check(APP_DIR, REPO));
  await check('--version prints the app version and exits 0', () => {
    const r = spawnSync(EXE, ['--version', '--no-sandbox'], { env: ENV, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    const { version } = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
    assert.match(r.stdout, new RegExp(`^PunchClock ${version.replace(/\./g, '\\.')} \\(Electron \\d+\\.`));
  });

  // ---- Run A: kiosk mode, port from --settings, server starts after the app ----------------------
  const portA = await freePort();
  const serverA = new Server(portA, DATA);
  servers.push(serverA);
  const originA = serverA.base;
  const settings = path.join(TMP, 'install-settings.json');
  fs.writeFileSync(settings, `﻿${JSON.stringify({ DataDir: DATA, Port: portA, Firewall: true })}`);
  const userData = path.join(TMP, 'userdata');
  const argsA = [`--settings=${settings}`, `--user-data-dir=${userData}`];
  electronApp = await launch(argsA);
  const app = electronApp;
  let kiosk = await app.firstWindow();

  await check('splash shown while the server is down', async () => {
    await waitFor(() => kiosk.url().includes('splash.html'), { what: 'splash url' });
    await kiosk.waitForSelector('#title:text("Starting PunchClock")', { timeout: 10000 });
    await sleep(3000); // server still down: the app keeps waiting
    assert.match(kiosk.url(), /splash\.html/);
    assert.match(await kiosk.locator('#elapsed').textContent(), /Connecting… \d+ s/);
    assert.equal(await kiosk.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(15, 26, 43)', 'splash CSS loaded');
  });

  await serverA.start();
  await seed(originA, MARIA);

  await check('kiosk loads once the server is up (port from --settings)', async () => {
    await waitFor(() => kiosk.url() === `${originA}/`, { timeout: 20000, what: 'kiosk url' });
    await kiosk.waitForFunction(() => document.getElementById('company').textContent.includes('Acme'), null, { timeout: 15000 });
  });

  await check('kiosk window: kiosk + fullscreen, no menu, no devtools, title PunchClock', async () => {
    const [w] = await windows(app);
    assert.equal(w.kiosk, true);
    assert.equal(w.fullScreen, true);
    assert.equal(w.menuBar, false);
    assert.equal(w.devTools, false);
    assert.equal(w.title, 'PunchClock');
    // (Window geometry is not checked: bare xvfb has no window manager to apply fullscreen sizing.)
    assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()), null);
    await press(app, 'F12');
    await press(app, 'I', ['control', 'shift']);
    await sleep(500);
    assert.equal((await windows(app))[0].devTools, false);
  });

  await check('external navigation and requests are blocked', async () => {
    await kiosk.evaluate(() => { location.href = 'https://example.com/'; });
    await sleep(800);
    await kiosk.evaluate(() => { const a = document.createElement('a'); a.href = 'http://example.org/x'; document.body.append(a); a.click(); a.remove(); });
    await sleep(800);
    assert.equal(kiosk.url(), `${originA}/`);
    assert.equal(await kiosk.evaluate(() => fetch('http://example.com/').then(() => 'loaded', () => 'blocked')), 'blocked');
    assert.equal(await kiosk.evaluate(() => document.getElementById('company').textContent.includes('Acme')), true);
    // A blocked navigation leaves Playwright waiting for it; a same-origin reload clears that.
    await kiosk.evaluate(() => location.reload());
    await kiosk.waitForFunction(() => document.getElementById('company').textContent.includes('Acme'), null, { timeout: 15000 });
  });

  await check('window.open is denied', async () => {
    assert.equal(await kiosk.evaluate(() => String(window.open('/admin/'))), 'null');
    assert.equal(await kiosk.evaluate(() => String(window.open('https://example.com/'))), 'null');
    await sleep(300);
    assert.equal((await windows(app)).length, 1);
  });

  await check('zoom keys and permissions are disabled', async () => {
    await press(app, '=', ['control']);
    await press(app, '-', ['control']);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()), 1);
    const perm = await kiosk.evaluate(() => navigator.permissions.query({ name: 'notifications' }).then((p) => p.state, (e) => e.message));
    assert.notEqual(perm, 'granted');
  });

  await check('Ctrl+Shift+M opens the manager window at /admin/; closing it returns to the kiosk', async () => {
    await press(app, 'M', ['control', 'shift']);
    const mgr = await pageAt(app, `${originA}/admin/`);
    await mgr.waitForLoadState('domcontentloaded');
    const ws = await windows(app);
    assert.equal(ws.length, 2);
    const m = ws.find((w) => w.url.includes('/admin/'));
    assert.equal(m.title, 'PunchClock Manager');
    assert.equal(m.kiosk, false);
    assert.equal(m.menuBar, false);
    await mgr.waitForFunction(() => location.hash === '#/login', null, { timeout: 10000 });
    await press(app, 'M', ['control', 'shift']); // second press focuses, no second window
    await sleep(300);
    assert.equal((await windows(app)).length, 2);
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).close(), m.id);
    await waitFor(async () => (await windows(app)).length === 1, { what: 'manager closed' });
  });

  await check('manager: Excel download allowed (Save dialog path, .xlsx), own session cleared on close', async () => {
    await press(app, 'M', ['control', 'shift']);
    const mgr = await pageAt(app, `${originA}/admin/`);
    await mgr.waitForFunction(() => location.hash === '#/login', null, { timeout: 10000 });
    const login = await mgr.evaluate(() => fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: 'correct horse 42' }) }).then((r) => r.status));
    assert.equal(login, 200);
    const dir = path.join(TMP, 'saved');
    fs.mkdirSync(dir, { recursive: true });
    // Stand-in for the user accepting the Save dialog's suggested name (runs after the app's own will-download handler).
    await app.evaluate(({ session }, folder) => new Promise((resolve) => {
      globalThis.__dl = new Promise((done) => session.fromPartition('punchclock-manager').once('will-download', (_e, item) => {
        const opts = item.getSaveDialogOptions();
        const file = `${folder}/${opts.defaultPath.split(/[\\/]/).pop()}`;
        item.setSavePath(file);
        item.once('done', (_ev, st) => done({ st, file, opts, url: item.getURL() }));
      }));
      resolve();
    }), dir);
    // The real Export page button (admin downloadFile: fetch -> blob: URL -> <a download>).
    await mgr.evaluate(() => { location.hash = '#/exports'; });
    const btn = mgr.locator('a.btn-primary:has-text("Download Excel")');
    await btn.waitFor({ timeout: 10000 });
    await mgr.waitForFunction(() => /timesheet\.xlsx\?start=/.test(document.querySelector('a.btn-primary[download]')?.href || ''), null, { timeout: 10000 });
    await btn.evaluate((a) => a.click());
    const dl = await app.evaluate(() => globalThis.__dl);
    assert.equal(dl.st, 'completed');
    assert.match(dl.url, /^blob:http:\/\/127\.0\.0\.1:\d+\//);
    assert.equal(dl.opts.title, 'Save export');
    assert.match(path.basename(dl.file), /^timesheet-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.xlsx$/);
    assert.deepEqual(dl.opts.filters[0], { name: 'Excel workbook', extensions: ['xlsx'] });
    assert.equal(fs.readFileSync(dl.file).subarray(0, 2).toString('latin1'), 'PK');
    const cookies = () => app.evaluate(({ session }) => session.fromPartition('punchclock-manager').cookies.get({}).then((c) => c.length));
    assert.ok(await cookies() > 0, 'manager has a session cookie');
    assert.equal(await app.evaluate(({ session }) => session.defaultSession.cookies.get({}).then((c) => c.length)), 0, 'kiosk session has no admin cookie');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getParentWindow()).close());
    await waitFor(async () => (await windows(app)).length === 1 && (await cookies()) === 0, { what: 'manager closed + cookies cleared' });
  });

  await check('kiosk gear link opens the manager; admin logout (navigate to /) closes it', async () => {
    // DOM click (Playwright's click() would wait for the navigation the app cancels).
    await kiosk.evaluate(() => document.getElementById('admin-link').click());
    const mgr = await pageAt(app, `${originA}/admin/`);
    assert.equal(kiosk.url(), `${originA}/`, 'kiosk stays on the punch screen');
    await mgr.evaluate(() => { location.href = '/'; });
    await waitFor(async () => (await windows(app)).length === 1, { what: 'manager closed after logout' });
    assert.equal((await windows(app))[0].url, `${originA}/`);
    await kiosk.evaluate(() => location.reload()); // clear Playwright's pending (cancelled) navigation
    await kiosk.waitForFunction(() => document.getElementById('company').textContent.includes('Acme'), null, { timeout: 15000 });
  });

  await check('Alt+F4 and window.close() cannot close the kiosk window', async () => {
    await press(app, 'F4', ['alt']);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await sleep(800);
    assert.equal((await windows(app)).length, 1);
    assert.equal(app.process().exitCode, null);
  });

  await check('single instance: a second launch exits; the first shows its window even if it was hidden', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
    assert.equal((await windows(app))[0].visible, false);
    const second = spawn(EXE, ['--no-sandbox', ...argsA], { env: ENV, stdio: 'ignore' });
    const code = await Promise.race([new Promise((r) => second.once('exit', (c) => r(c))), sleep(20000).then(() => 'timeout')]);
    if (code === 'timeout') second.kill('SIGKILL');
    assert.equal(code, 0);
    assert.equal((await windows(app)).length, 1);
    assert.equal(app.process().exitCode, null);
    await waitFor(async () => (await windows(app))[0].visible, { timeout: 5000, what: 'kiosk window shown again' });
    assert.match(startup.readLog(userData), /second launch: focusing the kiosk window \(visible: false\)/);
  });

  await check('punch flow inside the app: badge scan -> Clocked in', async () => {
    await kiosk.keyboard.type(MARIA.badge_id, { delay: 5 });
    await kiosk.keyboard.press('Enter');
    await kiosk.waitForSelector('#result.result-in', { timeout: 8000 });
    assert.match(await kiosk.locator('#result-title').textContent(), /in/i);
    await kiosk.keyboard.press('Escape');
    await kiosk.waitForSelector('#result', { state: 'hidden' });
  });

  await check('renderer gone -> kiosk reloads by itself (via splash/health)', async () => {
    // A real forcefullyCrashRenderer() trips an internal Playwright assertion, so emit the event the
    // crash produces; the app's handler (recover: splash -> health -> kiosk) runs for real.
    await app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      globalThis.__navs = [];
      wc.on('did-navigate', (_e, url) => globalThis.__navs.push(url.split('?')[0]));
      wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    });
    await waitFor(async () => (await app.evaluate(() => globalThis.__navs)).length >= 2, { timeout: 15000, what: 'splash then kiosk' });
    const navs = await app.evaluate(() => globalThis.__navs);
    assert.match(navs[0], /splash\.html$/);
    assert.equal(navs[1], `${originA}/`);
    await waitFor(async () => {
      const p = app.windows().find((x) => x.url() === `${originA}/`);
      return p && (await p.evaluate(() => document.getElementById('company').textContent.includes('Acme')).catch(() => false)) && (kiosk = p);
    }, { timeout: 20000, what: 'kiosk reloaded after crash' });
  });

  await check('server stopped -> kiosk shows Reconnecting, app keeps running; back when the server returns', async () => {
    await serverA.stop();
    await kiosk.keyboard.type(MARIA.badge_id, { delay: 5 });
    await kiosk.keyboard.press('Enter');
    await waitFor(async () => {
      if (await kiosk.locator('#offline').isVisible()) return true;
      if (await kiosk.locator('#result').isVisible()) await kiosk.keyboard.press('Escape');
      return false;
    }, { timeout: 20000, what: 'Reconnecting overlay' });
    assert.match(await kiosk.locator('#offline-title').textContent(), /Reconnecting/);
    await sleep(2000);
    assert.equal(app.process().exitCode, null);
    assert.equal(kiosk.url(), `${originA}/`, 'stays on the kiosk page (its own overlay)');
    await serverA.start();
    await kiosk.waitForSelector('#offline', { state: 'hidden', timeout: 15000 });
  });

  await check('Ctrl+Shift+Q asks "Close PunchClock?": No keeps it, Yes quits', async () => {
    await app.evaluate(({ dialog }) => {
      globalThis.__asked = [];
      dialog.showMessageBox = async (_w, opts) => { globalThis.__asked.push(opts.message); return { response: 1 }; };
    });
    await press(app, 'Q', ['control', 'shift']);
    await waitFor(() => app.evaluate(() => globalThis.__asked.length === 1), { what: 'quit dialog' });
    assert.deepEqual(await app.evaluate(() => globalThis.__asked), ['Close PunchClock?']);
    await sleep(500);
    assert.equal(app.process().exitCode, null);
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
    const closed = new Promise((r) => app.once('close', r));
    await press(app, 'Q', ['control', 'shift']);
    await Promise.race([closed, sleep(15000).then(() => { throw new Error('app did not quit'); })]);
    electronApp = null;
  });
  await serverA.stop();

  await check('app.log: version, exe, args, port source, health wait, window events, renderer crash', async () => {
    const log = startup.readLog(userData);
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const { version } = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
    for (const re of [
      new RegExp(`INFO  ---- PunchClock ${esc(version)} \\(Electron `),
      new RegExp(`INFO  exe ${esc(EXE)}\n`),
      /INFO  args \[.*--settings=/,
      new RegExp(`port from ${esc(settings)}`),
      /INFO  waiting for http:\/\/127\.0\.0\.1:\d+\/api\/health/,
      /INFO  server healthy after [\d.]+ s/,
      /INFO  kiosk window created \(kiosk mode\)/, /INFO  kiosk window shown/,
      /INFO  manager window opened/, /INFO  manager window closed/,
      /ERROR kiosk renderer gone \(crashed\)/, /INFO  close asked: No/, /INFO  close asked: Yes/, /INFO  quitting/,
    ]) assert.match(log, re);
    assert.match(fs.readdirSync(path.join(userData, 'logs')).join(','), /^app\.log$/);
  });

  // ---- Run B: --windowed, --port beats --settings, health timeout -> error page -> Retry ----------
  const portB = await freePort();
  const serverB = new Server(portB, DATA);
  servers.push(serverB);
  electronApp = await launch([`--port=${portB}`, `--settings=${settings}`, '--windowed', '--health-timeout=3', `--user-data-dir=${userData}`]);
  const appB = electronApp;
  const win = await appB.firstWindow();

  await check('--windowed: normal window, not kiosk/fullscreen', async () => {
    const [w] = await windows(appB);
    assert.equal(w.kiosk, false);
    assert.equal(w.fullScreen, false);
  });

  await check('server never answers -> friendly error with Try again; Retry loads the kiosk (--port wins)', async () => {
    await win.waitForSelector('body.error #retry', { timeout: 15000 });
    assert.match(await win.locator('#title').textContent(), /Can’t reach the time clock server/);
    assert.match(await win.locator('#text').textContent(), new RegExp(`port ${portB}`));
    assert.equal(await win.locator('#log').textContent(), `Details are saved in ${path.join(userData, 'logs', 'app.log')}`);
    await serverB.start();
    await win.locator('#retry').click();
    await waitFor(() => win.url() === `${serverB.base}/`, { timeout: 20000, what: 'kiosk after retry' });
    await win.waitForFunction(() => document.getElementById('company').textContent.includes('Acme'), null, { timeout: 15000 });
  });
  await check('manager at 2560x1440 (admin CSS zoom): no horizontal scroll', async () => {
    await press(appB, 'M', ['control', 'shift']);
    const mgr = await pageAt(appB, `${serverB.base}/admin/`);
    await mgr.waitForFunction(() => location.hash === '#/login', null, { timeout: 10000 });
    const login = await mgr.evaluate(() => fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: 'correct horse 42' }) }).then((r) => r.status));
    assert.equal(login, 200);
    await appB.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getParentWindow());
      w.unmaximize();
      w.setBounds({ x: 0, y: 0, width: 2560, height: 1440 });
    });
    await mgr.waitForFunction(() => window.innerWidth >= 2400, null, { timeout: 10000 });
    for (const route of ['#/timesheets', '#/exports', '#/employees']) {
      await mgr.evaluate((r) => { location.hash = r; }, route);
      await mgr.waitForFunction(() => document.querySelector('h1') && !document.querySelector('.loading'), null, { timeout: 10000 });
      await sleep(300);
      const m = await mgr.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
        zoom: getComputedStyle(document.body).zoom }));
      assert.ok(m.sw <= m.cw, `${route}: scrollWidth ${m.sw} > clientWidth ${m.cw} (zoom ${m.zoom})`);
      assert.notEqual(m.zoom, '1', `${route}: large-screen zoom not applied`);
    }
  });
  // Manager print preview (window.print / Ctrl+P -> PDF preview window), on the logged-in manager above.
  await printPreview.run({ check, app: appB, mgr: await pageAt(appB, `${serverB.base}/admin/`), kiosk: win, tmp: TMP,
    log: () => startup.readLog(userData) });
  await appB.close();
  electronApp = null;
  await serverB.stop();

  // ---- Startup: run from a zip / files missing -> dialog; server not installed -> error page ----------
  await startup.run({ check, appDir: APP_DIR, exeName: path.basename(EXE), env: ENV, tmp: TMP, launch, freePort });

  console.log(failures.length ? `\n${failures.length} desktop check(s) FAILED` : '\nall desktop checks passed');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error('desktop e2e crashed:', e);
  for (const s of servers) if (s.log) console.error(`--- server log (port ${s.port})\n${s.log.slice(-2000)}`);
  process.exit(1);
});
