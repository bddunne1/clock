'use strict';
// Unit tests for the desktop app's port/flag resolution (no Electron needed).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveConfig, parseArgs } = require('../app/config.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'punchclock-desktop-cfg-'));

test('defaults: port 8080, kiosk mode, 180 s health wait', () => {
  const c = resolveConfig([], tmp());
  assert.deepEqual([c.port, c.portSource, c.origin, c.windowed, c.dev, c.healthTimeoutMs], [8080, 'default', 'http://127.0.0.1:8080', false, false, 180000]);
});

test('install layout: <install>\\app\\PunchClock.exe reads <install>\\service\\install-settings.json (BOM ok)', () => {
  const install = tmp();
  fs.mkdirSync(path.join(install, 'service'));
  fs.mkdirSync(path.join(install, 'app'));
  fs.writeFileSync(path.join(install, 'service', 'install-settings.json'), '\uFEFF{ "DataDir": "C:\\\\x", "Port": 8099 }');
  assert.equal(resolveConfig([], path.join(install, 'app')).port, 8099);
  assert.equal(resolveConfig([], install).port, 8099, 'exe directly in <install> also works');
});

test('--port beats --settings; bad values fall through', () => {
  const dir = tmp();
  const file = path.join(dir, 's.json');
  fs.writeFileSync(file, JSON.stringify({ Port: 9001 }));
  assert.equal(resolveConfig([`--settings=${file}`], dir).port, 9001);
  assert.equal(resolveConfig(['--port=9002', `--settings=${file}`], dir).port, 9002);
  assert.equal(resolveConfig(['--port=99999', `--settings=${file}`], dir).port, 9001);
  fs.writeFileSync(file, '{ not json');
  assert.equal(resolveConfig([`--settings=${file}`], dir).port, 8080);
  fs.writeFileSync(file, JSON.stringify({ Port: 'abc' }));
  assert.equal(resolveConfig([`--settings=${file}`], dir).port, 8080);
});

test('flags and Chromium switches', () => {
  const c = resolveConfig(['--windowed', '--dev', '--health-timeout=5', '--inspect=0', '--no-sandbox', 'stray'], tmp());
  assert.deepEqual([c.windowed, c.dev, c.healthTimeoutMs], [true, true, 5000]);
  assert.deepEqual(parseArgs(['--a=1', '--B', '-x', '--settings=C:\\a=b.json']), { a: '1', b: true, settings: 'C:\\a=b.json' });
});
