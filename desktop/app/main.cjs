'use strict';
// PunchClock desktop app: a window shell around the local PunchClock server (kiosk + manager).
// CLI: PunchClock.exe [--port=<n>] [--settings=<install-settings.json>] [--windowed] [--dev]
//                     [--health-timeout=<s>] [--user-data-dir=<dir>] [--version]
// Never fails silently: everything is logged to <userData>\logs\app.log (%APPDATA%\PunchClock\logs)
// and every failure before the kiosk window is up ends in a dialog that names that file.
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');
const { app, Menu, dialog, shell, powerMonitor } = electron;
const { resolveConfig } = require('./config.cjs');
const { createLogger } = require('./log.cjs');
const { detectWrongPlace, createFatalHandler } = require('./startup.cjs');

const exePath = process.execPath;
const config = resolveConfig(process.argv.slice(1), path.dirname(exePath));

function tempDirs() {
  const env = process.env;
  return [env.TEMP, env.TMP, env.TMPDIR, os.tmpdir(), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Temp')].filter(Boolean);
}

/** "Wrong place" dialog (run from a zip / files missing). Resolves when the user closed it. */
async function showWrongPlace(problem, log) {
  log.warn(`wrong place (${problem.reason}): ${problem.reason === 'zip' ? `run from archive temp folder, zip ${problem.zipName || '?'}` : `missing ${problem.missing.join(', ')}`}`);
  log.info(`showing dialog: ${problem.message}`);
  const { response } = await dialog.showMessageBox({
    type: 'warning', title: problem.title, message: problem.message, detail: problem.detail,
    buttons: problem.buttons, defaultId: 0, cancelId: 0, noLink: true,
  });
  log.info(`dialog closed: ${problem.buttons[response] || response}`);
  if (response !== 1) return;
  try {
    if (problem.reason === 'zip') {
      const downloads = app.getPath('downloads');
      const zip = problem.zipName && path.join(downloads, problem.zipName);
      if (zip && require('node:fs').existsSync(zip)) shell.showItemInFolder(zip);
      else await shell.openPath(downloads);
    } else {
      await shell.openPath(problem.exeDir);
    }
  } catch (err) {
    log.warn('could not open the folder:', err);
  }
}

function main() {
  if (config.version) {
    process.stdout.write(`PunchClock ${app.getVersion()} (Electron ${process.versions.electron})\n`);
    app.exit(0);
    return;
  }
  if (config.userDataDir) app.setPath('userData', config.userDataDir);
  app.setName('PunchClock');

  const log = createLogger(path.join(app.getPath('userData'), 'logs', 'app.log'));
  let started = false; // true once the kiosk window is visible
  const fatal = createFatalHandler({
    log, logPath: log.file, isStarted: () => started,
    showErrorBox: (t, m) => dialog.showErrorBox(t, m),
    exit: (code) => app.exit(code),
  });
  process.on('uncaughtException', (err) => fatal('uncaughtException', err));
  process.on('unhandledRejection', (err) => fatal('unhandledRejection', err));

  log.info(`---- PunchClock ${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform} ${os.release()}) pid ${process.pid}`);
  log.info(`exe ${exePath}`);
  log.info(`args ${JSON.stringify(process.argv.slice(1))}`);
  log.info(`server ${config.origin} (port from ${config.portSource}); userData ${app.getPath('userData')}`);

  if (process.platform === 'win32') app.setAppUserModelId('PunchClock');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.commandLine.appendSwitch('disable-pinch');
  Menu.setApplicationMenu(null);

  app.on('render-process-gone', (_e, wc, d) => log.error(`renderer gone (${d.reason}, exit ${d.exitCode}) ${wc.getURL().split('?')[0]}`));
  app.on('child-process-gone', (_e, d) => log.error(`child process gone: ${d.type} ${d.reason} (exit ${d.exitCode})${d.name ? ` ${d.name}` : ''}`));
  app.on('before-quit', () => log.info('quitting'));

  app.whenReady().then(async () => {
    // 1. Wrong place (inside a zip / files missing): explain and stop, before anything else.
    const problem = detectWrongPlace({ exePath, platform: process.platform, tempDirs: tempDirs(), logPath: log.file });
    if (problem) {
      await showWrongPlace(problem, log);
      app.exit(0);
      return;
    }
    // 2. Second launch (e.g. the shortcut clicked again): the running app shows its window; this one exits.
    if (!app.requestSingleInstanceLock()) {
      log.info('PunchClock is already running: asked it to show its window; this launch exits');
      app.exit(0);
      return;
    }
    // 3. The kiosk.
    startKiosk(log, () => { started = true; });
  }).catch((err) => fatal('startup', err));
}

function startKiosk(log, onShown) {
  const { guardAllWebContents } = require('./guards.cjs');
  const { createKioskWindow, createManagerWindow } = require('./windows.cjs');
  const state = { allowClose: false };
  let kiosk = null;
  let manager = null;
  let asking = false;

  const ctx = {
    config,
    state,
    log,
    onShown,
    openManager() {
      if (manager && !manager.isDestroyed()) { manager.show(); manager.focus(); return; }
      manager = createManagerWindow(ctx, kiosk && kiosk.win);
      manager.on('closed', () => { manager = null; });
    },
    async askQuit(win) {
      if (asking) return;
      asking = true;
      try {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', buttons: ['Yes', 'No'], defaultId: 1, cancelId: 1, noLink: true,
          title: 'PunchClock', message: 'Close PunchClock?',
          detail: 'Staff can’t clock in or out until PunchClock is opened again.',
        });
        log.info(`close asked: ${response === 0 ? 'Yes' : 'No'}`);
        if (response === 0) quit();
      } finally {
        asking = false;
      }
    },
  };

  function quit() {
    state.allowClose = true;
    app.quit();
  }

  function openKiosk() {
    kiosk = createKioskWindow(ctx);
    // Windows sign-out / shutdown must not be blocked by the kiosk close guard.
    for (const ev of ['query-session-end', 'session-end']) {
      kiosk.win.on(ev, () => { log.info(`windows ${ev}`); state.allowClose = true; });
    }
    kiosk.recover();
  }

  // Another launch: bring the kiosk to the front, re-creating / showing it if it is gone or hidden.
  app.on('second-instance', () => {
    const w = kiosk && kiosk.win;
    if (!w || w.isDestroyed()) {
      log.warn('second launch: no kiosk window, creating it');
      openKiosk();
      return;
    }
    log.info(`second launch: focusing the kiosk window (visible: ${w.isVisible()})`);
    if (w.isMinimized()) w.restore();
    if (!w.isVisible()) w.show();
    w.focus();
  });
  app.on('before-quit', () => { state.allowClose = true; }); // app.quit() (and taskkill) must close the kiosk
  app.on('window-all-closed', () => app.quit());
  guardAllWebContents();
  powerMonitor.on('shutdown', () => { log.info('windows shutdown'); quit(); });
  openKiosk();
}

main();
