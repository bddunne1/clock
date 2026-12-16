// Step 7c of e2e-real.mjs: vacation bank on one employee through the real UI + API (docs/API.md "Vacation bank").
// No hire date → prompt; set hire date (~2 years ago minus 30 days) + 10 days/year (bad 12.3 → field error); adjust −2 (0.3 → INVALID_VACATION);
// half day on ptoDay → PTO_SAME_DAY → Save anyway; full day on top → INVALID_VACATION (more than a day); edit; delete; audit.
// Leaves Chen with a 0.5-day vacation use (4 h) on ptoDay for the timesheet / Excel checks.
const ymd = (d) => d.toLocaleDateString('sv-SE');

export async function vacationSteps({ page, check, go, api, settle, shot, C, ptoDay }) {
  const form = '.modal:has(#vac-date)';
  const bal = () => page.textContent('.modal .vac-balance');
  const save = async () => { await page.click(`${form} .modal-actions .btn-primary`); await settle(); };
  const chenRow = () => page.locator('#view tbody tr', { hasText: 'Chen' });
  const t = new Date(), hire = ymd(new Date(t.getFullYear() - 2, t.getMonth(), t.getDate() - 30));

  await go('employees');
  check((await page.locator('#view thead th').allTextContents()).includes('Vacation left') && (await chenRow().locator('td.vac-col').textContent()) === '\u2014',
    'Employees: Vacation left column (— without a hire date)');
  await chenRow().locator('text=Edit').click(); await settle();
  check(await page.isVisible('.modal .vac-nohire') && await page.isVisible('.modal .vac-list tr.empty'), 'employee modal: Vacation section asks for a hire date');
  await page.click('.modal .vac-set-hire');
  check(await page.evaluate(() => document.activeElement.id === 'emp-hire'), 'Set hire date focuses the Hire date field');
  await page.fill('#emp-hire', hire); await page.fill('#emp-vac-days', '12.3');
  await page.click('.modal .modal-actions .btn-primary'); await settle();
  check(await page.isVisible('.modal .vac-fields .field-error:has-text("steps of 0.5")'), 'real 400 on vacation_days_per_year shown under the field');
  await page.fill('#emp-vac-days', '10');
  await page.click('.modal .modal-actions .btn-primary'); await settle();
  const e1 = (await api('GET', `/admin/employees/${C}`)).body.employee;
  check(!(await page.isVisible('.modal')) && e1.hire_date === hire && e1.vacation_days_per_year === 10 && e1.vacation_balance === 10
    && (await chenRow().locator('td.vac-col').textContent()) === '10 d', `save employee: hire date ${hire}, 10 days/year → list 10 d`);

  await chenRow().locator('text=Edit').click(); await settle();
  check((await bal()) === '10 days left' && (await page.textContent('.modal .vac-year')).endsWith('10 days \u00b7 0 used \u00b7 10 left'), `vacation year line (${await page.textContent('.modal .vac-year')})`);
  await page.click('.modal .vac-adjust');
  await page.fill('#vac-days', '0.3'); await save();
  check(await page.isVisible('#vac-err-days:not([hidden])'), `real INVALID_VACATION (days) shown under Days (${await page.textContent('#vac-err-days')})`);
  await page.fill('#vac-days', '−2'); await page.fill('#vac-note', 'e2e before tracking'); await save();
  check(!(await page.isVisible(form)) && (await bal()) === '8 days left' && await page.isVisible('.modal .vac-list tr:has-text("Adjustment")'), 'adjust −2 → 8 days left');
  await page.click('.modal .vac-use');
  await page.fill('#vac-date', ptoDay); await page.click(`${form} label:has-text("Half day")`); await page.fill('#vac-note', 'e2e half day');
  await save();
  const codes = await page.locator('.vac-warnings li').evaluateAll((l) => l.map((x) => x.dataset.code));
  check(codes.includes('PTO_SAME_DAY') && (await api('GET', `/admin/employees/${C}/vacation`)).body.entries.length === 1, `real 409 VACATION_WARNINGS shown, nothing saved (${codes})`);
  await page.click('.vac-save-anyway'); await settle();
  check(!(await page.isVisible(form)) && (await bal()) === '7.5 days left' && await page.isVisible('.modal .vac-list tr:has-text("Half day")'), `Save anyway: half day on ${ptoDay} → 7.5 days left`);
  await page.click('.modal .vac-use'); await page.fill('#vac-date', ptoDay); await save();
  if (await page.isVisible('.vac-save-anyway')) { await page.click('.vac-save-anyway'); await settle(); }
  check(await page.isVisible('#vac-err-days:not([hidden])'), `more than a full day on one date → INVALID_VACATION under Length (${await page.textContent('#vac-err-days')})`);
  await page.keyboard.press('Escape'); await settle();
  await shot('e2e-09-vacation');
  await page.locator('.modal .vac-list tr', { hasText: 'e2e before tracking' }).locator('text=Edit').click();
  check(await page.inputValue('#vac-days') === '−2', 'edit form shows signed days');
  await page.fill('#vac-days', '-1'); await save();
  check(!(await page.isVisible(form)) && (await bal()) === '8.5 days left', 'edit −2 → −1 → 8.5 days left');
  await page.locator('.modal .vac-list tr', { hasText: 'e2e before tracking' }).locator('text=Delete').click();
  await page.click('.modal:has-text("Delete vacation entry") .modal-actions .btn-danger'); await settle();
  const v = (await api('GET', `/admin/employees/${C}/vacation`)).body;
  check((await bal()) === '9.5 days left' && v.year.balance_days === 9.5 && v.entries.length === 1, 'delete after confirm → 9.5 days left');
  await page.keyboard.press('Escape'); await settle();
  check((await chenRow().locator('td.vac-col').textContent()) === '9.5 d', 'closing the modal refreshes Vacation left (9.5 d)');
  const audit = (await api('GET', '/admin/audit?entity=vacation&limit=50')).body.items.map((a) => a.action);
  check(['vacation.create', 'vacation.update', 'vacation.delete'].every((a) => audit.includes(a)), `vacation changes are audited (${[...new Set(audit)]})`);
}
