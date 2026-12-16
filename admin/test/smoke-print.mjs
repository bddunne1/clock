// Timesheet printing: "Print summary" (one landscape page, Excel numbers) vs "Print detail" (one employee per page).
// Fresh mock pages; window.print is stubbed to record the body class at print time. PDFs use preferCSSPageSize like Electron.
import { join } from 'node:path';
import { ORIGIN, OUT, check, newPage, shot, settle } from './smoke-lib.mjs';

const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
const landscape = (buf) => /\/MediaBox\s*\[\s*0 0 792 612\s*\]/.test(buf.toString('latin1'));
const stubPrint = () => { window.__prints = []; window.print = () => { window.__prints.push(document.body.className); }; };
const lastPrint = (page) => page.evaluate(() => window.__prints.at(-1) || '');
const fmt = (n) => Number(n).toFixed(2);

async function openTimesheets(page) {
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page); // last full period: Founders Day holiday
  const [start, end] = (await page.inputValue('select[name=period]')).split('|');
  return { start, end };
}

/** Rows of the printed summary as text arrays (thead row, body rows, foot row). */
const sheet = (page) => page.evaluate(() => {
  const t = document.querySelector('.ts-print-summary-box .pts-table');
  const txt = (tr) => [...tr.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim());
  return { head: txt(t.tHead.rows[0]), body: [...t.tBodies[0].rows].map(txt), foot: txt(t.tFoot.rows[0]) };
});

/** Expected sheet from the mock timesheet response (same rules as server/src/services/exportXlsx.js). */
function expected(rep) {
  const dates = []; for (let d = rep.start; d <= rep.end; d = new Date(new Date(`${d}T12:00`).getTime() + 86400e3).toLocaleDateString('sv-SE')) dates.push(d);
  const ot = rep.ot_enabled === true;
  const body = rep.employees.map((e) => {
    const by = new Map(e.weeks.flatMap((w) => w.days).map((d) => [d.date, d.hours]));
    const tot = ot ? [e.regular, e.overtime, e.holiday, e.pto, e.paid_total] : [e.total, e.holiday, e.pto, e.paid_total];
    return [e.name, ...dates.map((d) => (by.get(d) ? fmt(by.get(d)) : '')), ...tot.map(fmt)];
  });
  const foot = ['Total', ...body[0].slice(1).map((_, i) => fmt(Math.round(body.reduce((s, r) => s + (Number(r[i + 1]) || 0), 0) * 100) / 100))];
  return { dates, body, foot: foot.map((v, i) => (i > 0 && i <= dates.length && v === '0.00' ? '' : v)), ot };
}

