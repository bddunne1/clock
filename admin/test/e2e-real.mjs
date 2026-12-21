// End-to-end test of the admin SPA against the REAL backend (node server/src/index.js).
// Fresh temp data dir + random free port; drives the UI with Playwright; cleans up after itself.
// Usage: node admin/test/e2e-real.mjs [screenshotDir]   (takes ~2-4 min: waits for the auto clock-out tick)
import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, sleep, state, cleanup, startServer, adminsBackupLogout } from './e2e-lib.mjs';
import { ptoSteps } from './e2e-pto.mjs'; import { vacationSteps } from './e2e-vacation.mjs';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/node-tools/node_modules/playwright'); }

const OUT = process.argv[2] || join(tmpdir(), 'punchclock-admin-e2e-shots');
const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); return cond; };
const ymd = (d) => d.toLocaleDateString('sv-SE');
const hm = (d) => d.toTimeString().slice(0, 5);
const fmt12 = (d) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// docs/API.md "Pay rules": defaults close 17:00 / Fri 14:30, grace 10, lunch 30 after 6 h (Fri after 7 h, since 2026-12-21).
// Alvarez yesterday 9:00–5:30 PM: since 2026-12-18 a clock-out after closing is paid as punched (8.5 h), minus 30 min lunch
// (8.5 h is over both thresholds, so Fridays too).
const paidYest = (d, lunch = true) => (lunch ? 8 : 8.5);

