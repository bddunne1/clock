'use strict';
// Static checks of a packaged desktop build (linux test build, plus the Windows build if present).
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function check(appDir, repo) {
  const asar = await import('@electron/asar');
  const { version } = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  const res = path.join(appDir, 'resources');
  assert.deepEqual(fs.readdirSync(res), ['app.asar'], 'only app.asar in resources (no default_app.asar)');
  const archive = path.join(res, 'app.asar');
  const files = asar.listPackage(archive).map((f) => f.replace(/\\/g, '/'));
  for (const f of ['/package.json', '/main.cjs', '/config.cjs', '/guards.cjs', '/health.cjs', '/windows.cjs', '/log.cjs', '/startup.cjs', '/downloads.cjs', '/print.cjs', '/print-helpers.cjs', '/print-preload.cjs', '/preview.html', '/preview.js', '/preview.css', '/splash.html', '/splash.js', '/splash.css', '/icon.png']) {
    assert.ok(files.includes(f), `app.asar contains ${f}`);
  }
  assert.ok(!files.some((f) => /node_modules|sqlite|server/.test(f)), 'no server code / node_modules in app.asar');
  const pkg = JSON.parse(asar.extractFile(archive, 'package.json').toString());
  assert.deepEqual([pkg.productName, pkg.version, pkg.main], ['PunchClock', version, 'main.cjs']);
  assert.ok(fs.readdirSync(path.join(appDir, 'locales')).length <= 3, 'locales trimmed');

  const winDir = path.join(path.dirname(appDir), 'PunchClock-win32-x64');
  const exe = path.join(winDir, 'PunchClock.exe');
  if (fs.existsSync(exe)) {
    const ResEdit = await import('resedit');
    const bin = ResEdit.NtExecutable.from(fs.readFileSync(exe));
    const entries = ResEdit.NtExecutableResource.from(bin).entries;
    const [vi] = ResEdit.Resource.VersionInfo.fromEntries(entries);
    const strings = vi.getStringValues(vi.getAllLanguagesForStringValues()[0]);
    assert.equal(strings.ProductName, 'PunchClock');
    assert.equal(strings.ProductVersion, version);
    assert.equal(strings.OriginalFilename, 'PunchClock.exe');
    const icons = ResEdit.Resource.IconGroupEntry.fromEntries(entries);
    assert.equal(icons[0].icons.length, 9, 'exe carries the PunchClock icon (9 sizes)');
    assert.ok(!fs.existsSync(path.join(winDir, 'electron.exe')));
  }
}

module.exports = { check };