export async function printChecks(browser) {
  const { page, mock, ctx } = await newPage(browser, {});
  await ctx.addInitScript(stubPrint);
  const { start, end } = await openTimesheets(page);

  // Buttons
  const sumBtn = page.locator('.page-actions button', { hasText: 'Print summary' });
  const detBtn = page.locator('.page-actions button', { hasText: 'Print detail' });
  check(await sumBtn.count() === 1 && await detBtn.count() === 1 && await page.locator('text=Print timesheets').count() === 0
    && /btn-primary/.test(await sumBtn.getAttribute('class')) && /btn-ghost/.test(await detBtn.getAttribute('class')), 'timesheets: "Print summary" (primary) + "Print detail" (ghost) replace "Print timesheets"');
  check(/all employees/i.test(await sumBtn.getAttribute('title')) && /Employee filter/.test(await sumBtn.getAttribute('title')), 'Print summary tooltip says it lists all employees and ignores the filters');
  check(!(await page.isVisible('.ts-print-summary-box')), 'summary sheet is not shown on screen');

  // Print summary: only the sheet under print media, Excel numbers, holiday column, one landscape page
  await sumBtn.click(); await settle(page);
  check(/\bprint-summary\b/.test(await lastPrint(page)), `Print summary sets body.print-summary, then window.print() (${await lastPrint(page)})`);
  await page.emulateMedia({ media: 'print' });
  check(await page.isVisible('.ts-print-summary-box .pts-table') && !(await page.isVisible('.timesheet')) && !(await page.isVisible('.sidebar')) && !(await page.isVisible('.ts-emp')),
    'print summary: only the summary sheet is visible');
  const rep = mock.handle('GET', '/api/admin/reports/timesheet', { start, end }, {}).body;
  const want = expected(rep), got = await sheet(page);
  check(JSON.stringify(got.head.slice(-4)) === '["Worked","Holiday","PTO","Total"]' && !got.head.includes('Overtime') && got.head.length === 1 + want.dates.length + 4,
    `summary columns (OT off): Employee, ${want.dates.length} dates, Worked, Holiday, PTO, Total (${got.head.slice(-4)})`);
  check(JSON.stringify(got.body) === JSON.stringify(want.body), `summary rows match the timesheet per-day hours and totals (${got.body.length} employees)`);
  check(JSON.stringify(got.foot) === JSON.stringify(want.foot), `summary Total row sums every column (${got.foot.slice(-4)})`);
  const hol = rep.holidays.find((x) => x.date >= start && x.date <= end);
  const holHead = got.head[1 + want.dates.indexOf(hol.date)];
  check(hol && holHead.endsWith('Founders Day') && await page.locator('.pts-table th.pts-hol .pts-hol-name').count() === 1
    && got.body.find((r) => r[0].startsWith('Garcia'))[1 + want.dates.length + 1] === '8.00', `holiday date column carries its name, Holiday total 8.00 (${holHead})`);
  const headTxt = await page.textContent('.pts-head');
  check(headTxt.includes('Timesheet summary') && headTxt.includes('Acme Dental Group') && /Printed /.test(headTxt) && !(await page.isVisible('.ts-print-summary-box .sig-line')), 'summary header: company, title, period, printed; no signatures');
  await shot(page, '40-print-summary');
  const sumPdf = await page.pdf({ path: join(OUT, 'timesheet-summary.pdf'), preferCSSPageSize: true, printBackground: true });
  check(pdfPages(sumPdf) === 1 && landscape(sumPdf), `summary PDF: 1 landscape letter page (${pdfPages(sumPdf)} page(s))`);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  check(!(await page.evaluate(() => document.body.className)).includes('print-'), 'afterprint clears the print layout class');

  // Employee filter set: the summary still lists everyone (fetched without employee_id)
  const garcia = rep.employees.find((e) => e.name.startsWith('Garcia'));
  await page.selectOption('select[name=employee_id]', String(garcia.employee_id)); await settle(page);
  const n0 = mock.S.calls.length;
  await sumBtn.click(); await settle(page);
  const refetch = mock.S.calls.slice(n0).find((c) => c.path === '/api/admin/reports/timesheet');
  await page.emulateMedia({ media: 'print' });
  check((await sheet(page)).body.length === rep.employees.length && refetch && !refetch.q.employee_id, `Employee filter set: summary still lists all ${rep.employees.length} employees`);
  await page.emulateMedia({ media: 'screen' });

  // Print detail: per-employee pages, follows the filter; summary sheet and on-screen summary table not printed
  await page.selectOption('select[name=employee_id]', ''); await settle(page);
  await page.click('button.ts-adj-all'); // pay rule details open (start-of-day, AM/PM lines)
  await detBtn.click(); await settle(page);
  check(/\bprint-detail\b/.test(await lastPrint(page)) && !/print-summary/.test(await lastPrint(page)), `Print detail sets only body.print-detail (${await lastPrint(page)})`);
  await page.emulateMedia({ media: 'print' });
  const nEmp = await page.locator('.ts-emp').count();
  const brk = await page.$$eval('.ts-emp', (els) => els.map((e) => getComputedStyle(e).breakBefore));
  const headAvoid = await page.$eval('.ts-emp-head', (e) => getComputedStyle(e).breakAfter);
  check(!(await page.isVisible('.ts-print-summary-box')) && !(await page.isVisible('.ts-summary-wrap')) && await page.isVisible('.ts-header') && nEmp === rep.employees.length,
    `print detail: header + ${nEmp} employee sections, no summary sheet/table`);
  check(brk[0] === 'auto' && brk.slice(1).every((b) => b === 'page') && headAvoid === 'avoid', `detail: each employee after the first starts a new page, header kept with its table (${brk.slice(0, 3)}, ${headAvoid})`);
  const davis = page.locator(`#emp-${rep.employees.find((e) => e.name.startsWith('Davis')).employee_id}`);
  const keep = [await davis.locator('.ts-adj.adj-late').first().isVisible(), (await davis.locator('.ts-adj.adj-late').first().textContent()).replace(/\s/g, ' '),
    await page.locator('.ts-adj.adj-missed').first().isVisible(), await davis.locator('.sig-line').first().isVisible()];
  check(keep[0] && /^Late in 8:35 AM → paid 8:45 AM/.test(keep[1]) && keep[2] && keep[3], `detail print keeps pay rules lines (late start, missed punch, AM/PM) and signatures (${keep})`);
  await davis.scrollIntoViewIfNeeded();
  await shot(page, '41-print-detail');
  const detPdf = await page.pdf({ path: join(OUT, 'timesheet-detail.pdf'), preferCSSPageSize: true });
  check(pdfPages(detPdf) >= nEmp, `detail PDF: at least one page per employee (${pdfPages(detPdf)} pages, ${nEmp} employees)`);
  await page.emulateMedia({ media: 'screen' });
  await page.click('button.ts-adj-all');
  // Detail with an Employee filter: just that employee
  await page.selectOption('select[name=employee_id]', String(garcia.employee_id)); await settle(page);
  await detBtn.click(); await page.emulateMedia({ media: 'print' });
  check(await page.locator('.ts-emp').count() === 1 && await page.isVisible(`#emp-${garcia.employee_id}`), 'detail follows the Employee filter');
  await page.emulateMedia({ media: 'screen' });
  // Leaving the page clears a left-over class (Electron printToPDF has no afterprint)
  await page.goto(`${ORIGIN}/admin/#/dashboard`); await settle(page);
  check(!(await page.evaluate(() => document.body.className)).includes('print-'), 'leaving Timesheets clears a left-over print class');

  // Overtime on: Regular + Overtime columns with the same numbers as the report
  mock.S.settings.ot_enabled = true;
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.reload(); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  await sumBtn.click(); await settle(page); await page.emulateMedia({ media: 'print' });
  const repOt = mock.handle('GET', '/api/admin/reports/timesheet', { start, end }, {}).body, wOt = expected(repOt), gOt = await sheet(page);
  check(JSON.stringify(gOt.head.slice(-5)) === '["Regular","Overtime","Holiday","PTO","Total"]' && JSON.stringify(gOt.body) === JSON.stringify(wOt.body)
    && JSON.stringify(gOt.foot) === JSON.stringify(wOt.foot) && repOt.employees.some((e) => e.overtime > 0), 'OT on: summary has Regular, Overtime, Holiday, PTO, Total matching the report');
  await page.emulateMedia({ media: 'screen' });
  await ctx.close();

  // ~30 employees still fit on one summary page
  const big = await newPage(browser, {});
  await big.ctx.addInitScript(stubPrint);
  const S = big.mock.S, src = S.employees[0];
  for (let i = 0; i < 21; i++) {
    const id = 500 + i;
    S.employees.push({ ...src, id, first_name: `Extra${i}`, last_name: `Person${String(i).padStart(2, '0')}`, badge_id: null, employee_code: `X${i}` });
    S.entries.filter((x) => x.employee_id === src.id).forEach((x, j) => S.entries.push({ ...x, id: 10000 + i * 100 + j, employee_id: id }));
  }
  const r30 = await openTimesheets(big.page);
  const nBig = big.mock.handle('GET', '/api/admin/reports/timesheet', r30, {}).body.employees.length;
  await big.page.click('.page-actions button:has-text("Print summary")'); await settle(big.page);
  await big.page.emulateMedia({ media: 'print' });
  const bigPdf = await big.page.pdf({ path: join(OUT, 'timesheet-summary-30.pdf'), preferCSSPageSize: true });
  check(nBig >= 30 && pdfPages(bigPdf) === 1, `summary with ${nBig} employees fits on 1 page (${pdfPages(bigPdf)})`);
  await shot(big.page, '40b-print-summary-30');
  await big.ctx.close();
}