async function main() {
  await mkdir(OUT, { recursive: true });
  const ORIGIN = await startServer();
  const browser = state.browser = await playwright.chromium.launch();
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
    return dl ? { name: dl.suggestedFilename(), buf: await readFile(await dl.path()) } : null;
  };
  /** Raw GET with the session cookie: status + headers only. */
  const head = (path) => page.evaluate(async (p) => { const r = await fetch(p); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition') }; }, path);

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
  const tsDay = async () => (await api('GET', `/admin/reports/timesheet?start=${yest}&end=${yest}&employee_id=${A}`)).body.employees[0]?.weeks.flatMap((w) => w.days).find((d) => d.date === yest);
  await addEntry('18:00', '19:00', 'e2e: second entry');
  const before = await tsDay();
  const rowTimes = await page.$$eval('#view tbody tr', (rs) => rs.map((tr) => tr.cells[1].textContent.trim()));
  check(rowTimes.join('|') === '6:00 PM|9:00 AM' && (await page.textContent('#view tbody tr.just-saved')).includes('6:00 PM'), `time entries newest first, added row highlighted (${rowTimes.join(', ')})`);
  await page.locator('#view tbody tr', { hasText: '6:00 PM' }).locator('text=Delete').click();
  await page.fill('.modal textarea[name=reason]', 'e2e: duplicate entry');
  await page.click('.modal-actions .btn-danger'); await settle();
  const after = await tsDay();
  check(await page.locator('#view tbody tr').count() === 1, 'entry deleted with a reason');
  check(before && after && before.hours === 9.5 && after.hours === paidYest(yest), `delete drops the timesheet hours (${before && before.hours} → ${after && after.hours})`);
  // Delete from the Timesheets punch list too (Show punches → Delete, reason required)
  await addEntry('19:30', '20:00', 'e2e: third entry');
  await go(`timesheets?start=${yest}&end=${yest}&employee_id=${A}&punches=1`);
  const tsRow = page.locator(`#emp-${A} .ts-punches tbody tr`, { hasText: '7:30 PM' });
  const paidBefore = (await page.textContent(`#emp-${A} .ts-emp-total strong`)).trim();
  await tsRow.locator('button:has-text("Delete")').click();
  await page.fill('.modal textarea[name=reason]', 'e2e: deleted from the timesheet');
  await page.click('.modal-actions .btn-danger'); await settle();
  const paidAfter = (await page.textContent(`#emp-${A} .ts-emp-total strong`)).trim();
  check(await tsRow.count() === 0 && await page.locator(`#emp-${A} .ts-punches tbody tr`).count() === 1 && paidAfter === `${paidYest(yest).toFixed(2)} paid hours`
    && (await api('GET', `/admin/entries?employee_id=${A}&from=${yest}&to=${yest}`)).body.entries.length === 1, `timesheet punch Delete: gone from the list, paid ${paidBefore} → ${paidAfter}`);
  await shot('e2e-03b-timesheet-punch-deleted');
  await go('audit');
  const audit = await view();
  check(['e2e: forgot to clock in', 'e2e: left at 5:30 per supervisor', 'e2e: duplicate entry'].every((r) => audit.includes(r))
    && /entry create/.test(audit) && /entry update/.test(audit) && /entry delete/.test(audit) && audit.includes('e2e: deleted from the timesheet'), 'audit log shows add, edit and delete with reasons');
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
  // Timesheet: the auto clock-out is paid up to the auto clock-out time (2026-12-18), warned as a missed punch with a Fix link to Time entries
  const auto = flagged[0];
  const autoDate = ymd(new Date(auto.clock_in));
  const chenTs = (await api('GET', `/admin/reports/timesheet?start=${autoDate}&end=${autoDate}&employee_id=${emp.Chen.id}`)).body.employees[0];
  const chenDay = chenTs && chenTs.weeks.flatMap((w) => w.days).find((d) => d.date === autoDate);
  const autoEn = chenTs && chenTs.entries.find((x) => x.id === auto.id);
  const paidTo = chenDay && chenDay.clock_out_rounded ? chenDay.clock_out_rounded.to : auto.clock_out; // rounded only if it fell in 4:50–4:59
  check(chenDay && autoEn && autoEn.paid_clock_out === paidTo && chenDay.punched_hours === auto.hours, `auto clock-out day paid up to the auto clock-out ${fmt12(new Date(auto.clock_out))} (${chenDay && chenDay.hours} h)`);
  await go(`timesheets?employee_id=${emp.Chen.id}&punches=1`);
  const sumTxt = (await page.textContent(`#emp-${emp.Chen.id} .ts-adj-sum .adj-missed`) || '').replace(/\s/g, ' ');
  check(new RegExp(`^1 missed punch \\(\\w{3}\\): paid to ${fmt12(new Date(paidTo))} unless edited$`).test(sumTxt), `collapsed Pay rules row warns: ${sumTxt}`);
  await page.click(`#emp-${emp.Chen.id} .ts-adj-sum a.adj-fix`); await settle();
  const fixRow = page.locator('#view tbody tr.flagged');
  check(page.url().includes(`#/entries?employee_id=${emp.Chen.id}`) && await fixRow.count() === 1 && await fixRow.locator('button:has-text("Edit")').isVisible() && await fixRow.locator('button:has-text("Delete")').isVisible(),
    '"Fix punch" opens Time entries on that punch (Edit / Delete)');
  await shot('e2e-04b-fix-punch');
  const p1 = await punch('badge', '0001234567'), p2 = await punch('pin', '4321');
  check(p1.status === 200 && p1.body.action === 'IN' && p2.status === 200 && p2.body.action === 'IN', 'kiosk punches IN by badge and PIN');
  await go('dashboard');
  const whoIn = await page.textContent('#who-in');
  check(await page.locator('#who-in tbody tr').count() === 2 && ['Alvarez', 'Brown'].every((n) => whoIn.includes(n)) && !whoIn.includes('Chen'), "Who's in now shows the 2 kiosk punches (auto-closed entry gone)");
  check(/Brown/.test(await page.textContent('#who-in tbody tr:first-child')), "Who's in now: latest clock-in (Brown, PIN) on top");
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

  // 7b. PTO bank on Cara Chen (P3.7): add, record use, negative → warning → Save anyway, edit, delete, list column (e2e-pto.mjs)
  const periods = (await api('GET', '/admin/periods?count=2')).body.periods;
  const cur = periods.find((p) => p.current);
  const tomorrow = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  const ptoDay = yest >= cur.start ? yest : tomorrow; // in the current period, no punches, not the holiday
  const C = emp.Chen.id;
  await ptoSteps({ page, check, go, api, settle, shot, C, ptoDay, todayStr });
  await vacationSteps({ page, check, go, api, settle, shot, C, ptoDay }); // 7c. vacation bank: leaves a half day (4 h) on ptoDay

  // 8. Timesheets (current period, pay rules applied, PTO) + Excel download via the UI; CSV routes are gone
  await go('timesheets');
  const anaRow = (await page.locator('.ts-summary tbody tr:has-text("Alvarez") td').allTextContents()).join(' ');
  const inCur = yest >= cur.start;
  const expectA = (inCur ? paidYest(yest) : 0).toFixed(2);
  const anaNums = anaRow.trim().split(/\s+/);
  check(anaNums.includes(expectA), `timesheet paid hours for Alvarez is ${expectA} after pay rules (row: ${anaRow.replace(/\s+/g, ' ').trim()})`);
  const paidA = (Number(expectA) + 7.5).toFixed(2);
  const hdrs = await page.locator('.ts-summary thead th').allTextContents();
  check(hdrs.includes('Holiday') && hdrs.includes('Paid total') && anaNums.includes('7.50') && anaNums.includes(paidA), `timesheet: Alvarez has 7.50 holiday and ${paidA} paid total`);
  check(!hdrs.some((x) => /^(Overtime|OT|Reg)$/.test(x.trim())) && !/overtime/i.test(await view()), 'overtime off (default): timesheet has no overtime columns or text');
  check(await page.isVisible('.ts-holidays:has-text("E2E Day")') && await page.locator('.ts-week th.hol .ts-hol-name', { hasText: 'E2E Day' }).count() >= 1, 'timesheet labels the holiday (period line + daily grid)');
  const benTs = page.locator('.ts-summary tbody tr', { hasText: 'Brown' });
  check(!(await benTs.count()) || !(await benTs.locator('td.num').allTextContents()).includes('7.50'), 'employee deactivated on the holiday is not paid for it');
  check((await view()).includes('still in'), 'timesheet notes open entries (still in)');
  check(await page.textContent('.ts-rules') === 'First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 from 8:40 · Clock-outs 4:50–4:59 paid to 4:50 (Fri 2:20–2:29 → 2:20), after closing as punched · 30 min lunch on days over 6 h (Fri over 7 h)', `rules line from data.rules (${await page.textContent('.ts-rules')})`);
  if (inCur) {
    const notes = (await page.locator(`#emp-${A} .ts-adj`).allTextContents()).join(' | ').replace(/\s/g, ' '); // collapsed rows still hold the detail text
    check(!notes.includes('Out 5:30 PM') && notes.includes('Short lunch: −30 min (30 min required)'), `Alvarez day notes: 5:30 PM clock-out not rounded, lunch (${notes})`);
  }
  const anaEntry = (await api('GET', `/admin/reports/timesheet?start=${yest}&end=${yest}&employee_id=${A}`)).body.employees[0]?.entries[0];
  check(anaEntry && anaEntry.paid_clock_out === anaEntry.clock_out && new Date(anaEntry.clock_out).getHours() === 17, `entry paid_clock_out = clock_out 5:30 PM, paid as punched (${anaEntry && anaEntry.paid_clock_out})`);
  await shot('e2e-05-timesheets');
  const tsChen = (await api('GET', `/admin/reports/timesheet?start=${cur.start}&end=${cur.end}`)).body.employees.find((e) => e.employee_id === C);
  const r2 = (n) => Math.round(n * 100) / 100;
  check(tsChen && tsChen.pto === 8 && tsChen.vacation === 4 && tsChen.paid_total === r2(tsChen.regular + tsChen.overtime + tsChen.holiday + 8 + 4), `API timesheet: Chen pto 8 + vacation 4, paid_total includes them (${tsChen && tsChen.paid_total})`);
  const chenCells = await page.locator('.ts-summary tbody tr', { hasText: 'Chen' }).locator('td.num').allTextContents();
  const chenSec = page.locator(`#emp-${C}`);
  check(chenCells.at(-3) === '8.00' && chenCells.at(-1) === tsChen.paid_total.toFixed(2) && await chenSec.locator('tr.ts-pto-row td.num', { hasText: '8.00' }).count() === 1
    && (await chenSec.locator('.ts-emp-total').textContent()).includes('8.00 PTO'), `timesheet: Chen PTO 8.00 (summary, daily row, period total), paid ${chenCells.at(-1)}`);
  check(chenCells.at(-2) === '4.00' && await chenSec.locator('tr.ts-vac-row td.num', { hasText: '4.00' }).count() === 1 && (await chenSec.locator('.ts-emp-total').textContent()).includes('4.00 vacation'),
    'timesheet: Chen vacation 4.00 (summary Vacation column, daily Vacation row, period total)');
  const xl = await download('.page-actions >> text=Download Excel');
  check(xl && xl.name === `timesheet-${cur.start}-to-${cur.end}.xlsx` && xl.buf.subarray(0, 2).toString() === 'PK', `Download Excel saves ${xl && xl.name} (zip)`);
  try { // backend's test-only reader: header row 4 ends Worked, Holiday, PTO, Vacation, Total (OT off); PTO in the Chen row; Total includes it
    const X = await import(join(ROOT, 'server/test/helpers/xlsx.js')), wb = X.readXlsx(xl.buf), hdr = X.rowValues(wb.cells, 4);
    const rows = Array.from({ length: 40 }, (_, i) => X.rowValues(wb.cells, i + 5)), chenX = rows.find((r) => r[0] === 'Chen, Cara');
    check(wb.sheet.includes('Alvarez, Ana') && hdr.slice(-5).join('|') === 'Worked|Holiday|PTO|Vacation|Total', `xlsx header ends Worked, Holiday, PTO, Vacation, Total (${hdr.slice(-5)})`);
    check(chenX && chenX.at(-3) === 8 && chenX.at(-2) === 4 && Math.abs(chenX.at(-1) - tsChen.paid_total) < 0.005, `xlsx: Chen PTO 8, Vacation 4, Total ${chenX && chenX.at(-1)} = paid total`);
  } catch (e) { console.log(`(xlsx content check skipped: ${e.message})`); }
  const xh = await head(`/api/admin/export/timesheet.xlsx?start=${cur.start}&end=${cur.end}`);
  check(xh.status === 200 && xh.type === XLSX_TYPE && xh.disp === `attachment; filename="timesheet-${cur.start}-to-${cur.end}.xlsx"`, `timesheet.xlsx: 200, xlsx type, attachment filename (${JSON.stringify(xh)})`);
  check((await head('/api/admin/export/timesheet.xlsx?start=bad&end=2026-01-01')).status === 400, 'timesheet.xlsx with bad dates → 400');
  const csv = [await head(`/api/admin/export/payroll.csv?start=${cur.start}&end=${cur.end}`), await head(`/api/admin/export/punches.csv?start=${cur.start}&end=${cur.end}`)];
  check(csv.every((r) => r.status === 404), `payroll.csv and punches.csv are gone (${csv.map((r) => r.status)})`);
  for (const h of ['timesheets', 'exports', 'entries']) {
    await go(h);
    check(!(await page.$('a[href*=".csv"]')) && !/\bCSV\b/.test(await view()), `${h}: no CSV links or wording`);
  }

  // 9. Settings: pay rules (grace 0, lunch off; error inline), week starts Monday, overtime on → timesheets reflect it
  await go('settings');
  check(!(await page.$('[name=rounding_minutes]')) && await page.inputValue('input[name=close_time]') === '17:00' && await page.inputValue('input[name=close_grace_minutes]') === '10', 'settings: no rounding field; pay rules show server defaults');
  check(!(await page.isChecked('input[name=ot_enabled]')) && !(await page.isVisible('input[name=ot_weekly_threshold_hours]')), 'settings: overtime switch off by default, threshold hidden');
  check(await page.inputValue('input[name=lunch_after_hours_friday]') === '7', 'settings: Friday lunch threshold shows the server default 7');
  await page.fill('input[name=lunch_after_hours_friday]', '25');
  await page.click('text=Save settings'); await settle();
  check(await page.isVisible('#err-lunch_after_hours_friday:not([hidden])'), `real INVALID_SETTING for lunch_after_hours_friday shown inline (${await page.textContent('#err-lunch_after_hours_friday')})`);
  await page.fill('input[name=lunch_after_hours_friday]', '7');
  await page.fill('input[name=close_grace_minutes]', '200');
  await page.click('text=Save settings'); await settle();
  check(await page.isVisible('#err-close_grace_minutes:not([hidden])'), `real INVALID_SETTING for close_grace_minutes shown inline (${await page.textContent('#err-close_grace_minutes')})`);
  await page.fill('input[name=close_grace_minutes]', '0');
  await page.fill('input[name=lunch_minutes]', '0');
  await page.selectOption('select[name=week_start_day]', '1');
  await page.click('label.switch');
  check(await page.isVisible('input[name=ot_weekly_threshold_hours]') && !(await page.isVisible('input[name=lunch_after_hours]')) && !(await page.isVisible('input[name=lunch_after_hours_friday]')), 'overtime on shows the threshold; lunch 0 hides both lunch thresholds');
  await page.click('text=Save settings'); await settle();
  const st = (await api('GET', '/admin/settings')).body.settings;
  check(st.close_grace_minutes === 0 && st.lunch_minutes === 0 && st.lunch_after_hours === 6 && st.lunch_after_hours_friday === 7 && st.week_start_day === 1 && st.ot_enabled === true && !('rounding_minutes' in st), 'settings saved (grace 0, lunch off, week start Monday, overtime on)');
  await go('timesheets');
  const ts = await view();
  const curNew = (await api('GET', '/admin/periods?count=2')).body.periods.find((p) => p.current);
  const rep = (await api('GET', `/admin/reports/timesheet?start=${curNew.start}&end=${curNew.end}`)).body;
  const monday = (d) => new Date(`${d}T12:00`).getDay() === 1;
  check(await page.textContent('.ts-rules') === 'First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 from 8:40 · Clock-outs paid as punched' && monday(curNew.start) && rep.employees.every((e) => e.weeks.every((w) => monday(w.week_start))),
    `rules line follows settings, Monday weeks (${await page.textContent('.ts-rules')})`);
  const day = (await api('GET', `/admin/reports/timesheet?start=${yest}&end=${yest}&employee_id=${A}`)).body.employees[0]?.weeks.flatMap((w) => w.days).find((d) => d.date === yest);
  check(day && day.hours === paidYest(yest, false) && day.punched_hours === 8.5 && day.lunch_deducted_minutes === 0, `lunch off: Alvarez yesterday paid ${day && day.hours} (punched ${day && day.punched_hours})`);
  const otHdrs = await page.locator('.ts-summary thead th').allTextContents();
  check(rep.ot_enabled === true && otHdrs.includes('Overtime') && otHdrs.includes('OT') && ts.includes(`Overtime after ${st.ot_weekly_threshold_hours} h per week`), 'overtime on: timesheet shows Reg/OT, Overtime column and threshold');
  await shot('e2e-06-timesheets-rules-ot');

  await adminsBackupLogout({ page, ORIGIN, check, go, view, api, settle });

  // 13. Expired session: log in, clear the cookie, Excel button → login, nothing saved
  await page.fill('input[name=username]', 'manager'); await page.fill('input[name=password]', 'password1');
  await page.click('button[type=submit]'); await settle();
  await go('timesheets');
  await ctx.clearCookies();
  const dl = await download('.page-actions >> text=Download Excel');
  await settle();
  check(!dl && page.url().includes('#/login'), 'expired session: Download Excel goes to login, no file saved');

  check(sharedBad.length === 0, `no failed /shared requests ${sharedBad.join(', ')}`);
}

let failed = false;
try { await main(); } catch (e) { failed = true; console.error(e); }
await cleanup();
const n = problems.length + (failed ? 1 : 0);
console.log(n ? `\n${problems.length} problem(s)${failed ? ' + crash' : ''}:\n- ${problems.join('\n- ')}` : '\nAll checks passed.');
process.exit(n ? 1 : 0);
