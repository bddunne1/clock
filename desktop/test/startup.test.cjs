'use strict';
// Unit tests for the desktop app's startup checks (no Electron needed): run-from-zip detection,
// missing files, server not installed vs not running, fatal handler.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  zipTempInfo, missingAppFiles, requiredFiles, detectWrongPlace, detectServerInstall, serverErrorState, createFatalHandler,
} = require('../app/startup.cjs');

const TEMP = 'C:\\Users\\Bob\\AppData\\Local\\Temp';

test('zip temp: Explorer "Temp1_<zip>.zip" (whole tree or exe only)', () => {
  const exe = `${TEMP}\\Temp1_PunchClock-0.1.0-win-x64.zip\\PunchClock-0.1.0\\app\\PunchClock.exe`;
  assert.deepEqual(zipTempInfo(exe, [TEMP]), { archive: 'Temp1_PunchClock-0.1.0-win-x64.zip', zipName: 'PunchClock-0.1.0-win-x64.zip' });
  assert.equal(zipTempInfo(`${TEMP}\\Temp2_release.zip\\PunchClock.exe`, [TEMP]).zipName, 'release.zip');
  assert.ok(zipTempInfo(exe.toLowerCase(), [TEMP]), 'case-insensitive');
  assert.ok(zipTempInfo(exe.replace(/\\/g, '/'), [TEMP]), 'forward slashes');
});

test('zip temp: 8.3 short %TEMP%, other temp dirs, 7-Zip and WinRAR folders', () => {
  const exe = `${TEMP}\\Temp1_x.zip\\app\\PunchClock.exe`;
  assert.ok(zipTempInfo(exe, ['C:\\Users\\BOBSMI~1\\AppData\\Local\\Temp']), 'generic AppData\\Local\\Temp match');
  assert.ok(zipTempInfo(exe, []));
  assert.ok(zipTempInfo('C:\\Windows\\Temp\\Temp1_x.zip\\PunchClock.exe', []));
  assert.ok(zipTempInfo('D:\\tmp\\Temp1_x.zip\\PunchClock.exe', ['D:\\tmp\\']), 'custom TEMP, trailing slash');
  assert.equal(zipTempInfo(`${TEMP}\\7zO8C2A1B3D\\PunchClock.exe`, [TEMP]).zipName, null);
  assert.ok(zipTempInfo(`${TEMP}\\Rar$EXa1234.5678\\app\\PunchClock.exe`, [TEMP]));
  assert.ok(zipTempInfo('/tmp/Temp1_x.zip/app/PunchClock', ['/tmp']), 'posix (tests)');
});

test('zip temp: installed / extracted copies are fine', () => {
  for (const exe of [
    'C:\\Program Files\\PunchClock\\app\\PunchClock.exe',
    'C:\\Users\\Bob\\Downloads\\PunchClock-0.1.0-win-x64\\app\\PunchClock.exe', // "Extract All"
    'C:\\Users\\Bob\\Downloads\\PunchClock.zip\\app\\PunchClock.exe', // folder named .zip, not in temp
    `${TEMP}\\PunchClockSetup\\app\\PunchClock.exe`, // temp, but no archive folder
    `${TEMP}\\Temp1_x.zip`, // the archive segment must be a folder above the exe
    '/tmp/punchclock/app/PunchClock',
  ]) assert.equal(zipTempInfo(exe, [TEMP, '/tmp']), null, exe);
});

test('missing files next to the exe (Windows + linux lists)', () => {
  const dir = 'C:\\Program Files\\PunchClock\\app';
  const all = new Set(requiredFiles('win32').map((f) => `${dir}\\${f.replace(/\//g, '\\')}`));
  assert.deepEqual(missingAppFiles(dir, 'win32', (p) => all.has(p)), []);
  assert.deepEqual(missingAppFiles(dir, 'win32', () => false), requiredFiles('win32'));
  assert.ok(requiredFiles('win32').includes('resources/app.asar') && requiredFiles('win32').includes('ffmpeg.dll'));
  // Real folder: only the exe was extracted.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'punchclock-startup-'));
  fs.writeFileSync(path.join(tmp, 'PunchClock'), '');
  assert.ok(missingAppFiles(tmp, 'linux').includes('resources/app.asar'));
});

