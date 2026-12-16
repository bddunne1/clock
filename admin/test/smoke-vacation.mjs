// Vacation bank UI checks (docs/API.md "Vacation bank"), run from smoke.mjs on fresh mocks. Fixed fake clock (TODAY = Thu 2026-12-03).
// Mock seeds (mock-vacation.mjs): Garcia hire 2023-03-03, 10 d/yr, 7.5 left (−1 adjust, 1 + 0.5 used); Johnson 5 d/yr, −1 left, a day in her
// next year; Smith and Wilson no hire date. Last full period: Garcia half day (Fri), Johnson full day (Tue).
import { TODAY } from './smoke-lib.mjs';
const MINUS = '−';
const stubPrint = () => { window.__prints = []; window.print = () => { window.__prints.push(document.body.className); }; };

export async function vacationSmoke({ browser, newPage, check, shot, settle, ORIGIN }) {
  const { page, mock, ctx } = await newPage(browser, {});
  await ctx.addInitScript(stubPrint);
  const S = mock.S;
  const emp = (last) => S.employees.find((e) => e.last_name === last);
  const garcia = emp('Garcia'), johnson = emp('Johnson');
  const calls = (method, re) => S.calls.filter((c) => c.method === method && re.test(c.path));
  const row = (name) => page.locator('#view tbody tr', { hasText: name });
  const bal = () => page.textContent('.modal .vac-balance');
  const yearTxt = () => page.textContent('.modal .vac-year');
  const form = '.modal:has(#vac-date)';
  const save = async () => { await page.click(`${form} .modal-actions .btn-primary`); await settle(page); };

  // Employees list: Vacation left column ("—" without a hire date, negative in the danger color)
  await page.goto(`${ORIGIN}/admin/#/employees`); await settle(page);
  const hdr = await page.locator('#view thead th').allTextContents();
  const jCell = row('Johnson').locator('td.vac-col .vac-bal');
  check(hdr.indexOf('Vacation left') === hdr.indexOf('PTO left') + 1 && (await row('Garcia').locator('td.vac-col').textContent()) === '7.5 d'
    && (await row('Brown').locator('td.vac-col').textContent()) === '15 d' && (await row('Smith').locator('td.vac-col').textContent()) === '\u2014',
  'employees: Vacation left column after PTO left (7.5 d, 15 d, — without hire date)');
  check((await jCell.textContent()) === `${MINUS}1 d` && await jCell.evaluate((el) => el.classList.contains('pto-neg') && getComputedStyle(el).color === 'rgb(242, 122, 110)'),
    'employees: negative vacation (−1 d) in the danger color');
  check(await page.evaluate(() => { const t = document.querySelector('#view table'); return t.getBoundingClientRect().right <= t.parentElement.getBoundingClientRect().right + 1; }),
    'employees @1366: table with PTO + Vacation columns fits without scrolling');

  // Add employee: hire date + vacation days per year (server field error shown under the field), no Vacation section
  await page.click('.page-actions >> text=Add employee');
  check(await page.isVisible('#emp-hire') && await page.inputValue('#emp-hire') === '' && await page.inputValue('#emp-vac-days') === '0'
    && await page.getAttribute('#emp-vac-days', 'step') === '0.5' && await page.isVisible('.modal .hint:has-text("Vacation refills to this many days on each hire-date anniversary")')
    && await page.locator('.modal .vac-section').count() === 0, 'add employee: Hire date (empty) + Vacation days per year (0, step 0.5) with helper text, no Vacation section');
  await page.fill('input[name=first_name]', 'Nora'); await page.fill('input[name=last_name]', 'Quinn');
  await page.fill('#emp-hire', '2026-06-01'); await page.fill('#emp-vac-days', '12.3');
  await page.click('.modal .modal-actions .btn-primary'); await settle(page);
  check(await page.isVisible('.modal .vac-fields .field-error:has-text("steps of 0.5")') && !S.employees.some((e) => e.last_name === 'Quinn'),
    'add employee: 400 on vacation_days_per_year shown under that field, nothing saved');
  await page.fill('#emp-vac-days', '12.5');
  await page.click('.modal .modal-actions .btn-primary'); await settle(page);
  const pe = calls('POST', /\/api\/admin\/employees$/).pop();
  check(pe.body.hire_date === '2026-06-01' && pe.body.vacation_days_per_year === 12.5 && !(await page.isVisible('.modal'))
    && (await row('Quinn').locator('td.vac-col').textContent()) === '12.5 d', 'add employee: POST hire_date + vacation_days_per_year, list shows 12.5 d');

  // Garcia: Vacation section summary + entries
  await row('Garcia').locator('text=Edit').click(); await settle(page);
  check(await page.inputValue('#emp-hire') === '2023-03-03' && await page.inputValue('#emp-vac-days') === '10', 'edit employee: hire date and days per year prefilled');
  check(await page.isVisible('.modal .pto-section + .vac-section') && (await bal()) === '7.5 days left'
    && (await yearTxt()) === `Vacation year Mar 3, 2026 \u2013 Mar 2, 2027 \u00b7 10 days \u00b7 1.5 used \u00b7 ${MINUS}1 adjusted \u00b7 7.5 left`
    && await page.locator('.modal .vac-next').count() === 0, `vacation section after PTO: 7.5 days left, year line (${await yearTxt()})`);
  const cells = async (hasText) => (await page.locator('.modal .vac-list tr', { hasText }).locator('td').allTextContents()).slice(1, 5);
  check((await cells('Half day Friday')).join('|') === 'Vacation|Half day|Half day Friday|manager' && (await cells('Summer trip'))[1] === 'Full day'
    && (await cells('before PunchClock')).slice(0, 2).join('|') === `Adjustment|${MINUS}1 day`, 'entries list: kind, Full day / Half day / −1 day, note, entered by');
  await page.locator('.modal .vac-section').scrollIntoViewIfNeeded();
  await shot(page, '50-vacation-section', { fullPage: false });

  // Record vacation: Full day default; a free weekday → no warnings
  await page.click('.modal .vac-use');
  check(await page.inputValue('#vac-date') === TODAY && await page.isChecked('input[name=vac-length][value="1"]') && !(await page.isChecked('input[name=vac-length][value="0.5"]'))
    && await page.isVisible(`${form} label:has-text("Full day (8 h)")`) && await page.isVisible(`${form} label:has-text("Half day (4 h)")`) && await page.locator('#vac-hours, input[name=hours]').count() === 0,
  'record vacation: date today, Full day (8 h) / Half day (4 h) choice with Full day selected, no hours field');
  await page.fill('#vac-date', '2026-12-10'); await page.fill('#vac-note', 'Long weekend');
  await save();
  const p1 = calls('POST', /\/vacation$/).pop();
  check(p1 && JSON.stringify(p1.body) === '{"date":"2026-12-10","days":1,"note":"Long weekend","kind":"use"}' && !(await page.isVisible('#vac-date')) && (await bal()) === '6.5 days left',
    'record full day: POST kind use, days 1; 6.5 days left');
  await page.click('.modal .vac-use');
  await page.fill('#vac-date', '2026-12-11'); await page.click(`${form} label:has-text("Half day")`);
  await save();
  const p2 = calls('POST', /\/vacation$/).pop();
  check(p2.body.days === 0.5 && p2.body.date === '2026-12-11' && (await bal()) === '6 days left' && (await cells('Dec 11, 2026'))[1] === 'Half day', 'record half day: POST days 0.5; 6 days left, listed as Half day');

  // Adjust days: ± in 0.5 steps; server field error under the days input
  await page.click('.modal .vac-adjust');
  check(await page.isVisible(`${form} .hint:has-text("before PunchClock tracked them")`) && await page.getAttribute('#vac-days', 'placeholder') === '+2 or −1', 'adjust days: helper says what it is for');
  const nPost = calls('POST', /\/vacation$/).length;
  await page.fill('#vac-days', '2,5'); await save();
  check(await page.isVisible('#vac-err-days:has-text("digits only")') && calls('POST', /\/vacation$/).length === nPost, 'adjust: "2,5" rejected on the field, nothing sent');
  await page.fill('#vac-days', '0.3'); await save();
  check(await page.isVisible('#vac-err-days:has-text("steps of 0.5")') && await page.evaluate(() => document.activeElement.id === 'vac-days'), 'adjust: 400 INVALID_VACATION shown under Days');
  await page.fill('#vac-days', '+2'); await page.fill('#vac-note', 'Extra days');
  check(!(await page.isVisible('#vac-err-days')), 'field error clears on input');
  await save();
  const p3 = calls('POST', /\/vacation$/).pop();
  check(p3.body.kind === 'adjust' && p3.body.days === 2 && (await bal()) === '8 days left' && (await yearTxt()).includes('\u00b7 +1 adjusted \u00b7')
    && (await cells('Extra days')).slice(0, 2).join('|') === 'Adjustment|+2 days', 'adjust +2: POST kind adjust; 8 days left, +1 adjusted, listed as +2 days');

  // Warnings → Save anyway (Garcia is clocked in today → WORKED)
  await page.click('.modal .vac-use'); await save();
  check(await page.isVisible('.vac-warnings li[data-code=WORKED]') && await page.isVisible('#vac-date') && !calls('POST', /\/vacation$/).pop().body.confirm, '409 VACATION_WARNINGS lists the warning, nothing saved');
  await page.click('.vac-save-anyway'); await settle(page);
  check(calls('POST', /\/vacation$/).pop().body.confirm === true && !(await page.isVisible('#vac-date')) && (await bal()) === '7 days left', 'Save anyway resends with confirm:true; 7 days left');

  // Edit: adjustment +2 → +3 (PATCH days only); full day → half day
  await page.locator('.modal .vac-list tr', { hasText: 'Extra days' }).locator('text=Edit').click();
  check(await page.inputValue('#vac-days') === '+2', 'edit adjustment prefilled with signed days');
  await page.fill('#vac-days', '3'); await save();
  const pa = calls('PATCH', /\/api\/admin\/vacation\/\d+$/).pop();
  check(pa && JSON.stringify(pa.body) === '{"days":3}' && (await bal()) === '8 days left', 'edit adjustment PATCHes only days (8 days left)');
  await page.locator('.modal .vac-list tr', { hasText: 'Long weekend' }).locator('text=Edit').click();
  check(await page.isChecked('input[name=vac-length][value="1"]'), 'edit vacation: Full day preselected');
  await page.click(`${form} label:has-text("Half day")`); await save();
  check(JSON.stringify(calls('PATCH', /\/api\/admin\/vacation\/\d+$/).pop().body) === '{"days":0.5}' && (await bal()) === '8.5 days left' && (await cells('Long weekend'))[1] === 'Half day',
    'edit vacation Full → Half day: PATCH days 0.5 (8.5 days left)');

  // Delete (cancel keeps)
  const n0 = S.vacation.length;
  await page.locator('.modal .vac-list tr', { hasText: 'Dec 11, 2026' }).locator('text=Delete').click();
  check(await page.isVisible('.modal:has-text("Delete vacation entry")'), 'delete asks for confirmation');
  await page.click('.modal:has-text("Delete vacation entry") .modal-actions >> text=Cancel');
  check(S.vacation.length === n0, 'cancel keeps the entry');
  await page.locator('.modal .vac-list tr', { hasText: 'Dec 11, 2026' }).locator('text=Delete').click();
  await page.click('.modal:has-text("Delete vacation entry") .modal-actions .btn-danger'); await settle(page);
  check(S.vacation.length === n0 - 1 && calls('DELETE', /\/api\/admin\/vacation\/\d+$/).length === 1 && (await bal()) === '9 days left', 'delete after confirm (9 days left)');
  await page.keyboard.press('Escape'); await settle(page);
  check(!(await page.isVisible('.modal')) && (await row('Garcia').locator('td.vac-col').textContent()) === '9 d', 'closing the modal refreshes the Vacation left column');

  // Johnson: negative year, next year line, OVER_ALLOWANCE warning
  await row('Johnson').locator('text=Edit').click(); await settle(page);
  check(await page.evaluate(() => document.querySelector('.modal .vac-balance').classList.contains('pto-neg')) && (await bal()) === `${MINUS}1 day left`
    && await page.isVisible(`.modal .vac-year .pto-neg:has-text("${MINUS}1 left")`)
    && (await page.textContent('.modal .vac-next')) === 'Next vacation year Dec 10, 2026 \u2013 Dec 9, 2027 \u00b7 5 days \u00b7 1 used \u00b7 4 left',
  `negative balance in the danger color; next year line (${await page.textContent('.modal .vac-next').catch(() => '')})`);
  await page.click('.modal .vac-use'); await page.fill('#vac-date', '2026-12-04'); await save();
  check(await page.isVisible('.vac-warnings li[data-code=OVER_ALLOWANCE]'), 'over the allowance → OVER_ALLOWANCE warning');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle(page);

  // Smith: no hire date → prompt + Set hire date focuses the field; recording warns NO_HIRE_DATE
  await row('Smith').locator('text=Edit').click(); await settle(page);
  check(await page.isVisible('.modal .vac-nohire:has-text("No hire date")') && (await bal()) === '', 'no hire date: prompt instead of a balance');
  await page.click('.modal .vac-set-hire');
  check(await page.evaluate(() => document.activeElement.id === 'emp-hire'), 'Set hire date focuses the Hire date field');
  await page.click('.modal .vac-use'); await page.fill('#vac-date', '2026-12-04'); await save();
  check(await page.isVisible('.vac-warnings li[data-code=NO_HIRE_DATE]'), 'recording without a hire date → NO_HIRE_DATE warning');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle(page);

  // Timesheets: last full period — Vacation column, rows and period totals
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  const [start, end] = (await page.inputValue('select[name=period]')).split('|');
  const rep = mock.handle('GET', '/api/admin/reports/timesheet', { start, end }, {}).body;
  const g = rep.employees.find((e) => e.employee_id === garcia.id), j = rep.employees.find((e) => e.employee_id === johnson.id);
  const th = await page.locator('.ts-summary thead th').allTextContents();
  const jCells = await page.locator('.ts-summary tbody tr', { hasText: 'Johnson' }).locator('td.num').allTextContents();
  const foot = await page.locator('.ts-summary tfoot td').allTextContents();
  check(th.indexOf('Vacation') === th.indexOf('PTO') + 1 && th.indexOf('Paid total') === th.indexOf('Vacation') + 1 && jCells.at(-2) === '8.00'
    && jCells.at(-1) === j.paid_total.toFixed(2) && j.paid_total === Math.round((j.total + j.holiday + j.pto + 8) * 100) / 100 && foot.at(-3) === '12.00',
  `timesheet summary: Vacation column after PTO, in Paid total; Total row 12.00 (${jCells.slice(-2)}, ${foot.at(-3)})`);
  const sec = (e) => page.locator(`#emp-${e.employee_id}`);
  const vRow = sec(j).locator('tr.ts-vac-row');
  const wk = j.weeks.findIndex((w) => w.vacation > 0);
  check(await vRow.count() === 1 && await vRow.locator('td.num', { hasText: '8.00' }).count() === 1 && await vRow.locator('td[title="Vacation: full day"]').count() === 1
    && await sec(j).locator('.ts-week th.vac').count() === 1 && (await sec(j).locator('.ts-week').nth(wk).locator('thead th').allTextContents()).slice(-3).join('|') === 'PTO|Vacation|Paid'
    && (await sec(j).locator('.ts-emp-total').textContent()).includes('+ 8.00 vacation ='), 'daily grid: Vacation row (8.00, full day), week Vacation column, period total adds vacation');
  check(await sec(g).locator('tr.ts-vac-row td[title="Vacation: half day"]', { hasText: '4.00' }).count() === 1, 'half day shows 4.00 on its day');
  await sec(j).scrollIntoViewIfNeeded();
  await shot(page, '51-vacation-timesheet', { fullPage: false });

  // Print detail keeps the vacation rows; Print summary has a Vacation column after PTO
  await page.click('.page-actions button:has-text("Print detail")'); await page.emulateMedia({ media: 'print' });
  check(await vRow.isVisible() && !(await page.isVisible('.ts-summary')), 'print detail: Vacation row printed');
  await page.emulateMedia({ media: 'screen' });
  await page.click('.page-actions button:has-text("Print summary")'); await settle(page); await page.emulateMedia({ media: 'print' });
  const sh = await page.evaluate(() => {
    const t = document.querySelector('.ts-print-summary-box .pts-table'), txt = (tr) => [...tr.cells].map((c) => c.innerText.trim());
    return { head: txt(t.tHead.rows[0]), body: [...t.tBodies[0].rows].map(txt), foot: txt(t.tFoot.rows[0]) };
  });
  const jr = sh.body.find((r) => r[0].startsWith('Johnson'));
  check(sh.head.slice(-5).join('|') === 'Worked|Holiday|PTO|Vacation|Total' && jr.at(-2) === '8.00' && jr.at(-1) === j.paid_total.toFixed(2) && sh.foot.at(-2) === '12.00',
    `print summary: Vacation column after PTO, Total includes it (${jr.slice(-3)}; total row ${sh.foot.at(-2)})`);
  await page.emulateMedia({ media: 'screen' });
  await ctx.close();
}
