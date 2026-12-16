'use strict';
// Kiosk window (splash -> kiosk page, self-healing) and the manager window (/admin/).
const path = require('node:path');
const electron = require('electron');
const { BrowserWindow, session, app } = electron;
const { hardenSession, lockDown, isShortcut } = require('./guards.cjs');
const { waitForHealth } = require('./health.cjs');
const { detectServerInstall, serverErrorState } = require('./startup.cjs');
const { saveDialogOptions } = require('./downloads.cjs');
const { attachPrintPreview, PRELOAD: PRINT_PRELOAD } = require('./print.cjs');

const SPLASH = path.join(__dirname, 'splash.html');
const ICON = path.join(__dirname, 'icon.png');
const INK = '#0F1A2B';
const UNRESPONSIVE_RELOAD_MS = 10000;
const SHOW_FALLBACK_MS = 5000; // show the window even if ready-to-show never fires (never stay invisible)
const isAdminPath = (p) => p === '/admin' || p.startsWith('/admin/');

function webPrefs(dev, partition, preload) {
  return {
    partition, preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
    devTools: dev, spellcheck: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required',
  };
}

/** Show the splash page in `win` (state: wait|error) and update it from the main process. */
function splashController(win) {
  const set = (state) => win.webContents
    .executeJavaScript(`window.splash && window.splash.set(${JSON.stringify(state)})`, false)
    .catch(() => {});
  const show = (state) => win.loadFile(SPLASH, { query: { state: JSON.stringify(state) } }).catch(() => {});
  const onRetry = (fn) => win.webContents.on('did-navigate-in-page', (_e, url) => {
    if (url.startsWith('file:') && /#retry-/.test(url)) fn();
  });
  return { set, show, onRetry };
}

/** Error page state for "server not reachable": not installed vs not running (cheap file checks). */
function serverError(ctx, manager = false) {
  const { config, log } = ctx;
  const install = detectServerInstall({ appDir: path.dirname(process.execPath), settingsFile: config.settingsFile });
  log.warn(`server ${install.installed ? 'installed' : 'NOT installed'}${install.evidence.length ? ` (${install.evidence.join(', ')})` : ''}`);
  return serverErrorState({ installed: install.installed, port: config.port, manager, logPath: log.file });
}

/** Never leave a window invisible: show it after SHOW_FALLBACK_MS if ready-to-show didn't. */
function showSoon(win, log, name, after) {
  const timer = setTimeout(() => {
    if (win.isDestroyed() || win.isVisible()) return;
    log.warn(`${name} window: ready-to-show not fired after ${SHOW_FALLBACK_MS} ms; showing it anyway`);
    win.show();
  }, SHOW_FALLBACK_MS);
  win.once('ready-to-show', () => { clearTimeout(timer); after(); });
  win.once('show', () => log.info(`${name} window shown`));
  win.on('closed', () => { clearTimeout(timer); log.info(`${name} window closed`); });
}

/**
 * Kiosk window. ctx: { config, log, onShown, openManager, askQuit, state: { allowClose } }.
 * Returns { win, recover } — recover() shows the splash and waits for the server again.
 */
function createKioskWindow(ctx) {
  const { config, log } = ctx;
  const ses = session.defaultSession;
  hardenSession(ses, config.origin);
  const win = new BrowserWindow({
    title: 'PunchClock', icon: ICON, backgroundColor: INK, autoHideMenuBar: true,
    show: false, width: 1280, height: 800,
    kiosk: !config.windowed, fullscreen: !config.windowed,
    webPreferences: webPrefs(config.dev),
  });
  win.setMenuBarVisibility(false);
  log.info(`kiosk window created (${config.windowed ? 'windowed' : 'kiosk mode'})`);
  showSoon(win, log, 'kiosk', () => { win.show(); win.focus(); });
  win.once('show', () => ctx.onShown && ctx.onShown());
  const wc = win.webContents;
  const splash = splashController(win);

  lockDown(wc, {
    origin: config.origin, dev: config.dev,
    // The kiosk's gear link (/admin/) opens the manager window instead of leaving the punch screen.
    onNavigate: (url) => (isAdminPath(url.pathname) ? (ctx.openManager(), 'block') : 'allow'),
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.alt && input.key === 'F4') event.preventDefault();
    else if (isShortcut(input, 'm')) { event.preventDefault(); ctx.openManager(); }
    else if (isShortcut(input, 'q')) { event.preventDefault(); ctx.askQuit(win); }
  });
  win.on('close', (e) => { if (!ctx.state.allowClose) e.preventDefault(); });

  // ---- splash / health wait --------------------------------------------------------------
  let waitCtl = null;
  async function recover() {
    if (waitCtl) waitCtl.abort();
    const ctl = new AbortController();
    waitCtl = ctl;
    const started = Date.now();
    const base = { state: 'wait', port: config.port, timeoutS: Math.round(config.healthTimeoutMs / 1000) };
    log.info(`waiting for ${config.origin}/api/health (up to ${base.timeoutS} s)`);
    await splash.show(base);
    const tick = setInterval(() => splash.set({ ...base, elapsedS: Math.round((Date.now() - started) / 1000) }), 1000);
    const ok = await waitForHealth({ port: config.port, timeoutMs: config.healthTimeoutMs, signal: ctl.signal });
    clearInterval(tick);
    if (ctl.signal.aborted || win.isDestroyed()) return;
    waitCtl = null;
    const took = ((Date.now() - started) / 1000).toFixed(1);
    if (ok) {
      log.info(`server healthy after ${took} s; loading the kiosk`);
      wc.loadURL(`${config.origin}/`).catch(() => {}); // failures land in did-fail-load
    } else {
      log.warn(`server did not answer within ${took} s; showing the error page`);
      splash.set(serverError(ctx));
    }
  }
  splash.onRetry(() => { log.info('Try again pressed'); recover(); });
  wc.on('did-finish-load', () => {
    const url = wc.getURL();
    if (url.startsWith(config.origin)) log.info(`kiosk loaded ${url}`);
  });

  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ABORTED */ || !url.startsWith(config.origin)) return;
    log.warn(`kiosk load failed (${code} ${desc}); waiting for the server`);
    setTimeout(() => { if (!win.isDestroyed()) recover(); }, 500);
  });

  // ---- self-healing renderer ----------------------------------------------------------------
  wc.on('render-process-gone', (_e, details) => {
    if (ctx.state.allowClose || win.isDestroyed()) return;
    log.error(`kiosk renderer gone (${details.reason}); reloading`);
    setTimeout(() => { if (!win.isDestroyed()) recover(); }, 1000);
  });
  let hangTimer = null;
  win.on('unresponsive', () => {
    log.warn('kiosk unresponsive');
    clearTimeout(hangTimer);
    hangTimer = setTimeout(() => {
      if (!win.isDestroyed()) { log.error('kiosk still unresponsive; restarting renderer'); wc.forcefullyCrashRenderer(); }
    }, UNRESPONSIVE_RELOAD_MS);
  });
  win.on('responsive', () => { if (hangTimer) log.info('kiosk responsive again'); clearTimeout(hangTimer); hangTimer = null; });

  return { win, recover };
}

