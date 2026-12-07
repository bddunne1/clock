'use strict';
// Kiosk window (splash -> kiosk page, self-healing) and the manager window (/admin/).
const path = require('node:path');
const electron = require('electron');
const { BrowserWindow, session, app } = electron;
const { hardenSession, lockDown, isShortcut } = require('./guards.cjs');
const { waitForHealth } = require('./health.cjs');

const SPLASH = path.join(__dirname, 'splash.html');
const ICON = path.join(__dirname, 'icon.png');
const INK = '#0F1A2B';
const UNRESPONSIVE_RELOAD_MS = 10000;
const isAdminPath = (p) => p === '/admin' || p.startsWith('/admin/');

function webPrefs(dev, partition) {
  return {
    partition, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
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

/**
 * Kiosk window. ctx: { config, openManager, askQuit, state: { allowClose } }.
 * Returns { win, recover } — recover() shows the splash and waits for the server again.
 */
function createKioskWindow(ctx) {
  const { config } = ctx;
  const ses = session.defaultSession;
  hardenSession(ses, config.origin);
  const win = new BrowserWindow({
    title: 'PunchClock', icon: ICON, backgroundColor: INK, autoHideMenuBar: true,
    show: false, width: 1280, height: 800,
    kiosk: !config.windowed, fullscreen: !config.windowed,
    webPreferences: webPrefs(config.dev),
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { win.show(); win.focus(); });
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
    await splash.show(base);
    const tick = setInterval(() => splash.set({ ...base, elapsedS: Math.round((Date.now() - started) / 1000) }), 1000);
    const ok = await waitForHealth({ port: config.port, timeoutMs: config.healthTimeoutMs, signal: ctl.signal });
    clearInterval(tick);
    if (ctl.signal.aborted || win.isDestroyed()) return;
    waitCtl = null;
    if (ok) wc.loadURL(`${config.origin}/`).catch(() => {}); // failures land in did-fail-load
    else splash.set({ ...base, state: 'error' });
  }
  splash.onRetry(() => recover());

  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ABORTED */ || !url.startsWith(config.origin)) return;
    console.error(`[punchclock] kiosk load failed (${code} ${desc}); waiting for the server`);
    setTimeout(() => { if (!win.isDestroyed()) recover(); }, 500);
  });

  // ---- self-healing renderer ----------------------------------------------------------------
  wc.on('render-process-gone', (_e, details) => {
    if (ctx.state.allowClose || win.isDestroyed()) return;
    console.error(`[punchclock] kiosk renderer gone (${details.reason}); reloading`);
    setTimeout(() => { if (!win.isDestroyed()) recover(); }, 1000);
  });
  let hangTimer = null;
  win.on('unresponsive', () => {
    clearTimeout(hangTimer);
    hangTimer = setTimeout(() => {
      if (!win.isDestroyed()) { console.error('[punchclock] kiosk unresponsive; restarting renderer'); wc.forcefullyCrashRenderer(); }
    }, UNRESPONSIVE_RELOAD_MS);
  });
  win.on('responsive', () => clearTimeout(hangTimer));

  return { win, recover };
}

/** Manager window (/admin/): own in-memory session, cleared on close, so every visit needs a login. */
function createManagerWindow(ctx, parent) {
  const { config } = ctx;
  const partition = 'punchclock-manager';
  const ses = session.fromPartition(partition);
  hardenSession(ses, config.origin, {
    onDownload: (item) => {
      item.setSaveDialogOptions({
        title: 'Save export',
        defaultPath: path.join(app.getPath('downloads'), item.getFilename() || 'export.csv'),
        filters: [{ name: 'CSV file', extensions: ['csv'] }, { name: 'All files', extensions: ['*'] }],
      });
    },
  });
  const win = new BrowserWindow({
    title: 'PunchClock Manager', icon: ICON, backgroundColor: INK, autoHideMenuBar: true,
    show: false, width: 1366, height: 860, minWidth: 1024, minHeight: 640,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    webPreferences: webPrefs(config.dev, partition),
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { win.maximize(); win.show(); win.focus(); });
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
  wc.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !url.startsWith(config.origin)) return;
    splash.show({ state: 'error', port: config.port, manager: true });
  });
  splash.onRetry(() => wc.loadURL(adminUrl).catch(() => {}));
  win.on('closed', () => {
    ses.clearStorageData().catch(() => {});
    ses.clearCache().catch(() => {});
    if (parent && !parent.isDestroyed()) parent.focus();
  });
  wc.loadURL(adminUrl).catch(() => {});
  return win;
}

module.exports = { createKioskWindow, createManagerWindow };
