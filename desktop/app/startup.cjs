'use strict';
// Startup checks and user-facing messages: "wrong place" (run from inside a zip / files missing),
// "server not installed" vs "server not running", and the fatal-error handler.
// Pure functions with injected fs/dialog helpers: no Electron imports (unit-testable with plain node).
const fs = require('node:fs');
const path = require('node:path');

const INSTALL_HINT = 'Close this window and double-click PunchClock-Setup.exe '
  + '(or Extract All the zip, then run deploy\\windows\\install.cmd).';

/** path.win32 for Windows-style paths (C:\..., \\server\...), else path.posix. */
const pathFor = (p) => (/^[a-zA-Z]:[\\/]|^\\\\/.test(p) ? path.win32 : path.posix);
const segments = (p) => p.split(/[\\/]+/).filter(Boolean);

// Folders that archive tools extract a double-clicked file into:
// Explorer "Temp1_<name>.zip", any "*.zip" folder, 7-Zip "7zO<hex>", WinRAR "Rar$EX<..>".
const ARCHIVE_SEGMENT = [/\.zip$/i, /^7zO[0-9A-F]+$/i, /^Rar\$[A-Z]{2}[0-9a-z.]+$/i];

/**
 * Is `exePath` inside a temp folder that an archive tool extracted it to?
 * @param {string} exePath full path of PunchClock.exe
 * @param {string[]} tempDirs %TEMP%, %TMP%, os.tmpdir(), ... (8.3 short names are covered by the
 *   generic "...\AppData\Local\Temp\" / "\Windows\Temp\" match below)
 * @returns {null | { archive: string, zipName: string | null }}
 */
function zipTempInfo(exePath, tempDirs = []) {
  if (!exePath) return null;
  const P = pathFor(exePath);
  const win = P === path.win32;
  const norm = (p) => {
    const n = P.normalize(p).replace(/[\\/]+$/, '');
    return win ? n.toLowerCase() : n;
  };
  const exe = norm(exePath);
  const segs = segments(exe);
  const inTemp = tempDirs.filter(Boolean).some((t) => exe.startsWith(norm(t) + P.sep))
    || (win && /(^|\\)(appdata\\local\\temp|windows\\temp)\\/.test(exe));
  if (!inTemp) return null;
  const original = segments(P.normalize(exePath));
  const idx = segs.slice(0, -1).findIndex((s) => ARCHIVE_SEGMENT.some((re) => re.test(s)));
  if (idx < 0) return null;
  const archive = original[idx];
  const zip = /\.zip$/i.test(archive) ? archive.replace(/^Temp\d+_/i, '') : null;
  return { archive, zipName: zip };
}

/** Files that must sit next to PunchClock.exe (the Electron runtime + our app.asar). */
function requiredFiles(platform) {
  const common = ['resources/app.asar', 'resources.pak', 'chrome_100_percent.pak', 'icudtl.dat',
    'v8_context_snapshot.bin', 'locales/en-US.pak'];
  if (platform === 'win32') return [...common, 'ffmpeg.dll', 'd3dcompiler_47.dll'];
  if (platform === 'linux') return [...common, 'libffmpeg.so'];
  return common;
}

/** Relative paths of required files missing from `exeDir`. */
function missingAppFiles(exeDir, platform, exists = fs.existsSync) {
  const P = pathFor(exeDir);
  return requiredFiles(platform).filter((f) => !exists(P.join(exeDir, ...f.split('/'))));
}

/**
 * Wrong-place check, run before anything else. Returns null when all is fine, else the dialog to show.
 * @param {{ exePath: string, platform: string, tempDirs: string[], exists?: (p: string) => boolean, logPath?: string }} o
 */