test('detectWrongPlace: zip first, then missing files, else null; dialog names setup + log', () => {
  const log = 'C:\\Users\\Bob\\AppData\\Roaming\\PunchClock\\logs\\app.log';
  const zip = detectWrongPlace({ exePath: `${TEMP}\\Temp1_pc.zip\\app\\PunchClock.exe`, platform: 'win32', tempDirs: [TEMP], exists: () => true, logPath: log });
  assert.equal(zip.reason, 'zip');
  assert.equal(zip.message, 'PunchClock needs to be installed first.');
  assert.match(zip.detail, /PunchClock-Setup\.exe/);
  assert.match(zip.detail, /Extract All the zip, then run deploy\\windows\\install\.cmd/);
  assert.ok(zip.detail.includes(log));
  assert.deepEqual(zip.buttons, ['OK', 'Open Downloads folder']);
  const exe = 'C:\\PunchClock\\app\\PunchClock.exe';
  const missing = detectWrongPlace({ exePath: exe, platform: 'win32', tempDirs: [TEMP], exists: (p) => !p.endsWith('app.asar') });
  assert.equal(missing.reason, 'missing');
  assert.deepEqual(missing.missing, ['resources/app.asar']);
  assert.equal(missing.exeDir, 'C:\\PunchClock\\app');
  assert.deepEqual(missing.buttons, ['OK', 'Open folder']);
  assert.equal(detectWrongPlace({ exePath: exe, platform: 'win32', tempDirs: [TEMP], exists: () => true }), null);
});

test('server installed? service files around the app folder, or --settings', () => {
  const set = (...files) => (p) => files.includes(p);
  const app = 'C:\\Program Files\\PunchClock\\app';
  assert.equal(detectServerInstall({ appDir: app, exists: set('C:\\Program Files\\PunchClock\\service\\install-settings.json') }).installed, true);
  assert.equal(detectServerInstall({ appDir: app, exists: set('C:\\Program Files\\PunchClock\\service\\PunchClockService.exe') }).installed, true);
  assert.equal(detectServerInstall({ appDir: app, settingsFile: 'D:\\s.json', exists: set('D:\\s.json') }).installed, true);
  // Extracted release folder: PunchClockServer.exe next to app\, but no service\ -> not installed.
  assert.equal(detectServerInstall({ appDir: app, exists: set('C:\\Program Files\\PunchClock\\PunchClockServer.exe') }).installed, false);
  assert.equal(detectServerInstall({ appDir: app, settingsFile: 'D:\\gone.json', exists: () => false }).installed, false);
});

test('error page: not installed vs not running (kiosk + manager), log path shown', () => {
  const log = 'C:\\x\\app.log';
  const ni = serverErrorState({ installed: false, port: 8080, logPath: log });
  assert.equal(ni.kind, 'not-installed');
  assert.equal(ni.text, 'The PunchClock server is not installed on this PC. Run PunchClock-Setup.exe to install it.');
  assert.equal(ni.log, `Details are saved in ${log}`);
  const nr = serverErrorState({ installed: true, port: 8099, logPath: log });
  assert.equal(nr.kind, 'not-running');
  assert.equal(nr.title, 'Can’t reach the time clock server');
  assert.match(nr.text, /port 8099/);
  assert.match(nr.hint, /PunchClock service/);
  assert.match(serverErrorState({ installed: true, port: 1, manager: true }).text, /manager pages/);
  assert.equal(serverErrorState({ installed: true, port: 1 }).log, '');
});

test('fatal handler: error box with log path + exit; later rejections only logged', () => {
  const calls = [];
  let started = false;
  const fatal = createFatalHandler({
    log: { error: (...a) => calls.push(['log', a[0]]) }, logPath: 'C:\\x\\app.log', isStarted: () => started,
    showErrorBox: (t, m) => calls.push(['box', m]), exit: (c) => calls.push(['exit', c]),
  });
  assert.equal(fatal('unhandledRejection', new Error('boom')), 'exit');
  assert.match(calls[1][1], /couldn’t start\.\n\nboom/);
  assert.match(calls[1][1], /C:\\x\\app\.log/);
  assert.deepEqual(calls[2], ['exit', 1]);
  assert.equal(fatal('uncaughtException', new Error('again')), 'ignored', 'one box only');
  started = true;
  const fatal2 = createFatalHandler({ log: { error() {} }, logPath: 'L', isStarted: () => true, showErrorBox: () => calls.push('box2'), exit() {} });
  assert.equal(fatal2('unhandledRejection', 'x'), 'logged');
  assert.equal(fatal2('uncaughtException', new Error('late')), 'exit');
  assert.ok(calls.includes('box2'));
});
