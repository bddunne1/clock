// Playwright smoke test of the admin SPA against the in-memory API mock.
// Usage: node admin/test/smoke.mjs [screenshotDir]   (needs `playwright` resolvable, Chromium installed)
import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMock } from './mock-api.mjs';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/node-tools/node_modules/playwright'); }

const ADMIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED_DIR = join(ADMIN_DIR, '..', 'shared');
const OUT = process.argv[2] || join(ADMIN_DIR, 'test', 'screenshots');
const ORIGIN = 'http://punchclock.test';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); };

async function newPage(browser, mockOpts, viewport = { width: 1366, height: 900 }) {
  const mock = createMock(mockOpts);
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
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
    if (r.raw) return route.fulfill({ status: 200, contentType: r.contentType, body: r.raw });
    route.fulfill({ status: r.status || 200, contentType: 'application/json', body: r.status === 204 ? '' : JSON.stringify(r.body) });
  });
  return { page, mock, ctx };
}

const shot = (page, name, opts = {}) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true, ...opts });
const settle = (page) => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(150));

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await playwright.chromium.launch();

  // 1. First-run setup
  {
    const { page, mock, ctx } = await newPage(browser, { needsSetup: true, loggedIn: false });
    await page.goto(`${ORIGIN}/admin/`); await settle(page);
    check(page.url().endsWith('#/setup'), 'redirects to #/setup when no admins');
    await shot(page, '01-setup');
    await page.fill('input[name=username]', 'manager');
    await page.fill('input[name=password]', 'short');
    await page.click('button[type=submit]');
    check(await page.isVisible('.alert-error'), 'setup validates password length');
    await page.fill('input[name=password]', 'password1'); await page.fill('input[name=confirm]', 'password1');
    await page.click('button[type=submit]'); await settle(page);
    check(page.url().endsWith('#/dashboard') && !mock.S.needsSetup, 'setup creates admin and opens dashboard');
    await ctx.close();
  }

  // 2. Login + all views
  const { page, mock } = await newPage(browser, { loggedIn: false });
  await page.goto(`${ORIGIN}/admin/#/entries`); await settle(page);
  check(page.url().includes('#/login'), 'unauthenticated → #/login');
  check(await page.evaluate(() => document.activeElement?.name === 'username'), 'login: username field has focus (router does not steal it)');
  await page.fill('input[name=username]', 'manager'); await page.fill('input[name=password]', 'wrong');
  await page.click('button[type=submit]'); await settle(page);
  check((await page.textContent('.alert-error')).includes('Wrong username'), 'bad login shows error');
  await shot(page, '02-login-error');
  await page.fill('input[name=password]', 'password1'); await page.click('button[type=submit]'); await settle(page);
  check(page.url().includes('#/entries'), 'login returns to the originally requested view');

  await page.goto(`${ORIGIN}/admin/#/dashboard`); await settle(page);
  check((await page.textContent('#view')).includes('Last backup failed'), 'dashboard shows failed backup');
  check(await page.locator('#who-in tbody tr').count() === 5, 'dashboard lists 5 clocked-in');
  const nFlagged = mock.S.entries.filter((e) => e.flagged && !e.deleted).length;
  check(nFlagged > 0 && await page.locator('#needs-review tbody tr.flagged').count() === Math.min(nFlagged, 10), 'dashboard lists flagged entries (flagged=1 without dates)');
  await shot(page, '03-dashboard');

  // Employees + badge capture
  await page.goto(`${ORIGIN}/admin/#/employees`); await settle(page);
  await shot(page, '04-employees');
  await page.click('.page-actions >> text=Add employee');
  {
    const inModal = () => page.evaluate(() => !!document.activeElement.closest('.modal'));
    let trapped = true;
    for (let i = 0; i < 30 && trapped; i++) { await page.keyboard.press('Tab'); trapped = await inModal(); }
    for (let i = 0; i < 30 && trapped; i++) { await page.keyboard.press('Shift+Tab'); trapped = await inModal(); }
    check(trapped && await page.evaluate(() => document.getElementById('app').inert), 'modal traps Tab/Shift+Tab focus and makes the app shell inert');
  }
  await page.fill('input[name=first_name]', 'Nina'); await page.fill('input[name=last_name]', 'Patel');
  await page.click('text=Scan badge now');
  check(await page.evaluate(() => document.activeElement.classList.contains('scan-input')), 'scan box is focused');
  await page.keyboard.type('0009998887', { delay: 8 }); await page.keyboard.press('Enter');
  check(await page.inputValue('#emp-badge') === '0009998887', 'Enter-terminated badge scan captured');
  check(await page.isVisible('.modal'), 'reader Enter did not submit the form');
  await page.click('text=Remove badge');
  await page.click('text=Scan badge now');
  await page.keyboard.type('0007776665', { delay: 8 }); await page.waitForTimeout(300);
  check(await page.inputValue('#emp-badge') === '0007776665', 'idle-terminated badge scan captured');
  await page.fill('input[name=pin]', '1234');
  await shot(page, '05-employee-modal');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  check((await page.textContent('.modal')).includes('PIN is already used'), 'DUPLICATE_PIN shown on PIN field');
  await page.fill('input[name=pin]', '4321');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  check(!(await page.isVisible('.modal')) && mock.S.employees.some((e) => e.badge_id === '0007776665'), 'employee created with badge');

  // Inactive employee: badge/PIN locked until Active is ticked in the same edit (409 EMPLOYEE_INACTIVE otherwise)
  await page.goto(`${ORIGIN}/admin/#/employees?active=0`); await settle(page);
  await page.locator('tbody tr:has-text("Taylor")').locator('text=Edit').click(); await settle(page);
  const locked = await page.evaluate(() => ['#emp-pin', '#emp-badge'].every((s) => document.querySelector(s).disabled)
    && [...document.querySelectorAll('.modal .input-row button')].every((b) => b.disabled));
  check(locked && await page.isVisible('.modal .lock-hint:has-text("Reactivate this employee to give them a badge or PIN.")'), 'inactive employee: PIN and badge disabled with helper line');
  check(await page.isVisible('.modal .deactivated-at:has-text("Deactivated")'), 'inactive employee modal shows deactivated_at');
  await shot(page, '20-employee-inactive-modal', { fullPage: false });
  await page.check('.modal input[name=active]');
  check(!(await page.isDisabled('#emp-pin')) && !(await page.isDisabled('#emp-badge')) && !(await page.isVisible('.modal .lock-hint')), 'ticking Active enables PIN and badge');
  await page.fill('input[name=pin]', '5678');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  const taylor = mock.S.employees.find((e) => e.last_name === 'Taylor');
  const reactCall = mock.S.calls.filter((c) => c.method === 'PATCH' && c.path === `/api/admin/employees/${taylor.id}`).pop();
  check(!(await page.isVisible('.modal')) && reactCall?.body.active === true && reactCall.body.pin === '5678' && taylor.active && taylor.has_pin, 're-activate + set PIN in one request');
  // Stale form: employee deactivated elsewhere while the edit was open → server 409 mapped to the same message
  await page.goto(`${ORIGIN}/admin/#/employees`); await settle(page);
  await page.locator('tbody tr:has-text("Smith")').locator('text=Edit').click(); await settle(page);
  const smith = mock.S.employees.find((e) => e.last_name === 'Smith');
  Object.assign(smith, { active: false, badge_id: null, has_pin: false });
  await page.fill('input[name=pin]', '2468');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  check((await page.textContent('.modal .alert-error')).includes('Reactivate this employee to give them a badge or PIN.') && !smith.has_pin, 'EMPLOYEE_INACTIVE (409) shown as the reactivate message');
  await page.keyboard.press('Escape');

  // Entries: edit flagged, reason modal on delete
  const today = new Date(); const from = new Date(today); from.setDate(from.getDate() - 30);
  const d = (x) => x.toLocaleDateString('sv-SE');
  await page.goto(`${ORIGIN}/admin/#/entries?from=${d(from)}&to=${d(today)}`); await settle(page);
  await shot(page, '06-entries', { fullPage: false });
  await page.locator('tr.flagged').first().locator('text=Edit').click();
  await page.fill('.modal input[name=clock_out]', await page.inputValue('.modal input[name=clock_out]').then((v) => v.replace(/T.*/, 'T17:00')));
  await page.click('.modal-actions .btn-primary');
  check((await page.textContent('.modal .alert-error')).includes('reason'), 'edit without reason is blocked');
  await shot(page, '07-entry-edit-modal', { fullPage: false });
  await page.fill('.modal textarea[name=reason]', 'Missed clock-out, left 5 PM per supervisor');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  const patchCall = mock.S.calls.filter((c) => c.method === 'PATCH' && c.path.startsWith('/api/admin/entries/')).pop();
  check(patchCall && patchCall.body.reason && /Z$/.test(patchCall.body.clock_out), 'PATCH sends reason + UTC ISO clock_out');
  await page.locator('tbody tr').first().locator('text=Delete').click();
  await page.click('.modal-actions .btn-danger');
  check(await page.isVisible('.modal .field-error:not([hidden])'), 'delete requires a reason');
  await shot(page, '08-reason-required-modal', { fullPage: false });
  await page.fill('.modal textarea[name=reason]', 'Duplicate entry'); await page.click('.modal-actions .btn-danger'); await settle(page);
  check(mock.S.calls.some((c) => c.method === 'DELETE' && c.body.reason === 'Duplicate entry'), 'DELETE sends reason');
  await page.click('.page-actions >> text=Add entry');
  await shot(page, '09-entry-add-modal', { fullPage: false });
  await page.keyboard.press('Escape');

  // Timesheets + print (Taylor was re-activated above: make them inactive since before the mock holiday again)
  Object.assign(mock.S.employees.find((e) => e.last_name === 'Taylor'), { active: false, has_pin: false, deactivated_at: new Date(Date.now() - 40 * 86400e3).toISOString() });
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page); // last full period has data
  await page.check('text=Show punches'); await settle(page);
  await shot(page, '10-timesheets');
  check(await page.locator('.ts-emp').count() >= 8, 'timesheet renders employee detail sections');
  {
    const hdr = await page.locator('.ts-summary thead th').allTextContents();
    const garcia = page.locator('.ts-summary tbody tr', { hasText: 'Garcia' });
    const gCells = await garcia.locator('td.num').allTextContents();
    const [pStart, pEnd] = (await page.inputValue('select[name=period]')).split('|');
    const g = mock.handle('GET', '/api/admin/reports/timesheet', { start: pStart, end: pEnd }, {}).body.employees.find((e) => e.name.startsWith('Garcia'));
    check(hdr.includes('Holiday') && hdr.includes('Paid total') && gCells.at(-2) === '8.00' && gCells.at(-1) === g.paid_total.toFixed(2), `timesheet summary: Holiday + Paid total columns (${gCells.slice(-3)})`);
    check(await page.locator('.ts-summary tfoot td').count() > 0 && await page.isVisible('.ts-holidays:has-text("Founders Day")'), 'timesheet lists the period\'s paid holidays above the summary');
    const sec = page.locator(`#emp-${g.employee_id}`);
    check(await sec.locator('th.hol .ts-hol-name').textContent() === 'Founders Day' && await sec.locator('tr.ts-hol-row td.num', { hasText: '8.00' }).count() === 1
      && (await sec.locator('.ts-emp-total').textContent()).includes('8.00 holiday'), 'daily grid labels the holiday day (name + hours) and the period total adds holiday');
    const susan = page.locator('.ts-summary tbody tr', { hasText: 'Moore' });
    check(await susan.count() === 1 && (await susan.locator('td.num').allTextContents()).at(-1) === '8.00', 'employee with only holiday hours is listed (8.00 paid)');
    check(await page.locator('.ts-summary tbody tr', { hasText: 'Taylor' }).count() === 0, 'employee deactivated before the holiday gets no holiday hours');
    // Overtime off (mock default): no OT columns, sub-headers, meta line or wording anywhere; Regular = worked hours
    const viewText = await page.textContent('#view');
    const smithTs = mock.handle('GET', '/api/admin/reports/timesheet', { start: pStart, end: pEnd }, {}).body.employees.find((e) => e.name.startsWith('Smith'));
    const sCells = await page.locator('.ts-summary tbody tr', { hasText: 'Smith' }).locator('td.num').allTextContents();
    const nW = await page.locator('.ts-summary thead th', { hasText: /^Week \d/ }).count();
    check(!/overtime|\bOT\b|\bReg\b/i.test(viewText) && await page.locator('.ts-summary thead tr').count() === 1 && sCells.length === nW + 3
      && sCells.at(-3) === smithTs.total.toFixed(2) && smithTs.overtime === 0, `OT off: timesheet has no overtime columns or text, Regular = worked (${sCells.at(-3)})`);
    check(await sec.locator('.ts-week').first().locator('thead th').count() === 11 && !(await page.textContent('.ts-meta')).includes('Overtime'), `OT off: daily grid has Regular/Holiday/Paid only, no "Overtime after" meta line`);
    await page.locator(`#emp-${g.employee_id}`).scrollIntoViewIfNeeded();
    await shot(page, '23-timesheet-holiday', { fullPage: false });
  }
  await page.emulateMedia({ media: 'print' });
  check(await page.isVisible('.ts-holidays') && await page.isVisible('.ts-summary th:has-text("Holiday")') && await page.isVisible('.ts-week th.hol'), 'print layout includes holiday line, Holiday column and labelled day');
  check(!/overtime|\bOT\b/i.test(await page.evaluate(() => document.getElementById('view').innerText)), 'OT off: print layout has no overtime');
  await shot(page, '11-timesheets-print');
  await page.pdf({ path: join(OUT, 'timesheets-print.pdf'), format: 'Letter' });
  await page.emulateMedia({ media: 'screen' });

  // Holidays: list by year, add (duplicate + invalid inline), edit, confirm delete, year picker
  await page.goto(`${ORIGIN}/admin/#/holidays`); await settle(page);
  const yr = new Date().getFullYear();
  const nYear = mock.S.holidays.filter((x) => x.date.startsWith(`${yr}-`)).length;
  check(await page.isVisible('#nav a.active[data-route=holidays]') && await page.inputValue('select[name=year]') === String(yr)
    && await page.locator('#view tbody tr').count() === nYear && await page.isVisible('.page-help:has-text("Use the date the office observes it")'), `holidays: current year listed by default (${nYear}) with help line`);
  check(!(await page.textContent('.page-help')).includes('overtime'), 'OT off: holidays help has no overtime wording');
  await shot(page, '24-holidays');
  await page.click('.page-actions >> text=Add holiday');
  check(await page.inputValue('#hol-hours') === '8' && await page.getAttribute('#hol-hours', 'step') === '0.25', 'holiday form: hours default 8, step 0.25');
  await page.fill('#hol-date', mock.S.founders); await page.fill('#hol-name', 'Duplicate day');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  check(await page.isVisible('#hol-err-date:has-text("already a holiday")') && await page.evaluate(() => document.activeElement.id === 'hol-date'), 'DUPLICATE_HOLIDAY shown inline on the date');
  const newDate = `${yr}-11-27`;
  await page.fill('#hol-date', mock.S.holidays.some((x) => x.date === newDate) ? `${yr}-11-30` : newDate);
  check(!(await page.isVisible('#hol-err-date')), 'date error clears on input');
  await page.fill('#hol-hours', '0.3');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  check(await page.isVisible('#hol-err-hours:has-text("quarter hours")'), 'INVALID_HOLIDAY (field hours) shown inline');
  await shot(page, '25-holiday-modal-error', { fullPage: false });
  await page.fill('#hol-hours', '8'); await page.fill('#hol-name', 'Day after Thanksgiving');
  await page.click('.modal-actions .btn-primary'); await settle(page);
  const added = mock.S.holidays.find((x) => x.name === 'Day after Thanksgiving');
  check(!(await page.isVisible('.modal')) && added && added.hours === 8 && await page.isVisible('#view tbody tr:has-text("Day after Thanksgiving")'), 'holiday added and listed');
  await page.locator('#view tbody tr', { hasText: 'Day after Thanksgiving' }).locator('text=Edit').click();
  await page.fill('#hol-hours', '4.5'); await page.click('.modal-actions .btn-primary'); await settle(page);
  const hp = mock.S.calls.filter((c) => c.method === 'PATCH' && c.path === `/api/admin/holidays/${added.id}`).pop();
  check(hp && JSON.stringify(hp.body) === '{"hours":4.5}' && added.hours === 4.5, 'holiday edit PATCHes only the changed field');
  await page.locator('#view tbody tr', { hasText: 'Day after Thanksgiving' }).locator('text=Delete').click();
  check(await page.isVisible('.modal:has-text("Delete holiday")'), 'delete asks for confirmation');
  await page.click('.modal-actions >> text=Cancel');
  check(mock.S.holidays.includes(added), 'cancel keeps the holiday');
  await page.locator('#view tbody tr', { hasText: 'Day after Thanksgiving' }).locator('text=Delete').click();
  await page.click('.modal-actions .btn-danger'); await settle(page);
  check(!mock.S.holidays.includes(added) && !(await page.isVisible('#view tbody tr:has-text("Day after Thanksgiving")')), 'holiday deleted after confirm');
  await page.selectOption('select[name=year]', String(yr + 2)); await settle(page);
  check(mock.S.calls.some((c) => c.path === '/api/admin/holidays' && c.q.year === String(yr + 2)) && await page.isVisible('tr.empty:has-text("No holidays in")') && page.url().includes(`year=${yr + 2}`), 'year picker loads another year (empty state)');

  for (const [hash, name] of [['exports', '12-exports'], ['settings', '13-settings'], ['audit', '14-audit'], ['admins', '15-admins']]) {
    await page.goto(`${ORIGIN}/admin/#/${hash}`); await settle(page);
    await shot(page, name);
  }
  await page.goto(`${ORIGIN}/admin/#/exports`); await settle(page);
  check(await page.isVisible('text=Holiday Hours') && (await page.textContent('#view')).includes('Regular Hours, Holiday Hours, Total Hours')
    && !/overtime/i.test(await page.textContent('#view')), 'OT off: exports lists payroll columns without Overtime Hours (Total = Regular + Holiday)');
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  // Overtime switch: off by default, threshold + overtime hints hidden; on reveals them
  const sw = 'input[name=ot_enabled]';
  check(await page.getAttribute(sw, 'role') === 'switch' && !(await page.isChecked(sw)) && !(await page.isVisible('input[name=ot_weekly_threshold_hours]'))
    && !(await page.isVisible('text=Overtime is calculated per work week.')) && await page.isVisible('.switch-state:has-text("Off")'), 'settings: "Calculate overtime" switch off, threshold and OT hints hidden');
  await page.evaluate(() => document.querySelector('label.switch').scrollIntoView({ block: 'center' }));
  await shot(page, '26-settings-ot-off', { fullPage: false });
  await page.click('label.switch');
  check(await page.isChecked(sw) && await page.isVisible('input[name=ot_weekly_threshold_hours]') && await page.isVisible('text=Overtime is calculated per work week.'), 'switch on shows threshold field and OT hints');
  mock.S.forceSettingError = { field: 'ot_enabled', message: 'Calculate overtime must be true or false.' };
  await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('#err-ot_enabled:has-text("true or false")') && await page.evaluate(() => document.activeElement.name === 'ot_enabled'), 'ot_enabled 400 INVALID_SETTING shown inline on the switch');
  mock.S.forceSettingError = null;
  await page.locator('input[name=ot_weekly_threshold_hours]').scrollIntoViewIfNeeded();
  await shot(page, '27-settings-ot-on', { fullPage: false });
  await page.fill('input[name=backup_keep]', '0'); await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('.field-error:has-text("at least 1")'), 'INVALID_SETTING shown on the field');
  check((await page.textContent('.ann-count')) === `${mock.S.settings.announcement.length} / 200`
    && (await page.textContent('.ann-text')) === mock.S.settings.announcement, 'announcement counter + kiosk preview show the saved text');
  await page.fill('textarea[name=announcement]', 'Parking lot closed Monday. '.repeat(10));
  const ann = await page.evaluate(() => ({ len: document.querySelector('textarea[name=announcement]').value.length, count: document.querySelector('.ann-count').textContent, cut: !document.querySelector('.ann-cut').hidden }));
  check(ann.len === 200 && ann.count === '200 / 200' && ann.cut, `announcement capped at 200 with live counter and "cut off" note (${JSON.stringify(ann)})`);
  await shot(page, '21-settings-announcement', { fullPage: false });
  await page.fill('textarea[name=announcement]', 'Staff meeting Friday 8:30 AM in the break room.');
  await page.fill('input[name=backup_keep]', '20'); await page.fill('input[name=backup_dir]', 'backups'); await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('#err-backup_dir:has-text("full path")') && await page.evaluate(() => document.activeElement.name === 'backup_dir'), 'backup_dir 400 INVALID_SETTING shown inline on the field');
  await page.fill('input[name=backup_dir]', 'D:\\PunchClockBackups');
  await page.evaluate(() => { const i = document.querySelector('input[name=ot_weekly_threshold_hours]'); i.value = '40.5'; i.dispatchEvent(new Event('input')); });
  await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('#err-ot_weekly_threshold_hours:has-text("whole number")') && await page.getAttribute('input[name=ot_weekly_threshold_hours]', 'step') === '1', 'OT threshold: step 1, 400 INVALID_SETTING shown inline');
  await page.fill('input[name=ot_weekly_threshold_hours]', '40');
  check(!(await page.isVisible('#err-backup_dir')), 'field error clears when the field is edited');
  await page.fill('input[name=backup_keep]', '20'); await page.fill('input[name=company_name]', 'Acme Dental'); await page.click('text=Save settings'); await settle(page);
  check(mock.S.settings.backup_keep === 20 && (await page.textContent('#brand-name')) === 'Acme Dental', 'settings saved + brand updated');
  check(mock.S.settings.ot_enabled === true && !(await page.isVisible('#err-ot_enabled')), 'ot_enabled: true saved with the other settings');

  // Overtime on: timesheet regains Reg/OT per week, Overtime column, meta line and wording; exports + holidays mention it
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  {
    const hdr = await page.locator('.ts-summary thead th').allTextContents();
    const smithRow = page.locator('.ts-summary tbody tr', { hasText: 'Smith' });
    check(hdr.includes('Overtime') && hdr.includes('Reg') && hdr.includes('OT') && await page.locator('.ts-summary thead tr').count() === 2
      && await smithRow.locator('td.ot').count() > 0 && (await page.textContent('.ts-meta')).includes('Overtime after 40 h per week'), 'OT on: timesheet shows Reg/OT per week, Overtime column and threshold');
    check(await page.locator('.ts-week thead th', { hasText: /^OT$/ }).count() > 0 && (await page.textContent('.ts-emp-total')).includes('overtime')
      && (await page.textContent('.ts-holidays')).includes('toward overtime') && await page.locator('.ts-summary tfoot td').count() === 2 + 2 * 2 + 5, 'OT on: daily grid OT column, period total and holiday note mention overtime');
    await shot(page, '28-timesheets-ot-on');
    await page.emulateMedia({ media: 'print' });
    check(await page.isVisible('.ts-summary th:has-text("Overtime")') && await page.isVisible('.ts-meta:has-text("Overtime after")'), 'OT on: print layout shows overtime');
    await shot(page, '29-timesheets-print-ot-on');
    await page.emulateMedia({ media: 'screen' });
  }
  await page.goto(`${ORIGIN}/admin/#/exports`); await settle(page);
  check((await page.textContent('#view')).includes('Regular Hours, Overtime Hours, Holiday Hours, Total Hours') && (await page.textContent('#view')).includes('Regular + Overtime + Holiday'), 'OT on: exports lists Overtime Hours');
  await page.goto(`${ORIGIN}/admin/#/holidays`); await settle(page);
  check((await page.textContent('.page-help')).includes("don't count toward overtime"), 'OT on: holidays help mentions overtime');
  // Switch off again: threshold hidden and never sent (saved value kept)
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  await page.fill('input[name=ot_weekly_threshold_hours]', '45');
  await page.click('label.switch');
  check(!(await page.isVisible('input[name=ot_weekly_threshold_hours]')), 'switch off hides the threshold again');
  await page.click('text=Save settings'); await settle(page);
  const offCall = mock.S.calls.filter((c) => c.method === 'PATCH' && c.path === '/api/admin/settings').pop();
  check(JSON.stringify(offCall.body) === '{"ot_enabled":false}' && mock.S.settings.ot_weekly_threshold_hours === 40 && mock.S.settings.ot_enabled === false, `OT off saved alone, threshold kept (${JSON.stringify(offCall.body)})`);
  await page.click('label.switch'); await page.click('text=Save settings'); await settle(page); // back on for the long-name checks (widest timesheet)
  await page.goto(`${ORIGIN}/admin/#/admins`); await settle(page);
  await page.click('.page-actions >> text=Add admin');
  await shot(page, '16-admin-add-modal', { fullPage: false });
  await page.keyboard.press('Escape');

  await page.waitForTimeout(3500);
  check(await page.locator('#toasts .toast').count() === 0, 'toasts auto-dismiss');

  // 100-character names: no page-level horizontal scroll, tables fit (1366 then 1024)
  const LONG = 'Wolfeschlegelsteinhausenbergerdorffvoralternwarengewissenhaftschaferswessenschafewarenwohlgepflegerin'.slice(0, 100);
  mock.S.audit.unshift({ id: 999, ts: new Date().toISOString(), admin_id: 7, admin_username: 'x'.repeat(64), action: 'employee.update', entity: 'employee', entity_id: 1,
    before_json: JSON.stringify({ first_name: 'Maria', last_name: 'Garcia' }), after_json: JSON.stringify({ first_name: LONG, last_name: LONG }), reason: LONG });
  Object.assign(mock.S.employees[0], { first_name: LONG, last_name: 'Konstantinopoulou-Papadimitriou van der Westhuizen-Oyelaran y Montenegro de la Vega III'.slice(0, 100), employee_code: 'C'.repeat(50) });
  for (const vw of [1366, 1024]) {
    await page.setViewportSize({ width: vw, height: 768 });
    for (const hash of ['dashboard', 'employees', 'entries', 'timesheets', 'exports', 'audit', 'holidays']) {
      await page.goto(`${ORIGIN}/admin/#/${hash}`); await settle(page);
      const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
        wide: [...document.querySelectorAll('table')].filter((t) => t.getBoundingClientRect().right > innerWidth + 1).length }));
      check(r.sw <= r.cw && !r.wide, `${hash} @${vw}: 100-char names cause no horizontal scroll (${JSON.stringify(r)})`);
      if (hash === 'employees') await shot(page, `22-employees-long-${vw}`, { fullPage: false });
    }
  }
  await page.goto(`${ORIGIN}/admin/#/employees`); await settle(page);
  await page.locator('tr', { hasText: LONG.slice(0, 20) }).first().locator('button', { hasText: 'Edit' }).click();
  await page.waitForSelector('.modal-x');
  const head = await page.evaluate(() => { const x = document.querySelector('.modal-x').getBoundingClientRect(); const m = document.querySelector('.modal').getBoundingClientRect(); return x.right <= m.right && x.right <= innerWidth && document.querySelector('.modal').scrollWidth <= document.querySelector('.modal').clientWidth + 1; });
  check(head, 'long-name edit modal: title wraps, × stays visible');
  await page.keyboard.press('Escape');

  // 1024 wide
  await page.setViewportSize({ width: 1024, height: 768 });
  for (const [hash, name] of [['entries', '17-entries-1024'], ['timesheets', '18-timesheets-1024'], ['dashboard', '19-dashboard-1024']]) {
    await page.goto(`${ORIGIN}/admin/#/${hash}`); await settle(page);
    await shot(page, name, { fullPage: false });
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    check(sw <= 1024, `${hash} has no horizontal scroll at 1024 (scrollWidth ${sw})`);
  }

  // CSV export: logged in → download; expired session → login page, nothing saved
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${ORIGIN}/admin/#/exports`); await settle(page);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('text=Export payroll CSV')]);
  check(dl && /payroll\.csv/.test(dl.suggestedFilename() + dl.url()), 'Export payroll CSV downloads after session check');
  check(mock.S.calls.filter((c) => c.path === '/api/admin/me').length > 0, 'CSV export checks GET /api/admin/me first');
  mock.S.loggedIn = false;
  let dl2 = null;
  page.once('download', (x) => { dl2 = x; });
  await page.click('text=Export punches CSV'); await settle(page);
  check(page.url().includes('#/login') && !dl2, 'CSV export with expired session → #/login, no file saved');
  mock.S.loggedIn = true;

  // Session expiry mid-use
  mock.S.loggedIn = false;
  await page.goto(`${ORIGIN}/admin/#/employees`); await page.click('text=Log out').catch(() => {});
  await page.evaluate(() => { location.hash = '#/audit'; }); await settle(page);
  check(page.url().includes('#/login'), 'expired session → #/login');

  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nAll checks passed.');
  process.exit(problems.length ? 1 : 0);
}

main().catch((e) => { console.error(e); console.log(problems.join('\n')); process.exit(1); });
