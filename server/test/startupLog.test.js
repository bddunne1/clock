import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startupLines, urlHost, bindAddress } from '../src/lib/startupLog.js';

test('wildcard binds print localhost URLs and a scheme-less bind line', () => {
  for (const host of ['0.0.0.0', '::', '', undefined]) {
    const [open, bind] = startupLines({ version: '1.2.3', host, port: 8080, dataDir: 'C:\\data' });
    assert.equal(open, '[punchclock] v1.2.3 running. Open http://localhost:8080/ (kiosk) or http://localhost:8080/admin/ (admin) on this PC  (data: C:\\data)');
    assert.doesNotMatch(bind, /http/);
    assert.match(bind, /^\[punchclock\] listening on /);
  }
  assert.equal(bindAddress('0.0.0.0', 8080), '0.0.0.0:8080');
  assert.equal(bindAddress('::', 9000), '[::]:9000');
  assert.equal(bindAddress('', 8080), '0.0.0.0:8080');
});

test('specific HOST is shown in the URLs (IPv6 bracketed) with the port', () => {
  const [open, bind] = startupLines({ version: '1.0.0', host: '192.168.1.20', port: 9090, dataDir: '/d' });
  assert.match(open, /Open http:\/\/192\.168\.1\.20:9090\/ \(kiosk\) or http:\/\/192\.168\.1\.20:9090\/admin\/ \(admin\)  \(data: \/d\)$/);
  assert.equal(bind, '[punchclock] listening on 192.168.1.20:9090');
  assert.equal(urlHost('::1'), '[::1]');
  assert.equal(urlHost('fe80::1'), '[fe80::1]');
  assert.equal(urlHost('punchclock-pc'), 'punchclock-pc');
  assert.equal(bindAddress('::1', 8080), '[::1]:8080');
});
