// Start-of-day rule checks (docs/API.md "Start-of-day rule", 2026-12-16; late = paid from O + W since 2026-12-18): settings group, live preview, switch,
// client + server validation errors, old server without the keys, timesheet rules line and rounded first clock-ins.
import { ORIGIN, check, shot, settle } from './smoke-lib.mjs';

const START_LINE = 'First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 from 8:40';
const DEFAULT_PREVIEW = [
  'Before 8:00 → paid from 8:00',
  '8:00–8:10 → paid from actual clock-in (early start)',
  '8:11–8:30 → paid from 8:30',
  '8:31–8:40 → late: paid from 8:40',
  'After 8:40 → paid from actual clock-in',
];
const patches = (mock) => mock.S.calls.filter((c) => c.method === 'PATCH' && c.path === '/api/admin/settings');
const previewLines = (page) => page.$$eval('.start-preview li', (ls) => ls.map((l) => [...l.children].map((c) => c.textContent).join(' ')));
const group = '.rule-group.rg-start';
const norm = (t) => (t || '').replace(/\s/g, ' ');

export async function startRuleChecks(page, mock) {
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  const g = page.locator(group);
  const vals = await page.evaluate(() => Object.fromEntries(['early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes']
    .map((k) => [k, document.querySelector(`[name=${k}]`)?.value])));
  check(await g.isVisible() && (await g.locator('h3').textContent()) === 'Start of day (first clock-in)'
    && await page.locator('.form-section:has(h2:has-text("Pay rules")) .rule-group').count() === 2, 'settings: "Start of day (first clock-in)" group inside Pay rules');
  check(await page.isChecked('input[name=start_rule_enabled]') && JSON.stringify(vals) === '{"early_start_time":"08:00","early_start_grace_minutes":"10","open_time":"08:30","late_window_minutes":"10"}',
    `start rule: switch on + saved values (${JSON.stringify(vals)})`);
  const labels = await g.locator('.field > label').allTextContents();
  check(['Early start (paid from)', 'Early start window (minutes)', 'Office opens', 'Late window (minutes)'].every((l) => labels.includes(l))
    && await g.locator('.field .hint').count() >= 5, `start rule: labelled inputs with helper lines (${labels})`);
  check(JSON.stringify(await previewLines(page)) === JSON.stringify(DEFAULT_PREVIEW), `preview with defaults (${await previewLines(page)})`);
  await g.scrollIntoViewIfNeeded();
  await shot(page, '34-settings-start-rule', { fullPage: false });

  // Live preview follows typing
  check(!labels.includes('Late penalty (minutes)') && await page.locator('[name=late_penalty_minutes]').count() === 0 && !/penalty/i.test(await g.textContent()),
    'no Late penalty input (removed 2026-12-18)');
  check((await g.locator('.field:has([name=late_window_minutes]) .hint').textContent()).includes('paid from the end of the window'), 'late window helper: paid from the end of the window');
  await page.fill('input[name=late_window_minutes]', '15');
  check((await previewLines(page))[3] === '8:31–8:45 → late: paid from 8:45' && (await previewLines(page))[4] === 'After 8:45 → paid from actual clock-in', 'preview: late window 15 updates the late line live');
  await page.fill('input[name=early_start_grace_minutes]', '5');
  const l5 = await previewLines(page);
  check(l5[1] === '8:00–8:05 → paid from actual clock-in (early start)' && l5[2] === '8:06–8:30 → paid from 8:30', `preview: window 5 moves the bands (${l5.slice(1, 3)})`);
  await page.fill('input[name=late_window_minutes]', '0');
  const l0 = await previewLines(page);
  check(l0.length === 4 && !l0.some((l) => l.includes('late')) && l0[3] === 'After 8:30 → paid from actual clock-in', `preview: late window 0 drops the late band (${l0})`);
  await page.fill('input[name=early_start_time]', '07:45');
  check((await previewLines(page))[0] === 'Before 7:45 → paid from 7:45', 'preview: early start time typed');
  // restore typed values
  for (const [k, v] of [['early_start_time', '08:00'], ['early_start_grace_minutes', '10'], ['late_window_minutes', '10']]) await page.fill(`input[name=${k}]`, v);
  check(JSON.stringify(await previewLines(page)) === JSON.stringify(DEFAULT_PREVIEW), 'preview back to defaults');

  // Client-side cross-check: early start + window must be before opening (no PATCH sent)
  const before = patches(mock).length;
  await page.fill('input[name=early_start_grace_minutes]', '40');
  check(await page.isVisible('.start-preview.bad') && (await page.textContent('.start-preview')).includes('(8:40) must be before the office opens (8:30)'), 'preview shows the cross-check problem live');
  await page.click('text=Save settings'); await settle(page);
  check(patches(mock).length === before && await page.isVisible('#err-early_start_grace_minutes:has-text("must be before the office opens")')
    && await page.evaluate(() => document.activeElement.name === 'early_start_grace_minutes') && await page.getAttribute('input[name=early_start_grace_minutes]', 'aria-invalid') === 'true',
  'client cross-check: error under "Early start window", focused, nothing sent');
  await shot(page, '35-settings-start-rule-error', { fullPage: false });
  await page.fill('input[name=early_start_grace_minutes]', '10');
  check(!(await page.isVisible('#err-early_start_grace_minutes')) && !(await page.isVisible('.start-preview.bad')), 'cross-check error clears on input');
  // Mock mirrors the server: cross-check field = first of E, G, O in the body; minutes 0–120
  const direct = patches(mock).length; // the next three are direct mock calls, not sent by the UI
  const r1 = mock.handle('PATCH', '/api/admin/settings', {}, { open_time: '08:05', late_window_minutes: 5 }).body;
  const r2 = mock.handle('PATCH', '/api/admin/settings', {}, { late_window_minutes: 121 }).body;
  const r3 = mock.handle('PATCH', '/api/admin/settings', {}, { late_penalty_minutes: 10 });
  check(r1.error === 'INVALID_SETTING' && r1.field === 'open_time' && r2.field === 'late_window_minutes' && r3.status === 400 && r3.body.field === 'late_penalty_minutes'
    && !('late_penalty_minutes' in mock.S.settings) && mock.S.settings.open_time === '08:30', 'mock validates start-rule settings like the contract');
  // Server 400 INVALID_SETTING lands next to the right input
  await page.fill('input[name=open_time]', '08:45');
  mock.S.forceSettingError = { field: 'open_time', message: 'Office opens must be after early start plus the early start window.' };
  await page.click('text=Save settings'); await settle(page);
  check(await page.isVisible('#err-open_time:has-text("Office opens must be after")') && await page.getAttribute('input[name=open_time]', 'aria-invalid') === 'true', 'server INVALID_SETTING for open_time shown inline');
  mock.S.forceSettingError = null;
  await page.click('text=Save settings'); await settle(page);
  check(JSON.stringify(patches(mock).at(-1).body) === '{"open_time":"08:45"}' && mock.S.settings.open_time === '08:45', 'office opens 8:45 saved alone');
  await page.fill('input[name=open_time]', '08:30'); await page.click('text=Save settings'); await settle(page);

  // UX-1: an error under a start input while the switch is off re-enables the inputs (switch stays off) until fixed
  const n0 = patches(mock).length;
  await page.fill('input[name=early_start_time]', '08:25'); await g.locator('label.switch').click();
  await page.click('text=Save settings'); await settle(page);
  check(patches(mock).length === n0 && await page.isVisible('#err-early_start_time') && !(await page.isDisabled('input[name=early_start_time]'))
    && !(await page.isChecked('input[name=start_rule_enabled]')) && await page.evaluate(() => document.activeElement.name === 'early_start_time'), 'switch off + cross-check error: inputs re-enabled, focused, switch stays off');
  await page.fill('input[name=early_start_time]', '08:00'); await page.focus('input[name=company_name]'); await page.waitForTimeout(50);
  check(await page.isDisabled('input[name=early_start_time]') && !(await page.isVisible('#err-early_start_time')), 'fixed value + focus leaves the group: inputs locked again');
  await g.locator('label.switch').click();

  // Switch off: inputs disabled + dimmed, values kept, preview "Off"; only the switch is sent
  await g.locator('label.switch').click();
  const off = await page.evaluate((sel) => ({ dis: [...document.querySelectorAll(`${sel} input:not([role=switch])`)].every((i) => i.disabled),
    vals: [...document.querySelectorAll(`${sel} input:not([role=switch])`)].map((i) => i.value).join(','), cls: document.querySelector(sel).classList.contains('off') }), group);
  check(off.dis && off.cls && off.vals === '08:00,10,08:30,10' && (await page.textContent('.start-preview')).trim() === 'Off — clock-ins are paid as punched.', `switch off: inputs disabled, values kept, preview off (${off.vals})`);
  await shot(page, '36-settings-start-rule-off', { fullPage: false });
  await page.click('text=Save settings'); await settle(page);
  check(JSON.stringify(patches(mock).at(-1).body) === '{"start_rule_enabled":false}' && mock.S.settings.start_rule_enabled === false, 'switch off saved alone');
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  check(!(await page.textContent('.ts-rules')).includes('First clock-in') && await page.locator('.ts-adj.adj-in, .ts-adj.adj-late').count() === 0, 'rule off: no start-of-day text or notes on the timesheet');
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  check(!(await page.isChecked('input[name=start_rule_enabled]')) && await page.isDisabled('input[name=open_time]'), 'reload: switch off, inputs disabled');
  await g.locator('label.switch').click();
  check(!(await page.isDisabled('input[name=open_time]')) && (await previewLines(page)).length === 5, 'switch on again: inputs enabled, preview back');
  await page.click('text=Save settings'); await settle(page);
  check(mock.S.settings.start_rule_enabled === true, 'switch on saved');

  // Timesheet: rules line, rounded first clock-ins in the daily grid and punch list, late paid from the end of the late window
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  const openSaved = await page.evaluate(() => localStorage.getItem('pc.ts.payRulesOpen'));
  await page.evaluate(() => localStorage.setItem('pc.ts.payRulesOpen', '0')); await page.reload(); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  await page.check('text=Show punches'); await settle(page);
  check((await page.textContent('.ts-rules')).startsWith(`${START_LINE} · Clock-outs`), `timesheet rules line starts with the start rule (${await page.textContent('.ts-rules')})`);
  const [ps, pe] = (await page.inputValue('select[name=period]')).split('|');
  const rep = mock.handle('GET', '/api/admin/reports/timesheet', { start: ps, end: pe }, {}).body;
  const davis = rep.employees.find((e) => e.name.startsWith('Davis'));
  const lateDays = davis.weeks.flatMap((w) => w.days).filter((d) => d.clock_in_rounded?.kind === 'late');
  const sec = page.locator(`#emp-${davis.employee_id}`);
  // Collapsed Pay rules row: late days stay visible in the week summary, in the warning color
  const sums = (await sec.locator('.ts-adj-sum .adj-late').allTextContents()).map(norm);
  check(sums.length > 0 && sums.every((t) => /^\d late \((Mon|Tue|Wed|Thu|Fri)(, (Mon|Tue|Wed|Thu|Fri))*\)$/.test(t)) && await sec.locator('.ts-adj-sum .adj-late').first().isVisible()
    && sums.reduce((n, t) => n + Number(t[0]), 0) === lateDays.length, `collapsed summary lists late days (${sums})`);
  await page.click('button.ts-adj-all'); // open every week's details
  const lateNotes = (await sec.locator('.ts-adj.adj-late').allTextContents()).map(norm);
  check(lateDays.length > 0 && lateNotes.length === lateDays.length && lateNotes.every((t) => t === 'Late in 8:35 AM → paid 8:40 AM')
    && (await sec.locator('.ts-adj.adj-late').first().getAttribute('title')).includes('pay starts at 8:40 AM, the end of the late window'), `late first clock-ins noted (${lateNotes[0]})`);
  const color = await sec.locator('.ts-adj.adj-late').first().evaluate((n) => getComputedStyle(n).color);
  const muted = await sec.locator('.ts-adj.adj-out').first().evaluate((n) => getComputedStyle(n).color);
  check(color !== muted, `late note color differs from other notes (${color} vs ${muted})`);
  const inNotes = (await page.locator('.ts-adj.adj-in').allTextContents()).map(norm);
  check(inNotes.length > 0 && inNotes.every((t) => /^In \d{1,2}:\d\d AM → paid (8:00|8:30) AM$/.test(t)) && inNotes.some((t) => t.endsWith('8:00 AM')) && inNotes.some((t) => t.endsWith('8:30 AM')),
    `early/open first clock-ins noted (${inNotes.slice(0, 4)})`);
  check(!inNotes.some((t) => /^In 8:(0\d|10) /.test(t)), 'clock-ins 8:00–8:10 are not rounded back to 8:00');
  const firstLate = lateDays[0].clock_in_rounded;
  const latePaid = await sec.locator('.ts-punches .ts-paid.late').allTextContents();
  check(latePaid.length === lateDays.length && latePaid.every((t) => t.trim() === '→ paid 8:40 AM late')
    && davis.entries.find((x) => x.id === firstLate.entry_id).paid_clock_in === firstLate.to, `punch list shows paid clock-in, late marked (${latePaid[0]})`);
  check(await page.locator('.ts-punches .ts-paid', { hasText: /→ paid 8:(00|30) AM$/ }).count() > 0, 'punch list shows early/open paid clock-ins');
  await sec.locator('.ts-adj.adj-late').first().scrollIntoViewIfNeeded();
  await shot(page, '37-timesheet-start-rule', { fullPage: false });
  await page.emulateMedia({ media: 'print' });
  check(await sec.locator('.ts-adj.adj-late').first().isVisible() && await page.isVisible('.ts-rules:has-text("First clock-in")'), 'print: start-of-day notes and rules line');
  await page.emulateMedia({ media: 'screen' });
  await page.click('button.ts-adj-all');
  await page.evaluate((v) => (v === null ? localStorage.removeItem('pc.ts.payRulesOpen') : localStorage.setItem('pc.ts.payRulesOpen', v)), openSaved);
  await page.uncheck('text=Show punches'); await settle(page);

  // A 0.1.4–0.1.6 server still returns late_penalty_minutes: no input for it and it is never sent
  mock.S.settings.late_penalty_minutes = 10;
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  await page.fill('input[name=late_window_minutes]', '12'); await page.click('text=Save settings'); await settle(page);
  check(await page.locator('[name=late_penalty_minutes]').count() === 0 && JSON.stringify(patches(mock).at(-1).body) === '{"late_window_minutes":12}' && mock.S.settings.late_window_minutes === 12,
    `old server with late_penalty_minutes: not shown, not sent (${JSON.stringify(patches(mock).at(-1).body)})`);
  await page.fill('input[name=late_window_minutes]', '10'); await page.click('text=Save settings'); await settle(page);
  delete mock.S.settings.late_penalty_minutes;
  check(patches(mock).every((c, i) => (i >= direct && i < direct + 3) || !('late_penalty_minutes' in (c.body || {}))), 'late_penalty_minutes never sent by the UI');
  await page.goto(`${ORIGIN}/admin/#/dashboard`); await settle(page);

  // Older server without the keys: no group, nothing sent for it
  const saved = Object.fromEntries(Object.entries(mock.S.settings).filter(([k]) => /^(start_rule_enabled|early_start|open_time|late_)/.test(k)));
  for (const k of Object.keys(saved)) delete mock.S.settings[k];
  await page.goto(`${ORIGIN}/admin/#/settings`); await settle(page);
  await page.fill('input[name=backup_keep]', '21'); await page.click('text=Save settings'); await settle(page);
  check(!(await g.isVisible()) && JSON.stringify(patches(mock).at(-1).body) === '{"backup_keep":21}', `old server: start group hidden, keys not sent (${JSON.stringify(patches(mock).at(-1).body)})`);
  Object.assign(mock.S.settings, saved, { backup_keep: 30 });
}
