// QA e2e (Playwright, real server, temp data dir): stored-XSS payloads in employee names, personal
// message, company name and announcement must render as text in the kiosk and every admin view;
// plus a kiosk PIN punch → admin edit → CSV export round trip.
// Run: TZ=America/Chicago node e2e/qa-xss.e2e.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip, cells } from '../server/test/helpers/xlsx.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = mkdtempSync(path.join(tmpdir(), 'punchclock-qa-e2e-'));
const XSS = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
const SCRIPT = '<script>window.__xss=(window.__xss||0)+1</script>';

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', path.join(ROOT, 'server/src/index.js')], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: DATA, TZ: process.env.TZ || 'America/Chicago' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  let cookie = '';
  const api = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const t = await res.text();
    try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: t }; }
  };
  await api('POST', '/api/setup', { username: 'qa', password: 'password123' });
  await api('PATCH', '/api/admin/settings', { company_name: `Co ${XSS}`, announcement: `Ann ${SCRIPT}${XSS}` });
  const empRes = (await api('POST', '/api/admin/employees', {
    first_name: `F${XSS}`, last_name: `L${SCRIPT}`, employee_code: `C<b onmouseover=x>`, badge_id: `B${XSS}`, pin: '2468', message: `M${XSS}${SCRIPT}`,
  }));
  if (process.env.QA_DEBUG) console.log(empRes);
  const emp = empRes.data.employee;

  browser = await chromium.launch();
  const ctxB = await browser.newContext();
  await ctxB.addInitScript(() => { window.alert = () => { window.__xss = (window.__xss || 0) + 1; }; });
  const page = await ctxB.newPage();
  page.on('dialog', (d) => { failures++; console.log('FAIL dialog opened'); d.dismiss(); });

  // Kiosk: punch IN by PIN typed on the physical keyboard (human speed).
  await page.goto(`${base}/`);
  await page.waitForTimeout(800);
  await page.keyboard.type('2468', { delay: 150 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await page.waitForSelector("#result:not([hidden])", { timeout: 5000 }).catch(() => {});
  const kioskText = await page.evaluate(() => document.body.innerText);
  if (process.env.QA_DEBUG) console.log(kioskText);
  check(kioskText.includes('CLOCKED IN') || /clocked in/i.test(kioskText), 'kiosk PIN punch shows CLOCKED IN');
  check(kioskText.includes('F<img'), 'kiosk shows the first name as literal text');
  check(kioskText.includes('M<img'), 'kiosk shows the personal message as literal text');
  check(!(await page.evaluate(() => window.__xss)), 'no script ran on the kiosk');
  check((await page.$$('img[src="x"]')).length === 0, 'no injected <img> element on the kiosk');

  // Admin views with the session cookie.
  const [name, value] = cookie.split('=');
  await ctxB.addCookies([{ name, value, url: base }]);
  // Make entries: close the open one with an admin edit (needs time to pass for debounce → use admin API).
  const open = (await api('GET', `/api/admin/entries?flagged=0&employee_id=${emp.id}`)).data.entries;
  const entry = open[0];
  const edit = await api('PATCH', `/api/admin/entries/${entry.id}`, { clock_in: new Date(Date.now() - 3 * 3600e3).toISOString(), clock_out: new Date().toISOString(), reason: `R${XSS}` });
  check(edit.status === 200 && edit.data.entry.hours >= 2.99, 'admin edit of the kiosk entry saved');
  const today = new Date(); const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  for (const route of ['dashboard', 'employees', `entries?from=${ymd}&to=${ymd}`, 'timesheets', 'exports', 'audit', 'settings']) {
    await page.goto(`${base}/admin/#/${route}`);
    await page.waitForTimeout(700);
    const xss = await page.evaluate(() => window.__xss);
    const imgs = (await page.$$('img[src="x"]')).length;
    check(!xss && imgs === 0, `admin #/${route}: payloads rendered as text (xss=${xss || 0}, imgs=${imgs})`);
  }
  await page.goto(`${base}/admin/#/employees`);
  await page.waitForTimeout(500);
  check((await page.evaluate(() => document.body.innerText)).includes('F<img'), 'employee list shows the literal name');

  // Excel round trip: timesheet.xlsx holds the hostile name as escaped inline text, never as a formula.
  // Range starts at the edited entry's own local date (clock_in = now - 3 h can be yesterday shortly after midnight).
  const ci = new Date(Date.now() - 3 * 3600e3); const ymdIn = `${ci.getFullYear()}-${String(ci.getMonth() + 1).padStart(2, '0')}-${String(ci.getDate()).padStart(2, '0')}`;
  const xres = await fetch(`${base}/api/admin/export/timesheet.xlsx?start=${ymdIn}&end=${ymd}`, { headers: { cookie } });
  const files = unzip(Buffer.from(await xres.arrayBuffer()));
  const sheetName = [...files.keys()].find((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k));
  const sheetXml = sheetName ? files.get(sheetName).toString('utf8') : '';
  const nameCell = [...cells(sheetXml).values()].find((c) => typeof c.v === 'string' && c.v.includes('F<img src=x onerror='));
  check(xres.status === 200 && !!nameCell && nameCell.f === null && !sheetXml.includes('<img'), 'timesheet.xlsx contains the hostile name as escaped text, not markup or a formula');
  check((await api('GET', `/api/admin/export/punches.csv?start=${ymdIn}&end=${ymd}`)).status === 404, 'old punches.csv export is gone (404)');
} catch (err) {
  failures++;
  console.error('FAIL exception', err);
} finally {
  await browser?.close();
  child.kill('SIGINT');
  await new Promise((r) => child.on('exit', r));
  rmSync(DATA, { recursive: true, force: true });
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
