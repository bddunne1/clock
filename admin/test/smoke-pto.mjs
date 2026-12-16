// PTO bank UI checks (P3.7), run from smoke.mjs on a fresh mock. See docs/API.md "PTO bank".
// Uses the fixed fake clock from smoke-lib (TODAY/NOW), never the real date.
import { TODAY, NOW } from './smoke-lib.mjs';
const MINUS = '−';

export async function ptoSmoke({ browser, newPage, check, shot, settle, ORIGIN }) {
  const { page, mock, ctx } = await newPage(browser, {});
  const S = mock.S;
  const garcia = S.employees.find((e) => e.last_name === 'Garcia');
  const bal = () => mock.handle('GET', `/api/admin/employees/${garcia.id}/pto`, {}, {}).body.balance;
  const calls = (method, re) => S.calls.filter((c) => c.method === method && re.test(c.path));
  const today = TODAY;
  const balText = () => page.textContent('.modal .pto-balance .pto-bal');

  // Employees list: PTO left column, negative in the danger color
  await page.goto(`${ORIGIN}/admin/#/employees`); await settle(page);
  const hdr = await page.locator('#view thead th').allTextContents();
  const gRow = page.locator('#view tbody tr', { hasText: 'Garcia' });
  const jCell = page.locator('#view tbody tr', { hasText: 'Johnson' }).locator('td.pto-col .pto-bal');
  check(hdr.includes('PTO left') && (await gRow.locator('td.pto-col').textContent()) === '72 h'
    && (await jCell.textContent()) === `${MINUS}4 h` && await jCell.evaluate((el) => el.classList.contains('pto-neg') && getComputedStyle(el).color === 'rgb(242, 122, 110)'),
  'employees: PTO left column (72 h; −4 h in the danger color)');
  await shot(page, '36-employees-pto', { fullPage: false });

  // Create form has no PTO section
  await page.click('.page-actions >> text=Add employee');
  check(await page.isVisible('.modal') && await page.locator('.modal .pto-section').count() === 0, 'add-employee form has no PTO section');
  await page.keyboard.press('Escape');

  // Employee page: PTO section with balance + entries
  await gRow.locator('text=Edit').click(); await settle(page);
  check(await page.isVisible('.modal .pto-section') && (await balText()) === '72 h' && await page.locator('.modal .pto-list tbody tr.pto-row').count() === 2
    && await page.isVisible('.modal .pto-list tr.pto-use:has-text("Used")') && await page.isVisible('.modal .pto-list tr.pto-add:has-text("Added")')
    && await page.isVisible('.modal .pto-list td:has-text("manager")'), 'employee modal: PTO balance and entries (Used/Added, entered by)');
  await shot(page, '37-employee-pto', { fullPage: false });

  // Record PTO used on a free future weekday (no warnings)
  let free = new Date(NOW); free.setDate(free.getDate() + 7);
  const ds = (d) => d.toLocaleDateString('sv-SE');
  while ([0, 6].includes(free.getDay()) || S.holidays.some((x) => x.date === ds(free))) free.setDate(free.getDate() + 1);
  await page.click('.modal .pto-use');
  check(await page.inputValue('#pto-date') === today && await page.inputValue('#pto-hours') === '8' && await page.getAttribute('#pto-hours', 'step') === '0.25', 'record PTO used: date defaults to today, hours 8, step 0.25');
  await page.fill('#pto-date', ds(free)); await page.fill('#pto-note', 'Dentist');
  await page.click('.modal:has(#pto-date) .modal-actions .btn-primary'); await settle(page);
  const p1 = calls('POST', /\/pto$/).pop();
  check(!(await page.isVisible('#pto-date')) && p1 && p1.body.kind === 'use' && p1.body.hours === 8 && p1.body.date === ds(free) && p1.body.note === 'Dentist' && !p1.body.confirm
    && (await balText()) === '64 h' && await page.isVisible('.modal .pto-list tr:has-text("Dentist")'), 'record PTO used: POST kind use, balance refreshed to 64 h, entry listed');

  // Add / remove hours: invalid quarter hours inline, then −16 (typographic minus parsed)
  await page.click('.modal .pto-add');
  check(await page.isVisible('.modal .hint:has-text("+80 annual grant")'), 'add/remove form shows the +80 / −16 helper');
  const nPost = calls('POST', /\/pto$/).length;
  for (const bad of ['+1,000', '7,5', '1 000', '8h']) {
    await page.fill('#pto-hours', bad);
    await page.click('.modal:has(#pto-date) .modal-actions .btn-primary'); await settle(page);
    check(await page.isVisible('#pto-err-hours:has-text("Use digits only")') && calls('POST', /\/pto$/).length === nPost, `"${bad}" is rejected on the hours field, nothing sent (QA BUG-1)`);
  }
  await page.fill('#pto-hours', '0.3');
  await page.click('.modal:has(#pto-date) .modal-actions .btn-primary'); await settle(page);
  check(await page.isVisible('#pto-err-hours:has-text("quarter hours")') && await page.evaluate(() => document.activeElement.id === 'pto-hours'), '400 INVALID_PTO shown on the hours field');
  await page.fill('#pto-hours', `${MINUS}16`); await page.fill('#pto-note', 'Expired');
  check(!(await page.isVisible('#pto-err-hours')), 'field error clears on input');
  await page.click('.modal:has(#pto-date) .modal-actions .btn-primary'); await settle(page);
  const p2 = calls('POST', /\/pto$/).pop();
  check(p2.body.kind === 'add' && p2.body.hours === -16 && (await balText()) === '48 h'
    && (await page.locator('.modal .pto-list tr', { hasText: 'Expired' }).locator('td').allTextContents()).slice(1, 3).join('|') === `Removed|${MINUS}16`, 'add negative hours: POST −16, listed as Removed −16, balance 48 h');

  // Warning → Save anyway (Garcia is clocked in today → WORKED)
  await page.click('.modal .pto-use');
  await page.click('.modal:has(#pto-date) .modal-actions .btn-primary'); await settle(page);
  check(await page.isVisible('.pto-warnings li[data-code=WORKED]') && await page.isVisible('#pto-date') && !calls('POST', /\/pto$/).pop().body.confirm, '409 PTO_WARNINGS shows the warning, nothing saved');
  await shot(page, '38-pto-warning', { fullPage: false });
  await page.click('.pto-save-anyway'); await settle(page);
  const p3 = calls('POST', /\/pto$/).pop();
  check(p3.body.confirm === true && !(await page.isVisible('#pto-date')) && (await balText()) === '40 h' && S.pto.some((x) => x.employee_id === garcia.id && x.date === today), 'Save anyway resends with confirm:true and saves');

  // Edit the Removed row (−16 → −12): PATCH only hours
  await page.locator('.modal .pto-list tr', { hasText: 'Expired' }).locator('text=Edit').click();
  check(await page.inputValue('#pto-hours') === `${MINUS}16`, 'edit form prefilled with signed hours');
  await page.fill('#pto-hours', '-12');
  await page.click('.modal:has(#pto-date) .modal-actions .btn-primary'); await settle(page);
  const pa = calls('PATCH', /\/api\/admin\/pto\/\d+$/).pop();
  check(pa && JSON.stringify(pa.body) === '{"hours":-12}' && (await balText()) === '44 h', 'edit PATCHes only hours, balance refreshed (44 h)');

  // Delete (confirm dialog; cancel keeps)
  const n0 = S.pto.length;
  await page.locator('.modal .pto-list tr', { hasText: 'Dentist' }).locator('text=Delete').click();
  check(await page.isVisible('.modal:has-text("Delete PTO entry")'), 'delete asks for confirmation');
  await page.click('.modal:has-text("Delete PTO entry") .modal-actions >> text=Cancel');
  check(S.pto.length === n0, 'cancel keeps the PTO entry');
  await page.locator('.modal .pto-list tr', { hasText: 'Dentist' }).locator('text=Delete').click();
  await page.click('.modal:has-text("Delete PTO entry") .modal-actions .btn-danger'); await settle(page);
  check(S.pto.length === n0 - 1 && calls('DELETE', /\/api\/admin\/pto\/\d+$/).length === 1 && (await balText()) === `${bal()} h` && bal() === 52
    && !(await page.isVisible('.modal .pto-list tr:has-text("Dentist")')), 'delete after confirm, balance refreshed (52 h)');
  await page.keyboard.press('Escape'); await settle(page);
  check(!(await page.isVisible('.modal')) && (await gRow.locator('td.pto-col').textContent()) === '52 h', 'closing the modal refreshes the PTO left column');

  // Timesheets: PTO per day/week/period + paid total, screen and print
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  const [pStart, pEnd] = (await page.inputValue('select[name=period]')).split('|');
  const g = mock.handle('GET', '/api/admin/reports/timesheet', { start: pStart, end: pEnd }, {}).body.employees.find((e) => e.employee_id === garcia.id);
  const th = await page.locator('.ts-summary thead th').allTextContents();
  const cells = await page.locator('.ts-summary tbody tr', { hasText: 'Garcia' }).locator('td.num').allTextContents();
  check(th.indexOf('PTO') === th.indexOf('Holiday') + 1 && cells.at(-3) === '8.00' && cells.at(-4) === '8.00' && cells.at(-1) === g.paid_total.toFixed(2)
    && g.paid_total === Math.round((g.total + 8 + 8 + g.vacation) * 100) / 100, `timesheet summary: PTO column next to Holiday, paid total includes PTO (${cells.slice(-4)})`);
  const sec = page.locator(`#emp-${garcia.id}`);
  const ptoRow = sec.locator('tr.ts-pto-row');
  const wk = g.weeks.find((w) => w.pto > 0);
  check(await ptoRow.count() === 1 && await ptoRow.locator('td.num', { hasText: '8.00' }).count() === 1 && await sec.locator('.ts-week th.pto').count() === 1
    && wk && (await sec.locator('.ts-week').nth(g.weeks.indexOf(wk)).locator('thead th').allTextContents()).includes('PTO')
    && (await sec.locator('.ts-emp-total').textContent()).includes('8.00 PTO'), 'daily grid: PTO row (8.00), weekly PTO column, period total adds PTO');
  await sec.scrollIntoViewIfNeeded();
  await shot(page, '39-timesheet-pto', { fullPage: false });
  await page.emulateMedia({ media: 'print' });
  check(await page.isVisible('.ts-summary th:has-text("PTO")') && await page.isVisible(`#emp-${garcia.id} tr.ts-pto-row`), 'print layout includes PTO column and PTO row');
  await page.emulateMedia({ media: 'screen' });
  await ctx.close();
}
