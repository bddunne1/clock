// Static serving: app pages served; test dirs, agent notes and non-font/CSS files under /shared are 404.
import './helpers/tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.js';
import { isBlockedStaticPath } from '../src/lib/staticGuard.js';

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

const status = async (p) => (await fetch(srv.base + p)).status;

test('static: app files and shared fonts/CSS are served', async () => {
  for (const p of ['/', '/index.html', '/admin/', '/admin/index.html', '/shared/tokens.css',
    '/shared/fonts/big-shoulders-display-latin-700-normal.woff2']) {
    assert.equal(await status(p), 200, p);
  }
});

test('static: test dirs, CLAUDE.md and other /shared files are 404', async () => {
  const blocked = ['/test/badge-reader.test.mjs', '/test/e2e-mock.cjs', '/admin/test/smoke.mjs', '/admin/test/mock-api.mjs',
    '/Admin/Test/smoke.mjs', '/admin/%74est/smoke.mjs', '/admin//test/smoke.mjs', '/TEST/e2e-mock.cjs',
    '/CLAUDE.md', '/admin/CLAUDE.md', '/shared/', '/shared/nope.js', '/shared/%2e%2e/package.json'];
  for (const p of blocked) assert.equal(await status(p), 404, p);
});

test('isBlockedStaticPath normalizes like Windows paths', () => {
  for (const p of ['/admin/test./x', '/admin/test /x', '/admin\\test\\x', '/test', '/shared', '/shared/fonts', '/%E0%A4%A']) {
    assert.equal(isBlockedStaticPath(p), true, p);
  }
  for (const p of ['/', '/js/app.js', '/admin/js/app.js', '/shared/fonts/a.woff2', '/shared/x/y.css', '/testing.html']) {
    assert.equal(isBlockedStaticPath(p), false, p);
  }
});
