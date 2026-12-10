// End-to-end test of the admin SPA against the REAL backend (node server/src/index.js).
// Fresh temp data dir + random free port; drives the UI with Playwright; cleans up after itself.
// Usage: node admin/test/e2e-real.mjs [screenshotDir]   (takes ~4 min: waits for the auto clock-out tick)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/node-tools/node_modules/playwright'); }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = process.argv[2] || join(tmpdir(), 'punchclock-admin-e2e-shots');
const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); return cond; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ymd = (d) => d.toLocaleDateString('sv-SE');
const hm = (d) => d.toTimeString().slice(0, 5);
const PAYROLL_HDR = 'Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Overtime Hours,Holiday Hours,PTO Hours,Total Hours';
const PUNCHES_HDR = 'Employee Code,Last Name,First Name,Date,Clock In,Clock Out,Hours,In Source,Out Source,Auto Closed,Flagged';

const freePort = () => new Promise((res, rej) => {
  const s = createServer(); s.unref(); s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

let server, dataDir, browser;
async function cleanup() {
  if (browser) await browser.close().catch(() => {});
  if (server && server.exitCode === null) {
    const gone = new Promise((r) => server.once('exit', r));
    server.kill('SIGINT');
    await Promise.race([gone, sleep(5000)]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true }).catch(() => {});
}

async function startServer() {
  dataDir = await mkdtemp(join(tmpdir(), 'punchclock-admin-e2e-'));
  const port = await freePort();
  server = spawn(process.execPath, [join(ROOT, 'server/src/index.js')], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`server exited:\n${log}`);
    try { if ((await fetch(`${origin}/api/health`)).ok) return origin; } catch { /* not up yet */ }
    await sleep(100);
  }
  throw new Error(`server did not start:\n${log}`);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const ORIGIN = await startServer();
  browser = await playwright.chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const sharedBad = [], fontsOk = new Set();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 40\d/.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on('response', (r) => {
    const p = new URL(r.url()).pathname;
    if (!p.startsWith('/shared/')) return;
    if (r.status() >= 400) sharedBad.push(`${r.status()} ${p}`);
    else if (p.endsWith('.woff2')) fontsOk.add(p);
  });
  const settle = () => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(200));
  const go = async (hash) => { await page.goto(`${ORIGIN}/admin/#/${hash}`); await settle(); };
  const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  /** Admin API call with the page's session cookie. */
  const api = (method, path, body) => page.evaluate(async ([m, p, b]) => {
    const r = await fetch(`/api${p}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
  }, [method, path, body]);
  const punch = async (method, value) => {
    const r = await fetch(`${ORIGIN}/api/kiosk/punch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, value }) });
    return { status: r.status, body: await r.json() };
  };
  const view = () => page.textContent('#view');
  const download = async (selector) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click(selector)]);
    if (!dl) return null;
    return (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '');
  };

  // 1. First-run setup → dashboard
  await go('dashboard');
  check(page.url().endsWith('#/setup'), 'fresh server → #/setup');
  await page.fill('input[name=username]', 'manager');
  await page.fill('input[name=password]', 'password1'); await page.fill('input[name=confirm]', 'password1');
  await page.click('button[type=submit]'); await settle();
  check(page.url().endsWith('#/dashboard') && await page.isVisible('#who-in'), 'setup creates admin and opens dashboard');
  await page.evaluate(() => document.fonts.ready);
  const loadedFaces = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
  check(fontsOk.size >= 2 && loadedFaces.some((f) => /Big Shoulders/.test(f)) && loadedFaces.some((f) => /Atkinson/.test(f)),
    `fonts load from /shared (${[...fontsOk].length} woff2, faces: ${[...new Set(loadedFaces)].join(', ')})`);

  // 2. Employees: A by badge scan, B with typed badge + PIN, C after duplicate badge / PIN errors
  await go('employees');
  const addEmp = async (first, last) => {
    await page.click('.page-actions >> text=Add employee');
    await page.fill('input[name=first_name]', first); await page.fill('input[name=last_name]', last);
  };
  const saveEmp = async () => { await page.click('.modal-actions .btn-primary'); await settle(); };
  await addEmp('Ana', 'Alvarez');
  await page.click('text=Scan badge now');
  await page.keyboard.type('0001234567', { delay: 8 }); await page.keyboard.press('Enter');
  check(await page.inputValue('#emp-badge') === '0001234567', 'badge captured by Scan badge now');
  await saveEmp();
  await addEmp('Ben', 'Brown');
  await page.fill('#emp-badge', '0005550001'); await page.fill('input[name=pin]', '4321');
  await saveEmp();
  await addEmp('Cara', 'Chen');
  await page.fill('#emp-badge', '0001234567');
  await saveEmp();
  check((await page.textContent('.modal')).includes('badge is already assigned'), 'DUPLICATE_BADGE shown in the form');
  await page.fill('#emp-badge', ''); await page.fill('input[name=pin]', '4321');
  await saveEmp();
  check((await page.textContent('.modal')).includes('PIN is already used'), 'DUPLICATE_PIN shown in the form');
  await page.fill('input[name=pin]', '9876');
  await saveEmp();
  check(!(await page.isVisible('.modal')) && await page.locator('#view tbody tr').count() === 3, '3 employees listed');
  const { body: { employees } } = await api('GET', '/admin/employees?active=all');
  const emp = Object.fromEntries(employees.map((e) => [e.last_name, e]));
  check(emp.Alvarez?.badge_id === '0001234567' && emp.Brown?.has_pin && emp.Chen?.has_pin && !emp.Chen.badge_id, 'employees saved with badge / PIN as entered');
  await shot('e2e-01-employees');

  // 3. Flag setup. Changing auto_clockout_time is never retroactive (BUG-8): it applies from its next occurrence,
  // so set it 2 min ahead. Every entry open at that cutoff gets closed, so the kiosk punches wait until after it
  // (step 6). Near midnight, wait for the new day so neither the test cutoff nor the restored 23:59 lands mid-test.
  const minsToMidnight = (() => { const n = new Date(); return 1440 - (n.getHours() * 60 + n.getMinutes()); })();
  if (minsToMidnight <= 20) {
    console.log(`(waiting ${minsToMidnight} min for midnight so the auto clock-out cutoff stays on one day)`);
    const n = new Date(); await sleep(new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 5) - n);
  }
  const flagIn = new Date(Date.now() - 60 * 60000);
  const created = await api('POST', '/admin/entries', { employee_id: emp.Chen.id, clock_in: flagIn.toISOString(), clock_out: null, reason: 'e2e: open entry to auto close' });
  check(created.status === 201, `open entry created via admin API (${created.status})`);
  const autoSetAt = Date.now();
  const setAuto = await api('PATCH', '/admin/settings', { auto_clockout_time: hm(new Date(autoSetAt + 120000)) });
  check(setAuto.status === 200, 'auto_clockout_time set 2 min ahead');
  await go('dashboard');
  check(await page.locator('#who-in tbody tr').count() === 1 && (await page.textContent('#who-in')).includes('Chen'), "Who's in now shows the open entry until the cutoff");

  // 4. Entries: add a missed entry, edit it, add + delete another (each with a reason)
  const today = new Date();
  const yest = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
  const A = emp.Alvarez.id;
  await go(`entries?employee_id=${A}&from=${yest}&to=${yest}`);
  const addEntry = async (inT, outT, reason) => {
    await page.click('.page-actions >> text=Add entry');
    await page.selectOption('.modal select[name=employee_id]', String(A));
    await page.fill('.modal input[name=clock_in]', `${yest}T${inT}`);
    await page.fill('.modal input[name=clock_out]', `${yest}T${outT}`);
    await page.fill('.modal textarea[name=reason]', reason);
    await page.click('.modal-actions .btn-primary'); await settle();
  };
  await addEntry('09:00', '17:00', 'e2e: forgot to clock in');
  check(!(await page.isVisible('.modal')) && await page.locator('#view tbody tr').count() === 1, 'missed entry added');
  await page.locator('#view tbody tr').first().locator('text=Edit').click();
  await page.fill('.modal input[name=clock_out]', `${yest}T17:30`);
  await page.fill('.modal textarea[name=reason]', 'e2e: left at 5:30 per supervisor');
  await page.click('.modal-actions .btn-primary'); await settle();
  check((await page.textContent('#view tbody tr')).includes('8.50'), 'edited entry shows 8.50 hours');
  await addEntry('18:00', '19:00', 'e2e: second entry');
  await page.locator('#view tbody tr').nth(1).locator('text=Delete').click();
  await page.fill('.modal textarea[name=reason]', 'e2e: duplicate entry');
  await page.click('.modal-actions .btn-danger'); await settle();
  check(await page.locator('#view tbody tr').count() === 1, 'entry deleted with a reason');
  await go('audit');
  const audit = await view();
  check(['e2e: forgot to clock in', 'e2e: left at 5:30 per supervisor', 'e2e: duplicate entry'].every((r) => audit.includes(r))
    && /entry create/.test(audit) && /entry update/.test(audit) && /entry delete/.test(audit), 'audit log shows add, edit and delete with reasons');
  await shot('e2e-03-audit');

  // 5. Wait for the auto clock-out (cutoff ≤ 2 min after it was set + minute tick), restore 23:59,
  // then kiosk punches → Who's in now, and Needs review → Mark reviewed
  let flagged = [];
  while (!flagged.length && Date.now() - autoSetAt < 200000) {
    flagged = (await api('GET', '/admin/entries?flagged=1')).body?.entries || [];
    if (!flagged.length) await sleep(2000);
  }
  check(flagged.length === 1 && flagged[0].auto_closed && flagged[0].employee_id === emp.Chen.id, `auto clock-out flagged the open entry (after ${Math.round((Date.now() - autoSetAt) / 1000)} s)`);
  check((await api('PATCH', '/admin/settings', { auto_clockout_time: '23:59' })).status === 200, 'auto_clockout_time restored to 23:59');
  const p1 = await punch('badge', '0001234567'), p2 = await punch('pin', '4321');
  check(p1.status === 200 && p1.body.action === 'IN' && p2.status === 200 && p2.body.action === 'IN', 'kiosk punches IN by badge and PIN');
  await go('dashboard');
  const whoIn = await page.textContent('#who-in');
  check(await page.locator('#who-in tbody tr').count() === 2 && ['Alvarez', 'Brown'].every((n) => whoIn.includes(n)) && !whoIn.includes('Chen'), "Who's in now shows the 2 kiosk punches (auto-closed entry gone)");
  await shot('e2e-02-dashboard');
  check(await page.locator('#needs-review tbody tr.flagged').count() === 1 && /Chen|Cara/.test(await page.textContent('#needs-review')), 'Needs review lists the flagged entry');
  await shot('e2e-04-needs-review');
  await page.click('#needs-review >> text=Mark reviewed');
  await page.fill('.modal textarea[name=reason]', 'e2e: times confirmed');
  await page.click('.modal-actions .btn-primary'); await settle();
  check(await page.locator('#needs-review tbody tr.flagged').count() === 0 && (await api('GET', '/admin/entries?flagged=1')).body.entries.length === 0, 'Mark reviewed clears the flag');

  // 6. Deactivate Ben → PIN and badge cleared
  await go('employees');
  await page.locator('#view tbody tr', { hasText: 'Brown' }).locator('text=Deactivate').click();
  await page.click('.modal-actions .btn-danger'); await settle();
  await page.selectOption('select[name=active]', 'all'); await settle();
  const benRow = await page.textContent('#view tbody tr:has-text("Brown")');
  check(/Inactive/.test(benRow) && /Not set/.test(benRow) && !benRow.includes('0005550001'), 'deactivated employee shows no badge / no PIN');
  const ben = (await api('GET', `/admin/employees/${emp.Brown.id}`)).body.employee;
  check(!ben.active && !ben.badge_id && !ben.has_pin, 'API: deactivation cleared badge and PIN');

  // 7. Holidays: add one today (employees were created today, so Ana and Cara are eligible; Ben was deactivated today → not paid)
  const todayStr = ymd(new Date());
  await go('holidays');
  const addHoliday = async (name, hours) => {
    await page.click('.page-actions >> text=Add holiday');
    await page.fill('#hol-date', todayStr); await page.fill('#hol-name', name); await page.fill('#hol-hours', hours);
    await page.click('.modal-actions .btn-primary'); await settle();
  };
  await addHoliday('E2E Day', '7.5');
  check(!(await page.isVisible('.modal')) && await page.isVisible('#view tbody tr:has-text("E2E Day")'), 'holiday added through the Holidays page');
  await addHoliday('Same day again', '8');
  check(await page.isVisible('#hol-err-date:has-text("already a holiday")'), 'real DUPLICATE_HOLIDAY shown inline on the date');
  await page.fill('#hol-date', ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1))); await page.fill('#hol-hours', '0.3');
  await page.click('.modal-actions .btn-primary'); await settle();
  check(await page.isVisible('#hol-err-hours:not([hidden])'), `real INVALID_HOLIDAY (hours) shown inline (${await page.textContent('#hol-err-hours')})`);
  await page.keyboard.press('Escape');
  await shot('e2e-07-holidays');

  // 7b. PTO bank on Cara Chen (P3.7): add, record use, negative → warning → Save anyway, edit, delete, list column
  const periods = (await api('GET', '/admin/periods?count=2')).body.periods;
  const cur = periods.find((p) => p.current);
  const tomorrow = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  const ptoDay = yest >= cur.start ? yest : tomorrow; // in the current period, no punches, not the holiday
  const C = emp.Chen.id;
  const ptoForm = '.modal:has(#pto-date)';
  const ptoBal = () => page.textContent('.modal .pto-balance .pto-bal');
  const ptoSave = async () => { await page.click(`${ptoForm} .modal-actions .btn-primary`); await settle(); };
  const chenRow = () => page.locator('#view tbody tr', { hasText: 'Chen' });
  await go('employees');
  check((await page.locator('#view thead th').allTextContents()).includes('PTO left') && (await chenRow().locator('td.pto-col').textContent()) === '0 h', 'Employees: PTO left column (0 h for a new employee)');
  await chenRow().locator('text=Edit').click(); await settle();
  check(await page.isVisible('.modal .pto-section') && (await ptoBal()) === '0 h' && await page.isVisible('.modal .pto-list tr.empty'), 'employee modal: PTO section, 0 h, no entries');
  await page.click('.modal .pto-add');
  await page.fill('#pto-hours', '+40'); await page.fill('#pto-note', 'e2e annual grant');
  await ptoSave();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '40 h' && await page.isVisible('.modal .pto-list tr:has-text("Added")'), 'add +40 hours → 40 h, listed as Added');
  await page.click('.modal .pto-use');
  check(await page.inputValue('#pto-date') === todayStr && await page.inputValue('#pto-hours') === '8', 'record PTO used defaults: today, 8 h');
  await ptoSave(); // today: holiday + worked (auto-closed entry) → warnings, nothing saved
  const codes = await page.locator('.pto-warnings li').evaluateAll((l) => l.map((x) => x.dataset.code));
  check(codes.includes('HOLIDAY') && codes.includes('WORKED') && (await api('GET', `/admin/employees/${C}/pto`)).body.entries.length === 1, `real 409 PTO_WARNINGS shown, nothing saved (${codes})`);
  await page.fill('#pto-date', ptoDay); await page.fill('#pto-note', 'e2e vacation');
  check(!(await page.isVisible('.pto-warnings')), 'warnings hide when the entry is changed');
  await ptoSave();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '32 h' && await page.isVisible('.modal .pto-list tr:has-text("e2e vacation")'), `record PTO used on ${ptoDay} → 32 h`);
  await page.click('.modal .pto-add');
  await page.fill('#pto-hours', '−50'); await page.fill('#pto-note', 'e2e expired');
  await ptoSave();
  check(await page.isVisible('.pto-warnings li[data-code=NEGATIVE_BALANCE]'), 'removing 50 h warns NEGATIVE_BALANCE');
  await page.click('.pto-save-anyway'); await settle();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '−18 h' && await page.isVisible('.modal .pto-balance .pto-neg')
    && await page.isVisible('.modal .pto-list tr:has-text("Removed")'), 'Save anyway saves −50 → −18 h in the danger color, listed as Removed');
  await shot('e2e-08-pto');
  await page.locator('.modal .pto-list tr', { hasText: 'e2e expired' }).locator('text=Edit').click();
  check(await page.inputValue('#pto-hours') === '−50', 'edit form shows signed hours');
  await page.fill('#pto-hours', '-20'); await ptoSave();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '12 h', 'edit −50 → −20 → 12 h');
  await page.locator('.modal .pto-list tr', { hasText: 'e2e expired' }).locator('text=Delete').click();
  await page.click('.modal:has-text("Delete PTO entry") .modal-actions .btn-danger'); await settle();
  const chenPto = (await api('GET', `/admin/employees/${C}/pto`)).body;
  check((await ptoBal()) === '32 h' && chenPto.balance === 32 && chenPto.entries.length === 2, 'delete after confirm → 32 h');
  await page.keyboard.press('Escape'); await settle();
  check((await chenRow().locator('td.pto-col').textContent()) === '32 h', 'closing the modal refreshes PTO left (32 h)');
  const ptoAudit = (await api('GET', '/admin/audit?entity=pto&limit=50')).body.items.map((a) => a.action);
  check(['pto.create', 'pto.update', 'pto.delete'].every((a) => ptoAudit.includes(a)), `PTO changes are audited (${[...new Set(ptoAudit)]})`);

  // 8. Timesheets (current period) + CSV downloads via the UI
  await go('timesheets');
  const anaRow = (await page.locator('.ts-summary tbody tr:has-text("Alvarez") td').allTextContents()).join(' ');
  const expectA = yest >= cur.start ? '8.50' : '0.00';
  const anaNums = anaRow.trim().split(/\s+/);
  check(anaNums.includes(expectA), `timesheet worked hours for Alvarez is ${expectA} (row: ${anaRow.replace(/\s+/g, ' ').trim()})`);
  const paidA = (Number(expectA) + 7.5).toFixed(2);
  const hdrs = await page.locator('.ts-summary thead th').allTextContents();
  check(hdrs.includes('Holiday') && hdrs.includes('Paid total') && anaNums.includes('7.50') && anaNums.includes(paidA), `timesheet: Alvarez has 7.50 holiday and ${paidA} paid total`);
  check(await page.isVisible('.ts-holidays:has-text("E2E Day")') && await page.locator('.ts-week th.hol .ts-hol-name', { hasText: 'E2E Day' }).count() >= 1, 'timesheet labels the holiday (period line + daily grid)');
  const benTs = page.locator('.ts-summary tbody tr', { hasText: 'Brown' });
  check(!(await benTs.count()) || !(await benTs.locator('td.num').allTextContents()).includes('7.50'), 'employee deactivated on the holiday is not paid for it');
  check((await view()).includes('still in'), 'timesheet notes open entries (still in)');
  await shot('e2e-05-timesheets');
  const payroll = await download('.page-actions >> text=Export payroll CSV');
  check(payroll && payroll.split(/\r?\n/)[0] === PAYROLL_HDR, 'payroll.csv downloaded with the documented header');
  const anaCsv = payroll && payroll.split(/\r?\n/).find((l) => /Alvarez,Ana/.test(l));
  check(anaCsv && anaCsv.split(',').at(-3) === '7.50' && anaCsv.split(',').at(-2) === '0.00' && anaCsv.split(',').at(-1) === paidA, `payroll.csv: Alvarez Holiday Hours 7.50, PTO 0.00, Total ${paidA} (${anaCsv})`);
  const tsChen = (await api('GET', `/admin/reports/timesheet?start=${cur.start}&end=${cur.end}`)).body.employees.find((e) => e.employee_id === C);
  const r2 = (n) => Math.round(n * 100) / 100;
  check(tsChen && tsChen.pto === 8 && tsChen.paid_total === r2(tsChen.regular + tsChen.overtime + tsChen.holiday + 8), `API timesheet: Chen pto 8, paid_total includes it (${tsChen && tsChen.paid_total})`);
  const chenCells = await page.locator('.ts-summary tbody tr', { hasText: 'Chen' }).locator('td.num').allTextContents();
  const chenSec = page.locator(`#emp-${C}`);
  check(chenCells.at(-2) === '8.00' && chenCells.at(-1) === tsChen.paid_total.toFixed(2) && await chenSec.locator('tr.ts-pto-row td.num', { hasText: '8.00' }).count() === 1
    && (await chenSec.locator('.ts-emp-total').textContent()).includes('8.00 PTO'), `timesheet: Chen PTO 8.00 (summary, daily row, period total), paid ${chenCells.at(-1)}`);
  const chenCsv = payroll && payroll.split(/\r?\n/).find((l) => /Chen,Cara/.test(l));
  check(chenCsv && chenCsv.split(',').at(-2) === '8.00' && chenCsv.split(',').at(-1) === tsChen.paid_total.toFixed(2), `payroll.csv: Chen PTO Hours 8.00, Total ${tsChen.paid_total.toFixed(2)} (${chenCsv})`);
  const punches = await download('.page-actions >> text=Export punches CSV');
  check(punches && punches.split(/\r?\n/)[0] === PUNCHES_HDR, 'punches.csv downloaded with the documented header');

  // 9. Settings: rounding 15 + week starts Monday → timesheets reflect it
  await go('settings');
  await page.selectOption('select[name=rounding_minutes]', '15');
  await page.selectOption('select[name=week_start_day]', '1');
  await page.click('text=Save settings'); await settle();
  const st = (await api('GET', '/admin/settings')).body.settings;
  check(st.rounding_minutes === 15 && st.week_start_day === 1, 'settings saved (rounding 15, week start Monday)');
  await go('timesheets');
  const ts = await view();
  const curNew = (await api('GET', '/admin/periods?count=2')).body.periods.find((p) => p.current);
  const rep = (await api('GET', `/admin/reports/timesheet?start=${curNew.start}&end=${curNew.end}`)).body;
  const monday = (d) => new Date(`${d}T12:00`).getDay() === 1;
  check(ts.includes('rounded to nearest 15 min') && monday(curNew.start) && rep.employees.every((e) => e.weeks.every((w) => monday(w.week_start))),
    'timesheets show 15-min rounding and Monday weeks');
  check(rep.employees.every((e) => e.entries.every((x) => x.hours === null || Math.abs(x.hours * 4 - Math.round(x.hours * 4)) < 1e-9)), 'entry hours are multiples of 0.25 after rounding');
  await shot('e2e-06-timesheets-rounded');

  // 10. Admins: add + delete; deleting yourself → CANNOT_DELETE_SELF
  await go('admins');
  await page.click('.page-actions >> text=Add admin');
  await page.fill('.modal input[name=username]', 'clerk');
  await page.fill('.modal input[name=password]', 'password2'); await page.fill('.modal input[name=confirm]', 'password2');
  await page.click('.modal-actions .btn-primary'); await settle();
  check((await view()).includes('clerk'), 'admin added');
  const selfRow = page.locator('#view tbody tr', { hasText: '(you)' });
  check(await selfRow.locator('button:has-text("Delete")').isDisabled(), 'Delete is disabled on your own row');
  const me = (await api('GET', '/admin/me')).body.admin;
  const selfDel = await api('DELETE', `/admin/admins/${me.id}`);
  check(selfDel.status === 409 && selfDel.body.error === 'CANNOT_DELETE_SELF', 'API refuses to delete yourself (CANNOT_DELETE_SELF)');
  await page.locator('#view tbody tr', { hasText: 'clerk' }).locator('button:has-text("Delete")').click();
  await page.click('.modal-actions .btn-danger'); await settle();
  check(!(await view()).includes('clerk'), 'admin deleted');

  // 11. Back up now
  await go('dashboard');
  await page.click('.dash-aside >> text=Back up now'); await settle();
  check(/Last backup/.test(await page.textContent('.dash-aside')) && !/failed/i.test(await page.textContent('.dash-aside')), 'Back up now succeeds and the dashboard shows it');

  // 12. Log out (on localhost it returns to the kiosk screen), then the admin app asks for login
  await page.click('#logout-btn');
  await page.waitForURL((u) => new URL(u).pathname === '/', { timeout: 5000 }).catch(() => {});
  check(new URL(page.url()).pathname === '/', `log out on the kiosk PC returns to the punch screen (${page.url()})`);
  await go('dashboard');
  check(page.url().includes('#/login'), 'after logout the admin app shows #/login');

  // 13. Expired session: log in, clear the cookie, CSV button → login, nothing saved
  await page.fill('input[name=username]', 'manager'); await page.fill('input[name=password]', 'password1');
  await page.click('button[type=submit]'); await settle();
  await go('timesheets');
  await ctx.clearCookies();
  const dl = await download('.page-actions >> text=Export payroll CSV');
  await settle();
  check(!dl && page.url().includes('#/login'), 'expired session: CSV button goes to login, no file saved');

  check(sharedBad.length === 0, `no failed /shared requests ${sharedBad.join(', ')}`);
}

let failed = false;
try { await main(); } catch (e) { failed = true; console.error(e); }
await cleanup();
const n = problems.length + (failed ? 1 : 0);
console.log(n ? `\n${problems.length} problem(s)${failed ? ' + crash' : ''}:\n- ${problems.join('\n- ')}` : '\nAll checks passed.');
process.exit(n ? 1 : 0);