/** Manager window (/admin/): own in-memory session, cleared on close, so every visit needs a login. */
function createManagerWindow(ctx, parent) {
  const { config, log } = ctx;
  log.info('manager window opened');
  const partition = 'punchclock-manager';
  const ses = session.fromPartition(partition);
  hardenSession(ses, config.origin, {
    onDownload: (item) => {
      log.info(`manager download: ${item.getFilename()}`);
      item.setSaveDialogOptions(saveDialogOptions(item.getFilename(), app.getPath('downloads')));
    },
  });
  const win = new BrowserWindow({
    title: 'PunchClock Manager', icon: ICON, backgroundColor: INK, autoHideMenuBar: true,
    show: false, width: 1366, height: 860, minWidth: 1024, minHeight: 640,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    // Print preload: window.print() -> PunchClock print preview (print.cjs). Manager window only.
    webPreferences: webPrefs(config.dev, partition, PRINT_PRELOAD),
  });
  win.setMenuBarVisibility(false);
  showSoon(win, log, 'manager', () => { win.maximize(); win.show(); win.focus(); });
  const wc = win.webContents;
  const splash = splashController(win);
  const adminUrl = `${config.origin}/admin/`;

  lockDown(wc, {
    origin: config.origin, dev: config.dev,
    // Admin "Log out" on this PC goes to "/" (the kiosk): close the manager window instead.
    onNavigate: (url) => {
      if (isAdminPath(url.pathname) || url.pathname.startsWith('/api/')) return 'allow';
      setImmediate(() => { if (!win.isDestroyed()) win.close(); });
      return 'block';
    },
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  wc.on('before-input-event', (event, input) => {
    if (isShortcut(input, 'q')) { event.preventDefault(); ctx.askQuit(win); }
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !url.startsWith(config.origin)) return;
    log.warn(`manager load failed (${code} ${desc})`);
    splash.show(serverError(ctx, true));
  });
  splash.onRetry(() => wc.loadURL(adminUrl).catch(() => {}));
  attachPrintPreview(win, ctx);
  win.on('closed', () => {
    ses.clearStorageData().catch(() => {});
    ses.clearCache().catch(() => {});
    if (parent && !parent.isDestroyed()) parent.focus();
  });
  wc.loadURL(adminUrl).catch(() => {});
  return win;
}

module.exports = { createKioskWindow, createManagerWindow };