function detectWrongPlace({ exePath, platform, tempDirs, exists = fs.existsSync, logPath }) {
  const P = pathFor(exePath);
  const exeDir = P.dirname(exePath);
  const tail = logPath ? `\n\nDetails are saved in:\n${logPath}` : '';
  const zip = zipTempInfo(exePath, tempDirs);
  if (zip) {
    return {
      reason: 'zip', zipName: zip.zipName, exeDir,
      title: 'PunchClock', message: 'PunchClock needs to be installed first.',
      detail: `PunchClock was started from inside a zip file${zip.zipName ? ` (${zip.zipName})` : ''}, which doesn’t work.\n\n${INSTALL_HINT}${tail}`,
      buttons: ['OK', 'Open Downloads folder'],
    };
  }
  const missing = missingAppFiles(exeDir, platform, exists);
  if (missing.length) {
    return {
      reason: 'missing', missing, exeDir,
      title: 'PunchClock', message: 'PunchClock needs to be installed first.',
      detail: `Some PunchClock files are missing next to PunchClock.exe (${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', …' : ''}).\n\n${INSTALL_HINT}${tail}`,
      buttons: ['OK', 'Open folder'],
    };
  }
  return null;
}

/**
 * Is the PunchClock server installed on this PC? Cheap file checks around the app folder:
 * <install>\service\install-settings.json or <install>\service\PunchClockService.exe (written by the
 * installer), or a readable --settings file. A bare PunchClockServer.exe next to app\ is just the
 * extracted release folder, not an installation.
 * @param {{ appDir: string, settingsFile?: string | null, exists?: (p: string) => boolean }} o
 */
function detectServerInstall({ appDir, settingsFile = null, exists = fs.existsSync }) {
  const P = pathFor(appDir);
  const roots = [P.dirname(appDir), appDir];
  const evidence = [];
  if (settingsFile && exists(settingsFile)) evidence.push(settingsFile);
  for (const root of roots) {
    for (const f of [P.join(root, 'service', 'install-settings.json'), P.join(root, 'service', 'PunchClockService.exe')]) {
      if (exists(f)) evidence.push(f);
    }
  }
  return { installed: evidence.length > 0, evidence };
}

/**
 * Error page state when the server can't be reached.
 * @param {{ installed: boolean, port: number, manager?: boolean, logPath?: string }} o
 */
function serverErrorState({ installed, port, manager = false, logPath = '' }) {
  const base = { state: 'error', port, manager, kind: installed ? 'not-running' : 'not-installed', log: logPath ? `Details are saved in ${logPath}` : '' };
  if (!installed) {
    return {
      ...base,
      title: 'The time clock server isn’t installed',
      text: 'The PunchClock server is not installed on this PC. Run PunchClock-Setup.exe to install it.',
      hint: 'Already installed it? Restart the PC, then press Try again.',
    };
  }
  return {
    ...base,
    title: 'Can’t reach the time clock server',
    text: manager
      ? 'The manager pages couldn’t be loaded because the PunchClock server on this PC isn’t answering.'
      : `PunchClock couldn’t connect to the server on this PC (port ${port}). It may still be starting, or the PunchClock service is stopped.`,
    hint: 'If this keeps happening, restart the PC or ask your manager to check the PunchClock service.',
  };
}

/**
 * Handler for uncaughtException / unhandledRejection / startup failures: log, then tell the user
 * (error box with the log path) and quit. A rejection after the first window is shown is only logged
 * (e.g. a failed page load: the app heals itself).
 * @param {{ log: object, showErrorBox: (t: string, m: string) => void, exit: (code: number) => void,
 *   logPath: string, isStarted: () => boolean }} deps
 */
function createFatalHandler({ log, showErrorBox, exit, logPath, isStarted }) {
  let handled = false;
  return (kind, err) => {
    try { log.error(`${kind}:`, err); } catch { /* ignore */ }
    if (kind === 'unhandledRejection' && isStarted()) return 'logged';
    if (handled) return 'ignored';
    handled = true;
    const what = isStarted() ? 'PunchClock ran into a problem and has to close.' : 'PunchClock couldn’t start.';
    const msg = err && err.message ? err.message : String(err);
    try {
      showErrorBox('PunchClock', `${what}\n\n${msg}\n\nPlease open PunchClock again. If this keeps happening, give this file to whoever looks after this PC:\n${logPath}`);
    } catch { /* ignore */ }
    exit(1);
    return 'exit';
  };
}

module.exports = {
  zipTempInfo, requiredFiles, missingAppFiles, detectWrongPlace, detectServerInstall, serverErrorState,
  createFatalHandler, INSTALL_HINT,
};
