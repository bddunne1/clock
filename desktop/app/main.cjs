'use strict';
// PunchClock desktop app: a window shell around the local PunchClock server (kiosk + manager).
// CLI: PunchClock.exe [--port=<n>] [--settings=<install-settings.json>] [--windowed] [--dev]
//                     [--health-timeout=<s>] [--user-data-dir=<dir>] [--version]
const path = require('node:path');
const electron = require('electron');
const { app, Menu, powerMonitor } = electron;
const { resolveConfig } = require('./config.cjs');
const { guardAllWebContents } = require('./guards.cjs');
const { createKioskWindow, createManagerWindow } = require('./windows.cjs');

const config = resolveConfig(process.argv.slice(1), path.dirname(process.execPath));

function main() {
  if (config.version) {
    process.stdout.write(`PunchClock ${app.getVersion()} (Electron ${process.versions.electron})\n`);
    app.exit(0);
    return;
  }
  if (config.userDataDir) app.setPath('userData', config.userDataDir);
  app.setName('PunchClock');
  if (process.platform === 'win32') app.setAppUserModelId('PunchClock');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.commandLine.appendSwitch('disable-pinch');
  Menu.setApplicationMenu(null);

  // Second launch (e.g. the autostart shortcut clicked again): focus the running kiosk and exit.
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return;
  }

  const state = { allowClose: false };
  let kiosk = null;
  let manager = null;
  let asking = false;

  const ctx = {
    config,
    state,
    openManager() {
      if (manager && !manager.isDestroyed()) { manager.show(); manager.focus(); return; }
      manager = createManagerWindow(ctx, kiosk && kiosk.win);
      manager.on('closed', () => { manager = null; });
    },
    async askQuit(win) {
      if (asking) return;
      asking = true;
      try {
        const { response } = await electron.dialog.showMessageBox(win, {
          type: 'question', buttons: ['Yes', 'No'], defaultId: 1, cancelId: 1, noLink: true,
          title: 'PunchClock', message: 'Close PunchClock?',
          detail: 'Staff can’t clock in or out until PunchClock is opened again.',
        });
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

  app.on('second-instance', () => {
    const w = kiosk && kiosk.win;
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  });
  app.on('before-quit', () => { state.allowClose = true; });
  app.on('window-all-closed', () => app.quit());
  guardAllWebContents();

  app.whenReady().then(() => {
    console.log(`[punchclock] ${app.getVersion()} server ${config.origin} (port from ${config.portSource})`);
    kiosk = createKioskWindow(ctx);
    // Windows sign-out / shutdown must not be blocked by the kiosk close guard.
    for (const ev of ['query-session-end', 'session-end']) kiosk.win.on(ev, () => { state.allowClose = true; });
    powerMonitor.on('shutdown', () => quit());
    kiosk.recover();
  });
}

main();
