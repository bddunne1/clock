// QA round 5 (vacation bank) e2e: Playwright, real server, temp data dir, 1366×768.
// Add-employee form (hire date + days/yr), Employees "Vacation left" (— for no / future hire date, negative styled),
// Vacation section: full + half day, WORKED / SAME_DAY / OVER_ALLOWANCE / NO_HIRE_DATE warnings + Save anyway, stale warnings
// hidden on change, 1-day limit error, adjust, next vacation year line, edit (length + date), unchanged edit = no request,
// delete, note XSS, no-hire-date prompt; Timesheets Vacation column + rows; Print summary Vacation column + totals.
// Run: TZ=America/Chicago node e2e/qa5-vacation.e2e.mjs [screenshotDir]
import path from 'node:path';
import { chromium, check, failed, startReal, login, ymd, addDays, at } from './qa5-lib.mjs';

const srv = await startReal('qa5-vac', process.argv[2]);
const { base, api, shots } = srv;
let browser;
try {
  await api('POST', '/api/setup', { username: 'qa', password: 'password123' });
  const today = new Date();
  let end = addDays(today, -1);
  while (end.getDay() !== 6) end = addDays(end, -1);
  const start = addDays(end, -13);
  const S = ymd(start), E = ymd(end);
  await api('PATCH', '/api/admin/settings', { pay_period_anchor: S });
  const D_FULL = ymd(addDays(start, 9)); // Tue week 2
  const WORKED = ymd(addDays(start, 10)); // Wed week 2
  const D_MOVE = ymd(addDays(start, 3)); // Wed week 1
  const NEXT = ymd(addDays(today, 25));
  const hire = ymd(new Date(today.getFullYear() - 2, today.getMonth(), today.getDate() + 20)); // anniversary in 20 days
  const nod = (await api('POST', '/api/admin/employees', { first_name: 'Nod', last_name: 'Nohire', employee_code: 'N1' })).data.employee;
  const fut = (await api('POST', '/api/admin/employees', { first_name: 'Fu', last_name: 'Future', employee_code: 'F1', hire_date: ymd(addDays(today, 30)), vacation_days_per_year: 5 })).data.employee;

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.addInitScript(() => { window.__prints = []; window.print = () => { window.__prints.push(document.body.className); }; });
  const p = await ctx.newPage();
  const pageErrors = [];
  p.on('pageerror', (e) => pageErrors.push(String(e)));
  const vacRequests = [];
  p.on('request', (r) => { if (/\/api\/admin\/vacation\//.test(r.url()) && r.method() !== 'GET') vacRequests.push(`${r.method()} ${r.url()}`); });
  await login(p, base);
  await p.goto(`${base}/admin/#/employees`);
  const row = (name) => p.locator('#view table tbody tr', { hasText: name });
  await row('Nohire').waitFor();
  check((await p.locator('#view table thead').innerText()).includes('Vacation left'), 'Employees list has a "Vacation left" column');
  check((await row('Nohire').locator('td.vac-col').innerText()).trim() === '\u2014', 'no hire date → —');
  check((await row('Future').locator('td.vac-col').innerText()).trim() === '\u2014', 'future hire date → —');
  check(/hire date/i.test(await row('Future').locator('td.vac-col span').getAttribute('title') || ''), 'future hire date — has a hire-date tooltip');

  // ---------- Add employee with hire date + days/yr
  await p.getByRole('button', { name: /Add employee/ }).first().click();
  await p.locator('#emp-hire').waitFor();
  check(await p.locator('.modal section.vac-section').count() === 0, 'new-employee form has no Vacation section (fields only)');
  await p.fill('.modal input[name=first_name]', 'Ana').catch(async () => { await p.locator('.modal input').nth(0).fill('Ana'); });
  await p.fill('.modal input[name=last_name]', 'Aaron').catch(async () => { await p.locator('.modal input').nth(1).fill('Aaron'); });
  await p.fill('#emp-hire', hire);
  await p.fill('#emp-vac-days', '3');
  await p.locator('.modal .modal-actions .btn-primary').click();
  await row('Aaron').waitFor();
  const ana = (await api('GET', '/api/admin/employees')).data.employees.find((e) => e.last_name === 'Aaron');
  check(ana && ana.hire_date === hire && ana.vacation_days_per_year === 3 && ana.vacation_balance === 3, `Add employee saves hire date ${hire} and 3 days/yr`);
  try { await p.waitForFunction(() => /3 d/.test([...document.querySelectorAll('#view tbody tr')].find((r) => r.textContent.includes('Aaron'))?.querySelector('td.vac-col')?.textContent || ''), null, { timeout: 3000 }); } catch { /* checked */ }
  check((await row('Aaron').locator('td.vac-col').innerText()).trim() === '3 d', 'list shows 3 d');
  // seed a worked day for Ana
  check((await api('POST', '/api/admin/entries', { employee_id: ana.id, clock_in: at(addDays(start, 10), 8), clock_out: at(addDays(start, 10), 12), reason: 'qa' })).status === 201, `worked entry on ${WORKED}`);

  // ---------- Vacation section
  await row('Aaron').getByRole('button', { name: 'Edit' }).click();
  const sec = p.locator('.modal section.vac-section');
  await sec.locator('.vac-list table, .vac-list p').first().waitFor();
  const top = () => p.locator('.modal-backdrop').last();
  const modalCount = () => p.locator('.modal-backdrop').count();
  const bal = async () => (await sec.locator('.vac-balance').innerText()).trim().replace(/\s+/g, ' ');
  const waitBal = async (txt) => { try { await p.waitForFunction((t) => (document.querySelector('.modal section.vac-section .vac-balance')?.textContent || '').replace(/\s+/g, ' ').trim() === t, txt, { timeout: 4000 }); return true; } catch { return false; } };
  const warnCodes = () => top().locator('.vac-warnings li').evaluateAll((l) => l.map((x) => x.dataset.code).join());
  check(await bal() === '3 days left', `section balance "3 days left" (${await bal()})`);
  check(/Vacation year/.test(await sec.locator('.vac-year').innerText()), `year line: ${await sec.locator('.vac-year').innerText()}`);

  // full day (default length)
  await sec.locator('button.vac-use').click();
  await top().locator('#vac-date').fill(D_FULL);
  check(await top().locator('#vac-length input[value="1"]').isChecked(), 'Record vacation defaults to Full day');
  await top().locator('#vac-note').fill('trip <img src=x onerror="window.__xss=1">');
  await top().getByRole('button', { name: 'Record vacation' }).click();
  check(await waitBal('2 days left'), `full day → 2 days left (${await bal()})`);
  check(/Full day/.test(await sec.locator('tr.vac-row').first().innerText()), 'row shows Full day');
  check(await p.evaluate(() => window.__xss === undefined), 'note HTML shown as text');

  // half day on a worked day → WORKED → Save anyway
  await sec.locator('button.vac-use').click();
  await top().locator('#vac-date').fill(WORKED);
  await top().locator('label:has-text("Half day")').click();
  await top().getByRole('button', { name: 'Record vacation' }).click();
  await top().locator('.vac-warnings li').first().waitFor();
  check(await warnCodes() === 'WORKED', `half day on worked day → WORKED (${await warnCodes()})`);
  check(await top().locator('.vac-save-anyway').evaluate((b) => b === document.activeElement), 'Save anyway is focused');
  await top().locator('.vac-save-anyway').click();
  check(await waitBal('1.5 days left'), `Save anyway → 1.5 days left (${await bal()})`);
  // second half same date → WORKED,SAME_DAY; switching to Full day hides stale warnings; full day → 1-day limit error
  await sec.locator('button.vac-use').click();
  await top().locator('#vac-date').fill(WORKED);
  await top().locator('label:has-text("Half day")').click();
  await top().getByRole('button', { name: 'Record vacation' }).click();
  await top().locator('.vac-warnings li').first().waitFor();
  check(await warnCodes() === 'WORKED,SAME_DAY', `second half → WORKED,SAME_DAY (${await warnCodes()})`);
  await top().locator('label:has-text("Full day")').click();
  check(await top().locator('.vac-warnings').isHidden(), 'changing the length hides stale warnings');
  await top().getByRole('button', { name: 'Record vacation' }).click();
  const derr = top().locator('#vac-err-days');
  try { await derr.waitFor({ state: 'visible', timeout: 3000 }); } catch { /* checked */ }
  check(await derr.isVisible(), `1.5 days on one date → error under Length ("${(await derr.innerText().catch(() => '')).trim()}")`);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(250);
  check(await modalCount() === 1 && await sec.isVisible() && await bal() === '1.5 days left', 'Esc closes only the vacation form; nothing saved');

  // adjust +0.5 → 2 ; −5 → OVER_ALLOWANCE → Save anyway → −3 (negative styled)
  await sec.locator('button.vac-adjust').click();
  await top().locator('#vac-date').fill(D_FULL);
  await top().locator('#vac-days').fill('+0.5');
  await top().getByRole('button', { name: 'Save adjustment' }).click();
  check(await waitBal('2 days left'), `adjust +0.5 → 2 days left (${await bal()})`);
  await sec.locator('button.vac-adjust').click();
  await top().locator('#vac-date').fill(D_FULL);
  await top().locator('#vac-days').fill('−5');
  await top().getByRole('button', { name: 'Save adjustment' }).click();
  await top().locator('.vac-warnings li').first().waitFor();
  check(await warnCodes() === 'OVER_ALLOWANCE', `−5 → OVER_ALLOWANCE (${await warnCodes()})`);
  await top().locator('.vac-save-anyway').click();
  check(await waitBal('−3 days left'), `Save anyway → −3 days left (${await bal()})`);
  check(await sec.locator('.vac-balance.pto-neg').count() === 1, 'negative balance styled');

  // next vacation year line
  await sec.locator('button.vac-use').click();
  await top().locator('#vac-date').fill(NEXT);
  await top().getByRole('button', { name: 'Record vacation' }).click();
  try { await sec.locator('.vac-next').waitFor({ timeout: 4000 }); } catch { /* checked */ }
  check(await sec.locator('.vac-next').isVisible(), `row on ${NEXT} → "Next vacation year" line (${await sec.locator('.vac-next').innerText().catch(() => 'none')})`);
  check(await bal() === '−3 days left', 'next-year row does not change this year');
  await p.screenshot({ path: path.join(shots, 'vacation-section.png') });

  // edit full day → half day; unchanged edit → no request; edit date of a half day
  const fullRow = sec.locator('tr.vac-row', { hasText: 'Full day' }).filter({ hasText: 'trip' });
  await fullRow.getByRole('button', { name: 'Edit' }).click();
  check(await top().locator('#vac-length input[value="1"]').isChecked() && await top().locator('#vac-date').inputValue() === D_FULL, 'edit form prefilled (date, Full day)');
  await top().locator('label:has-text("Half day")').click();
  await top().getByRole('button', { name: 'Save', exact: true }).click();
  check(await waitBal('−2.5 days left'), `full → half → −2.5 days left (${await bal()})`);
  const nReq = vacRequests.length;
  await sec.locator('tr.vac-row', { hasText: 'trip' }).getByRole('button', { name: 'Edit' }).click();
  await top().getByRole('button', { name: 'Save', exact: true }).click();
  await p.waitForTimeout(300);
  check(await modalCount() === 1 && vacRequests.length === nReq, 'unchanged edit closes without a request');
  await sec.locator('tr.vac-row', { hasText: 'trip' }).getByRole('button', { name: 'Edit' }).click();
  await top().locator('#vac-date').fill(D_MOVE);
  await top().getByRole('button', { name: 'Save', exact: true }).click();
  await p.waitForTimeout(400);
  const moved = (await api('GET', `/api/admin/employees/${ana.id}/vacation`)).data.entries.find((x) => x.note && x.note.startsWith('trip'));
  check(moved && moved.date === D_MOVE && moved.days === 0.5, `edit date → ${D_MOVE} saved (${moved && moved.date})`);

  // delete the −5 adjustment
  await sec.locator('tr.vac-row', { hasText: '−5' }).getByRole('button', { name: 'Delete' }).click();
  await top().getByRole('button', { name: 'Delete entry' }).click();
  check(await waitBal('2.5 days left'), `delete −5 → 2.5 days left (${await bal()})`);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  try { await p.waitForFunction(() => /2\.5 d/.test([...document.querySelectorAll('#view tbody tr')].find((r) => r.textContent.includes('Aaron'))?.querySelector('td.vac-col')?.textContent || ''), null, { timeout: 4000 }); } catch { /* checked */ }
  check((await row('Aaron').locator('td.vac-col').innerText()).trim() === '2.5 d', `closing the editor refreshes Vacation left (${(await row('Aaron').locator('td.vac-col').innerText()).trim()})`);

  // ---------- no hire date: prompt, Set hire date, NO_HIRE_DATE → Save anyway
  await row('Nohire').getByRole('button', { name: 'Edit' }).click();
  await sec.locator('.vac-nohire').waitFor();
  check(await sec.locator('.vac-nohire').isVisible(), 'no hire date → prompt in the Vacation section');
  await sec.locator('.vac-set-hire').click();
  check(await p.evaluate(() => document.activeElement?.id === 'emp-hire'), 'Set hire date focuses the Hire date field');
  await sec.locator('button.vac-use').click();
  await top().locator('#vac-date').fill(D_FULL);
  await top().getByRole('button', { name: 'Record vacation' }).click();
  await top().locator('.vac-warnings li').first().waitFor();
  check(await warnCodes() === 'NO_HIRE_DATE', `no hire date → NO_HIRE_DATE (${await warnCodes()})`);
  await top().locator('.vac-save-anyway').click();
  try { await sec.locator('tr.vac-row').first().waitFor({ timeout: 4000 }); } catch { /* checked */ }
  check(await sec.locator('tr.vac-row').count() === 1 && (await bal()) === '', 'saved; no balance shown without a hire date');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);

  // ---------- Timesheets: Vacation column + rows, Print summary
  await p.goto(`${base}/admin/#/timesheets?start=${S}&end=${E}`);
  await p.waitForSelector('.ts-emp');
  const ts = (await api('GET', `/api/admin/reports/timesheet?start=${S}&end=${E}`)).data;
  const tA = ts.employees.find((e) => e.employee_id === ana.id), tN = ts.employees.find((e) => e.employee_id === nod.id);
  check(tA.vacation === 8 && tN.vacation === 8, `API: Ana 8 h (half ${D_MOVE} + half ${WORKED}; got ${tA.vacation}), Nod 8 h (${tN.vacation})`);
  const heads = await p.locator('.ts-summary-wrap thead th').allInnerTexts();
  const vi = heads.findIndex((t) => t.trim() === 'Vacation');
  check(vi > 0 && heads[vi - 1].trim() === 'PTO', `summary: Vacation column right after PTO (${heads.map((t) => t.trim()).join('|')})`);
  const sumRow = async (name) => (await p.locator('.ts-summary-wrap tbody tr', { hasText: name }).locator('td').allInnerTexts()).map((t) => t.trim());
  const ra = await sumRow('Aaron');
  const hi = heads.map((t) => t.trim());
  check(Number(ra[hi.indexOf('Vacation')]) === 8 && Number(ra[hi.indexOf('Paid total')]) === tA.paid_total, `summary row Ana: Vacation 8, Paid total ${tA.paid_total} (${ra.join('|')})`);
  const vacRows = await p.locator(`#emp-${ana.id} tr.ts-vac-row`).count();
  check(vacRows === 2, `Ana detail: a Vacation row in each week (${vacRows})`);
  const w2 = (await p.locator(`#emp-${ana.id} table.ts-week`).nth(1).locator('tr.ts-vac-row td').allInnerTexts()).map((t) => t.trim());
  check(w2[4] === '4.00' || w2[4] === '4', `week 2 Wed (${WORKED}) vacation cell = 4 (${w2.join('|')})`);
  check(await p.locator(`#emp-${fut.id}`).count() === 1 && await p.locator(`#emp-${fut.id} tr.ts-vac-row`).count() === 0, 'employee without vacation has no Vacation row');
  await p.screenshot({ path: path.join(shots, 'timesheet-vacation.png'), fullPage: true });
  // Print summary: Vacation column after PTO, values, total row
  await p.click('button:has-text("Print summary")');
  await p.waitForFunction(() => window.__prints.at(-1) === 'print-summary');
  const sheet = await p.evaluate(() => {
    const t = document.querySelector('.ts-print-summary-box .pts-table');
    const cells = (tr) => [...tr.children].map((c) => c.textContent.trim());
    return { head: cells(t.tHead.rows[0]), rows: [...t.tBodies[0].rows].map(cells), foot: cells(t.tFoot.rows[0]) };
  });
  const hv = sheet.head.indexOf('Vacation');
  check(hv > 0 && sheet.head[hv - 1] === 'PTO' && sheet.head[hv + 1] === 'Total', `print summary columns …PTO, Vacation, Total (${sheet.head.slice(-5).join('|')})`);
  const pr = (n) => sheet.rows.find((r) => r[0].includes(n));
  check(Number(pr('Aaron')[hv]) === 8 && Number(pr('Nohire')[hv]) === 8 && Number(pr('Future')[hv]) === 0, `print summary Vacation values 8 / 8 / 0 (${pr('Aaron')[hv]}, ${pr('Nohire')[hv]}, ${pr('Future')[hv]})`);
  check(Number(sheet.foot[hv]) === 16, `print summary Total row Vacation = 16 (${sheet.foot[hv]})`);
  check(Number(pr('Aaron').at(-1)) === tA.paid_total && Number(sheet.foot.at(-1)) === ts.employees.reduce((n, e) => n + e.paid_total, 0), 'print summary Total includes vacation');
  await p.emulateMedia({ media: 'print' });
  const sp = await p.pdf({ preferCSSPageSize: true });
  check((sp.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length === 1, 'print summary PDF is 1 page');
  await p.emulateMedia({ media: 'screen' });
  // OT on: Regular, Overtime, Holiday, PTO, Vacation, Total
  await api('POST', '/api/admin/login', { username: 'qa', password: 'password123' });
  await api('PATCH', '/api/admin/settings', { ot_enabled: true });
  await p.reload();
  await p.waitForSelector('.ts-emp');
  await p.click('button:has-text("Print summary")');
  await p.waitForFunction(() => window.__prints.at(-1) === 'print-summary'); // __prints resets on reload
  const head2 = await p.evaluate(() => [...document.querySelector('.ts-print-summary-box .pts-table thead tr').children].map((c) => c.textContent.trim()));
  check(head2.slice(-6).join() === 'Regular,Overtime,Holiday,PTO,Vacation,Total', `OT on: summary ${head2.slice(-6).join('|')}`);
  check(pageErrors.length === 0, `no page errors (${pageErrors.join(' | ')})`);
} catch (e) {
  check(false, `crashed: ${e.stack}`);
} finally {
  await browser?.close();
  await srv.stop();
}
console.log(failed() ? `${failed()} FAILED` : 'all passed');
process.exit(failed() ? 1 : 0);
