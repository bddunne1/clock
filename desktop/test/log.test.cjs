'use strict';
// Unit tests for the desktop app's log file (rotation at maxBytes, keep 2 old files).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogger } = require('../app/log.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'punchclock-log-'));

test('writes timestamped lines (creates the logs folder); errors keep their stack', () => {
  const file = path.join(tmp(), 'logs', 'app.log');
  const log = createLogger(file, { echo: false });
  log.info('version %s', '0.1.0');
  log.error('boom:', new Error('bad thing'));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} INFO  version 0\.1\.0\n/);
  assert.match(text, /ERROR boom: Error: bad thing\n\s+at /);
  assert.equal(log.file, file);
});

test('rotates at maxBytes and keeps app.log.1 + app.log.2', () => {
  const dir = tmp();
  const file = path.join(dir, 'app.log');
  const log = createLogger(file, { echo: false, maxBytes: 1000 });
  for (let i = 0; i < 200; i++) log.info(`line ${i} ${'x'.repeat(40)}`);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['app.log', 'app.log.1', 'app.log.2']);
  for (const f of fs.readdirSync(dir)) assert.ok(fs.statSync(path.join(dir, f)).size <= 1000, f);
  assert.match(fs.readFileSync(file, 'utf8'), /line 199 /);
  // A new logger (next app start) continues the size count of an existing file.
  const again = createLogger(file, { echo: false, maxBytes: 1000 });
  for (let i = 0; i < 30; i++) again.info('more '.repeat(8));
  assert.ok(fs.statSync(file).size <= 1000);
});

test('unwritable log location never throws', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'blocker'), '');
  const log = createLogger(path.join(dir, 'blocker', 'logs', 'app.log'), { echo: false });
  assert.doesNotThrow(() => log.info('hello'));
});
