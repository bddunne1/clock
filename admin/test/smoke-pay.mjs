// Pay rules + Excel timesheet checks (docs/API.md 2026-12-02): settings fields and errors, exports card,
// xlsx download (session checked first), no CSV links anywhere, timesheet rules line, per-day adjustment notes, print.
import { join } from 'node:path';
import { ORIGIN, OUT, check, shot, settle } from './smoke-lib.mjs';
import { adjRowChecks } from './smoke-adj.mjs';

const RULES = 'First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 from 8:40 · Clock-outs 4:50–4:59 paid to 4:50 (Fri 2:20–2:29 → 2:20), after closing as punched · 30 min lunch on days over 6 h, not Fri';
const lastPatch = (mock) => mock.S.calls.filter((c) => c.method === 'PATCH' && c.path === '/api/admin/settings').pop();

export async function payRulesChecks(page, mock) {
  // Settings: rounding gone, "Pay rules" group with the five keys
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  const vals = await page.evaluate(() => Object.fromEntries(['close_time', 'close_time_friday', 'close_grace_minutes', 'lunch_minutes', 'lunch_after_hours']
    .map((k) => [k, document.querySelector(`[name=${k}]`)?.value])));
  check(!(await page.$('[name=rounding_minutes]')) && !/round hours|rounded to/i.test(await page.textContent('#view')), 'settings: no rounding field');
  check(await page.isVisible('.form-section h2:has-text("Pay rules")') && JSON.stringify(vals) === '{"close_time":"17:00","close_time_friday":"14:30","close_grace_minutes":"10","lunch_minutes":"30","lunch_after_hours":"6"}',
    `settings: Pay rules group shows saved values (${JSON.stringify(vals)})`);
  check((await page.textContent('.grace-example')).includes('a clock-out at 4:55 is paid to 4:50; 5:00 or later is paid as punched. 0 = off.'), 'grace hint gives the 4:55 → 4:50 example, after closing as punched');
  const endLines = async () => (await page.locator('.end-preview li').allTextContents()).map((t) => t.replace(/\s/g, ' '));
  const wantEnd = ['Before 4:50→paid as punched', '4:50–4:59→paid to 4:50', '5:00 or later→paid as punched (5:20 → 5:20)', 'Fri 2:20–2:29→paid to 2:20', 'Fri 2:30 or later→paid as punched',
    'Forgot to clock out (auto clock-out 11:59 PM)→paid up to 11:59 PM until a manager edits the clock-out'];
  check(JSON.stringify(await endLines()) === JSON.stringify(wantEnd) && await page.locator('.end-preview li.sp-late').count() === 1, `settings: end-of-day preview incl. the auto clock-out warning (${await endLines()})`);
  check((await page.textContent('#view')).includes('That day is paid up to this time until a manager edits the clock-out.'), 'auto clock-out hint says the day is paid up to that time');
  await page.fill('input[name=close_grace_minutes]', '5');
  check((await page.textContent('.grace-example')).includes('4:57 is paid to 4:55') && (await endLines())[1] === '4:55–4:59→paid to 4:55', 'grace hint + preview follow the typed value');
  await page.fill('input[name=close_grace_minutes]', '0');
  check(JSON.stringify((await endLines()).slice(0, 1)) === '["Any time→paid as punched"]' && (await page.textContent('.grace-example')).includes('Off: every clock-out is paid as punched.'), 'grace 0: every clock-out paid as punched');
  await page.fill('input[name=close_grace_minutes]', '10');
  await page.locator('.form-section:has(h2:has-text("Pay rules"))').scrollIntoViewIfNeeded();
  await shot(page, '30-settings-pay-rules', { fullPage: false });
  // Inline errors: grace out of range (mock validates), Friday time (forced server message)
  await page.fill('input[name=close_grace_minutes]', '200');
  await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('#err-close_grace_minutes:has-text("0 to 120")') && await page.evaluate(() => document.activeElement.name === 'close_grace_minutes')
    && await page.getAttribute('input[name=close_grace_minutes]', 'aria-invalid') === 'true', 'close_grace_minutes 400 INVALID_SETTING shown inline + focused');
  await page.fill('input[name=close_grace_minutes]', '10');
  check(!(await page.isVisible('#err-close_grace_minutes')), 'grace error clears on input');
  await page.fill('input[name=close_time_friday]', '14:00');
  mock.S.forceSettingError = { field: 'close_time_friday', message: 'Friday closing time must be HH:MM.' };
  await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('#err-close_time_friday:has-text("HH:MM")'), 'close_time_friday 400 INVALID_SETTING shown inline');
  await shot(page, '31-settings-pay-rules-error', { fullPage: false });
  mock.S.forceSettingError = null;
  await page.fill('input[name=close_time_friday]', '14:30');
  // Lunch off: threshold hidden and not sent
  await page.fill('input[name=lunch_minutes]', '0');
  check(!(await page.isVisible('input[name=lunch_after_hours]')), 'lunch 0 hides "Required on days over"');
  await page.click('text=Save settings'); await settle(page);
  check(lastPatch(mock).body && JSON.stringify(lastPatch(mock).body) === '{"lunch_minutes":0}' && mock.S.settings.lunch_after_hours === 6, `lunch off saved alone (${JSON.stringify(lastPatch(mock).body)})`);
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  check((await page.textContent('.ts-rules')) === RULES.split(' · ').slice(0, 2).join(' · '), 'lunch off: rules line has only the start and closing-time parts');
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  await page.fill('input[name=lunch_minutes]', '30');
  check(await page.isVisible('input[name=lunch_after_hours]'), 'lunch back on shows the threshold');
  await page.click('text=Save settings'); await settle(page);
  check(mock.S.settings.lunch_minutes === 30 && mock.S.settings.close_grace_minutes === 10 && !('rounding_minutes' in mock.S.settings), 'pay rules restored (lunch 30, grace 10)');

  // Exports: one card, current period by default, xlsx link; download checks the session
  await page.goto(`${ORIGIN}/admin/#/exports`); await settle(page);
  const periods = mock.handle('GET', '/api/admin/periods', { count: 12 }, {}).body.periods;
  const cur = periods.find((p) => p.current);
  const href = await page.getAttribute('.export-xlsx a.btn-primary', 'href');
  check(await page.locator('#view .form-section').count() === 1 && await page.isVisible('h2:has-text("Timesheet (Excel)")') && (await page.textContent('#view')).includes('Type the totals into Paychex.'), 'exports: single "Timesheet (Excel)" card');
  check(await page.inputValue('select[name=period]') === `${cur.start}|${cur.end}` && href === `/api/admin/export/timesheet.xlsx?start=${cur.start}&end=${cur.end}`, `exports: current period selected, xlsx link (${href})`);
  await page.selectOption('select[name=period]', { index: 1 });
  check((await page.getAttribute('.export-xlsx a.btn-primary', 'href')).includes(`start=${periods[1].start}&end=${periods[1].end}`), 'exports: link follows the period select');
  const meCalls = mock.S.calls.filter((c) => c.path === '/api/admin/me').length;
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('text=Download Excel timesheet')]);
  check(dl && dl.suggestedFilename() === `timesheet-${periods[1].start}-to-${periods[1].end}.xlsx` && mock.S.calls.filter((c) => c.path === '/api/admin/me').length > meCalls,
    `xlsx downloads after GET /api/admin/me (${dl && dl.suggestedFilename()})`);
  mock.S.loggedIn = false;
  let dl2 = null; page.once('download', (x) => { dl2 = x; });
  await page.click('text=Download Excel timesheet'); await settle(page);
  check(page.url().includes('#/login') && !dl2, 'xlsx with expired session → #/login, no file saved');
  mock.S.loggedIn = true;

  // No CSV anywhere
  for (const hash of ['dashboard', 'entries', 'timesheets', 'exports', 'holidays', 'settings', 'employees']) {
    await page.goto(`${ORIGIN}/admin/#/${hash}`); await settle(page);
    const bad = await page.evaluate(() => ({ links: document.querySelectorAll('a[href*=".csv"], a[href*="csv"]').length, text: /\bCSV\b/.test(document.getElementById('view').innerText) }));
    check(!bad.links && !bad.text, `${hash}: no CSV links or CSV wording`);
  }

  // Timesheet: rules line, Download Excel, per-day notes, paid clock-out in punches, print
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  await page.check('text=Show punches'); await settle(page);
  const [ps, pe] = (await page.inputValue('select[name=period]')).split('|');
  check((await page.textContent('.ts-rules')) === RULES, `timesheet rules line (${await page.textContent('.ts-rules')})`);
  check(await page.getAttribute('.page-actions a:has-text("Download Excel")', 'href') === `/api/admin/export/timesheet.xlsx?start=${ps}&end=${pe}`, 'timesheet: "Download Excel" for the selected period');
  const rep = mock.handle('GET', '/api/admin/reports/timesheet', { start: ps, end: pe }, {}).body;
  const g = rep.employees.find((e) => e.name.startsWith('Garcia'));
  const sec = page.locator(`#emp-${g.employee_id}`);
  const lunchDay = g.weeks.flatMap((w) => w.days).find((d) => d.lunch_deducted_minutes === 10);
  const outDay = g.weeks.flatMap((w) => w.days).find((d) => d.clock_out_rounded);
  check(lunchDay && (await sec.locator('.ts-adj.adj-lunch').allTextContents()).some((t) => t.replace(/\s/g, ' ') === 'Short lunch: −10 min (30 min required)'), 'day with a short break shows "Short lunch: −10 min (30 min required)"');
  const outTexts = (await sec.locator('.ts-adj.adj-out').allTextContents()).map((t) => t.replace(/\s/g, ' '));
  check(outDay && outTexts.length > 0 && outTexts.every((t) => /^Out \d{1,2}:\d\d [AP]M → paid (4:50|2:20) PM$/.test(t)), `rounded clock-outs (only 4:50–4:59 / Fri 2:20–2:29) noted with AM/PM (${outTexts.slice(0, 3)})`);
  check(g.weeks.flatMap((w) => w.days).every((d) => !d.clock_out_rounded || new Date(d.clock_out_rounded.from).getHours() === 16), 'mock: no clock-out at/after closing is rounded');
  const titled = await sec.locator('.ts-week td.num[title^="Punched"]').first().getAttribute('title');
  check(!!titled && /^Punched \d+\.\d\d h, paid \d+\.\d\d h$/.test(titled), `day cell tooltip shows punched hours (${titled})`);
  const cells = (await sec.locator('.ts-week').first().locator('tbody tr').first().locator('td.num').allTextContents()).slice(0, 7);
  check(JSON.stringify(cells) === JSON.stringify(g.weeks[0].days.map((d) => (d.hours ? d.hours.toFixed(2) : '—'))), `day hours are paid hours (${cells})`);
  check(await sec.locator('.ts-punches .ts-paid', { hasText: 'paid' }).count() > 0, 'punch list shows the paid clock-out when it differs');
  check(!/rounded to|no rounding/i.test(await page.textContent('#view')), 'no "Hours rounded to" meta');
  await adjRowChecks(page, mock, sec, g, OUT);
  await sec.scrollIntoViewIfNeeded();
  await shot(page, '32-timesheet-pay-rules', { fullPage: false });
  await page.emulateMedia({ media: 'print' });
  check(await page.isVisible('.ts-rules') && await sec.locator('.ts-adj-sum').first().isVisible() && !(await sec.locator('.ts-adj').first().isVisible())
    && !(await page.isVisible('text=Download Excel')), 'print (collapsed): rules line + pay rules summary line, no details, no buttons');
  await shot(page, '33-timesheet-print-pay-rules');
  await page.emulateMedia({ media: 'screen' });
  await page.click('.ts-adj-all');
  await page.emulateMedia({ media: 'print' });
  check(await sec.locator('.ts-adj.adj-missed').isVisible() && !(await sec.locator('.ts-adj-sum').first().isVisible()), 'print (expanded): per-day pay rule details, no summary line');
  await shot(page, '33b-timesheet-print-pay-rules-open');
  await page.pdf({ path: join(OUT, 'timesheets-print-pay-rules.pdf'), format: 'Letter' });
  await page.emulateMedia({ media: 'screen' });
  await page.click('.ts-adj-all');
  await page.uncheck('text=Show punches'); await settle(page);
}
