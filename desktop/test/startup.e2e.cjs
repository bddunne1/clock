'use strict';
// Desktop e2e, startup part (called from desktop.e2e.cjs): "never fail silently".
// - run from an archive temp folder (Explorer's %TEMP%\Temp1_<zip>.zip\...) -> "install first" dialog
// - required files missing next to the exe -> same dialog
// - server not installed -> error page says so (with the log path)
// The dialog checks spawn the packaged app directly (hard-linked copies of the linux build, TMPDIR
// pointed at the fake temp root) and read its log; the dialog stays up until the test kills the app.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { sleep, waitFor } = require('./helpers.cjs');

const readLog = (userData) => {
  try { return fs.readFileSync(path.join(userData, 'logs', 'app.log'), 'utf8'); } catch { return ''; }
};

/** Start the exe, wait until its log shows the wrong-place dialog, check it waits for the user, kill it. */
async function expectInstallDialog(exe, env, userData, reason) {
  const proc = spawn(exe, ['--no-sandbox', `--user-data-dir=${userData}`], { env, stdio: 'ignore' });
  const exited = new Promise((r) => proc.once('exit', (code) => r(code)));
  try {
    await waitFor(() => /showing dialog: PunchClock needs to be installed first\./.test(readLog(userData)) || proc.exitCode !== null,
      { timeout: 20000, what: 'wrong-place dialog in the log' });
    const log = readLog(userData);
    assert.match(log, new RegExp(`WARN  wrong place \\(${reason}\\)`), log);
    await sleep(1000);
    assert.equal(proc.exitCode, null, 'app waits for the user to close the dialog (not a silent exit)');
    assert.doesNotMatch(readLog(userData), /kiosk window created/, 'no kiosk window behind the dialog');
    return log;
  } finally {
    if (proc.exitCode === null) proc.kill('SIGKILL');
    await exited;
  }
}

/**
 * @param {{ check: Function, appDir: string, exeName: string, env: object, tmp: string,
 *   launch: (args: string[]) => Promise<import('playwright').ElectronApplication>, freePort: Function }} o
 */
async function run({ check, appDir, exeName, env, tmp, launch, freePort }) {
  // Fake temp root next to the build (same filesystem, so `cp -al` hard links instead of copying 270 MB).
  const fakeTemp = path.join(path.dirname(appDir), `.e2e-temp-${process.pid}`);
  fs.rmSync(fakeTemp, { recursive: true, force: true });
  fs.mkdirSync(fakeTemp, { recursive: true });
  const envTemp = { ...env, TMPDIR: fakeTemp };
  try {
    await check('run from inside a zip (%TEMP%\\Temp1_<zip>.zip\\...) -> "install first" dialog, logged', async () => {
      const zipped = path.join(fakeTemp, 'Temp1_PunchClock-0.1.0-win-x64.zip', 'PunchClock-0.1.0', 'app');
      fs.mkdirSync(path.dirname(zipped), { recursive: true });
      execFileSync('cp', ['-al', appDir, zipped]);
      const log = await expectInstallDialog(path.join(zipped, exeName), envTemp, path.join(tmp, 'ud-zip'), 'zip');
      assert.match(log, /zip PunchClock-0\.1\.0-win-x64\.zip/);
      assert.match(log, /INFO  exe .*Temp1_PunchClock-0\.1\.0-win-x64\.zip/);
    });

    await check('app files missing next to the exe -> "install first" dialog, logged', async () => {
      const broken = path.join(fakeTemp, 'broken');
      execFileSync('cp', ['-al', appDir, broken]);
      fs.rmSync(path.join(broken, 'resources.pak'));
      fs.rmSync(path.join(broken, 'chrome_100_percent.pak'));
      const log = await expectInstallDialog(path.join(broken, exeName), envTemp, path.join(tmp, 'ud-missing'), 'missing');
      assert.match(log, /missing resources\.pak, chrome_100_percent\.pak/);
    });
  } finally {
    fs.rmSync(fakeTemp, { recursive: true, force: true });
  }

  await check('server not installed (no service files) -> error page says so, shows the log path, Retry kept', async () => {
    const userData = path.join(tmp, 'ud-noserver');
    const app = await launch([`--port=${await freePort()}`, '--windowed', '--health-timeout=2', `--user-data-dir=${userData}`]);
    try {
      const win = await app.firstWindow();
      await win.waitForSelector('body.error #retry', { timeout: 15000 });
      assert.equal(await win.locator('#title').textContent(), 'The time clock server isn’t installed');
      assert.equal(await win.locator('#text').textContent(), 'The PunchClock server is not installed on this PC. Run PunchClock-Setup.exe to install it.');
      const logFile = path.join(userData, 'logs', 'app.log');
      assert.equal(await win.locator('#log').textContent(), `Details are saved in ${logFile}`);
      assert.ok(await win.locator('#retry').isVisible());
      const log = readLog(userData);
      assert.match(log, /server did not answer within/);
      assert.match(log, /server NOT installed/);
    } finally {
      await app.close();
    }
  });
}

module.exports = { run, readLog };
