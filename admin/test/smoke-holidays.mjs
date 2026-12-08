// Holidays page checks (part of smoke.mjs; runs on the shared logged-in page).
import { ORIGIN, check, shot, settle, TODAY } from './smoke-lib.mjs';

export async function holidaysChecks(page, mock) {
  // Holidays: list by year, add (duplicate + invalid inline), edit, confirm delete, year picker
  await page.goto(`${ORIGIN}/admin/#/holidays`); await settle(page);
  const yr = Number(TODAY.slice(0, 4));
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
}
