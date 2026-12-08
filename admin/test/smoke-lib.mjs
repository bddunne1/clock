// Shared harness for the admin smoke tests: serves admin/ + shared/ from disk, /api/** from the in-memory mock.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMock } from './mock-api.mjs';

const require = createRequire(import.meta.url);
export let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/node-tools/node_modules/playwright'); }

export const ADMIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED_DIR = join(ADMIN_DIR, '..', 'shared');
export const OUT = process.argv[2] || join(ADMIN_DIR, 'test', 'screenshots');
export const ORIGIN = 'http://punchclock.test';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
export const problems = [];
// Fixed fake clock (browser + mock) so mock data and checks don't depend on the run date: Thursday 2026-12-03 15:00 local.
// The previous period then has a full week with overtime, and the current week a daily grid full of pay-rule notes.
export const TODAY = '2026-12-03';
export const NOW = new Date(2026, 11, 3, 15, 0).getTime();
export const check = (cond, msg) => { if (!cond) problems.push(msg); console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); };

export async function newPage(browser, mockOpts, viewport = { width: 1366, height: 900 }) {
  const mock = createMock({ now: NOW, ...mockOpts });
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.clock.install({ time: NOW }); // time keeps flowing from NOW; timers run normally
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 40\d/.test(m.text())) problems.push(`console: ${m.text()}`); });
  await page.route(`${ORIGIN}/admin/**`, async (route) => {
    let p = new URL(route.request().url()).pathname.replace(/^\/admin\/?/, '') || 'index.html';
    try { route.fulfill({ status: 200, contentType: TYPES[extname(p)] || 'application/octet-stream', body: await readFile(join(ADMIN_DIR, p)) }); }
    catch { route.fulfill({ status: 404, body: 'not found' }); }
  });
  await page.route(`${ORIGIN}/shared/**`, async (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/shared\//, '');
    try { route.fulfill({ status: 200, contentType: TYPES[extname(p)] || 'application/octet-stream', body: await readFile(join(SHARED_DIR, p)) }); }
    catch { route.fulfill({ status: 404, body: 'not found' }); }
  });
  await page.route(`${ORIGIN}/api/**`, (route) => {
    const req = route.request();
    const u = new URL(req.url());
    let body = {};
    try { body = req.postData() ? JSON.parse(req.postData()) : {}; } catch { /* ignore */ }
    const r = mock.handle(req.method(), u.pathname, Object.fromEntries(u.searchParams), body);
    if (r.raw) return route.fulfill({ status: 200, contentType: r.contentType, headers: r.headers, body: r.raw });
    route.fulfill({ status: r.status || 200, contentType: 'application/json', body: r.status === 204 ? '' : JSON.stringify(r.body) });
  });
  return { page, mock, ctx };
}

export const shot = (page, name, opts = {}) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true, ...opts });
export const settle = (page) => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(150));

