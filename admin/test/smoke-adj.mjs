// Timesheet "Pay rules" row (part of smoke-pay): collapsed by default with a one-line week summary (missed punches always
// visible), per-week toggle (button + aria-expanded, keyboard), global "Show pay rule details" kept in localStorage,
// expanded per-day lines with AM/PM, colspans with overtime on and off, 1024 px.
import { ORIGIN, check, shot, settle } from './smoke-lib.mjs';

const norm = (t) => (t || '').replace(/\s/g, ' ');
const KEY = 'pc.ts.payRulesOpen';

/** Visible column count of each row in a week grid (sum of colspans of displayed cells) equals the header's. */
const gridSpans = (sec) => sec.locator('.ts-week').evaluateAll((ts) => ts.map((t) => {
  const span = (tr) => [...tr.cells].filter((c) => getComputedStyle(c).display !== 'none').reduce((s, c) => s + c.colSpan, 0);
  const head = span(t.tHead.rows[0]);
  return [...t.tBodies[0].rows].every((tr) => span(tr) === head);
}).every(Boolean));

const pad = (n) => String(n).padStart(2, '0');
const localDate = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export async function adjRowChecks(page, mock, sec, g) {
  // Since 2026-12-18 an auto clock-out is paid up to 11:59 PM (not cut to closing), so it has no clock_out_rounded: found by entry.
  const auto = g.entries.find((x) => x.auto_closed && x.flagged);
  const wi = auto ? g.weeks.findIndex((w) => w.days.some((d) => d.date === localDate(auto.clock_in))) : -1;
  const w = g.weeks[wi];
  const missedDay = w && w.days.find((d) => d.date === localDate(auto.clock_in));
  check(missedDay && !missedDay.clock_out_rounded && missedDay.punched_hours === 7.03 && missedDay.lunch_deducted_minutes === 30 && missedDay.hours === 6.53,
    `mock: Garcia has a 4:57 PM in / 11:59 PM auto clock-out day paid to 11:59 PM (7.03 h − 30 min lunch = ${missedDay && missedDay.hours} h, ${missedDay && missedDay.date})`);
  const row = sec.locator('.ts-week').nth(wi).locator('tr.ts-adj-row');
  const btn = row.locator('button.ts-adj-toggle');
  const n = w.days.filter((d) => d.clock_in_rounded).length + w.days.filter((d) => d.clock_out_rounded).length + w.days.filter((d) => d.lunch_deducted_minutes > 0).length + 1; // start-of-day + the missed punch
  const net = Math.round(w.days.reduce((s, d) => s + d.hours - d.punched_hours, 0) * 100) / 100;
  const want = `${n} adjustments · −${Math.abs(net).toFixed(2)} h · 1 missed punch (Thu): paid to 11:59 PM unless edited Fix punch`;

  // Collapsed by default: label + chevron button, one summary line, no detail lines shown
  check(await page.evaluate((k) => localStorage.getItem(k), KEY) === null && await sec.locator('tr.ts-adj-row.open').count() === 0
    && await btn.getAttribute('aria-expanded') === 'false' && norm(await btn.textContent()) === '▸Pay rules', 'pay rules rows collapsed by default (button, aria-expanded=false)');
  check(norm(await row.locator('.ts-adj-sum').textContent()) === want && await row.locator('.ts-adj-sum .adj-missed').isVisible()
    && !(await row.locator('.ts-adj').first().isVisible()), `collapsed summary incl. missed punch in warning style (${norm(await row.locator('.ts-adj-sum').textContent())})`);
  check(await row.locator('.ts-adj-sum a.adj-fix').getAttribute('href') === `#/entries?employee_id=${g.employee_id}&from=${missedDay.date}&to=${missedDay.date}`,
    'collapsed summary: "Fix punch" links to that day on Time entries');
  const rowH = (await row.boundingBox()).height;
  check(rowH < 40, `collapsed row is one compact line (${rowH}px)`);
  check(await gridSpans(sec), 'collapsed: every week row spans the header columns (OT off, tail 5)');
  await row.scrollIntoViewIfNeeded();
  await shot(page, '40-timesheet-pay-rules-collapsed', { fullPage: false });

  // Per-week toggle: click opens; keyboard (Enter / Space) closes and reopens
  await btn.click();
  const lines = (await row.locator('.ts-adj').allTextContents()).map(norm);
  check(await btn.getAttribute('aria-expanded') === 'true' && await row.locator('.ts-adj.adj-missed').isVisible() && !(await row.locator('.ts-adj-sum').isVisible())
    && await sec.locator('tr.ts-adj-row.open').count() === 1, 'toggle expands only that week (aria-expanded=true)');
  check(lines.includes('Missed punch: auto clock-out 11:59 PM → paid to 11:59 PM unless edited Fix') && lines.includes('Punched 7.03 h → paid 6.53 h'), `expanded: missed-punch + punched → paid lines (${lines.filter((t) => /Missed|7\.03/.test(t))})`);
  check(lines.some((t) => t === 'Short lunch: −10 min (30 min required)') && lines.some((t) => t === 'Short lunch: −30 min (30 min required)')
    && lines.filter((t) => t.startsWith('Out ')).every((t) => /^Out \d{1,2}:\d\d PM → paid (4:50|2:20) PM$/.test(t)), 'expanded: short lunch lines (incl. the missed-punch day), AM/PM');
  const titles = await row.locator('.ts-adj').evaluateAll((els) => els.map((e) => e.title));
  check(titles.every(Boolean) && titles.some((t) => t.startsWith('Forgot to clock out (in 4:57') && t.includes('flagged') && t.includes('paid up to 11:59 PM until someone edits the clock-out')),
    'every detail line has a plain-words tooltip (missed punch: paid up to the auto clock-out until edited)');
  check(await row.locator('.ts-adj.adj-missed').evaluate((e) => getComputedStyle(e).color) === await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--out').trim())
    .then((hex) => `rgb(${hex.slice(1).match(/../g).map((x) => parseInt(x, 16)).join(', ')})`), 'missed punch line uses the --out warning token');
  check(await gridSpans(sec), 'expanded: every week row spans the header columns');
  await shot(page, '41-timesheet-pay-rules-expanded', { fullPage: false });
  await btn.focus(); await page.keyboard.press('Enter');
  const closedByKey = await btn.getAttribute('aria-expanded') === 'false';
  await page.keyboard.press('Space');
  check(closedByKey && await btn.getAttribute('aria-expanded') === 'true', 'toggle works from the keyboard (Enter closes, Space opens)');
  await btn.click();

  // Global control: opens all, remembered across period changes and reloads; individual rows can still override
  const all = page.locator('button.ts-adj-all');
  check(norm(await all.textContent()) === 'Show pay rule details' && await all.getAttribute('aria-pressed') === 'false', 'global "Show pay rule details" button');
  await all.click();
  const nRows = await page.locator('tr.ts-adj-row').count();
  check(nRows > 1 && await page.locator('tr.ts-adj-row.open').count() === nRows && norm(await all.textContent()) === 'Hide pay rule details'
    && await page.evaluate((k) => localStorage.getItem(k), KEY) === '1', `global toggle opens every week (${nRows}) and saves ${KEY}=1`);
  await btn.click();
  check(await btn.getAttribute('aria-expanded') === 'false' && await page.locator('tr.ts-adj-row.open').count() === nRows - 1, 'a week can still be closed on its own');
  await page.selectOption('select[name=period]', { index: 0 }); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  check(await page.locator('tr.ts-adj-row.open').count() === nRows, 'period change re-renders with every week open (saved choice)');
  await page.reload(); await settle(page);
  check(await page.locator('tr.ts-adj-row.open').count() === nRows && await page.locator('button.ts-adj-all').getAttribute('aria-pressed') === 'true', 'reload keeps the saved choice');
  await page.setViewportSize({ width: 1024, height: 768 });
  await row.scrollIntoViewIfNeeded();
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), '1024 px expanded: no horizontal scroll');
  await shot(page, '42-timesheet-pay-rules-1024', { fullPage: false });
  await page.setViewportSize({ width: 1366, height: 900 });

  // Overtime on: tail is 6 columns (Regular, OT, Holiday, PTO, Vacation, Paid); spans still line up open and closed
  mock.S.settings.ot_enabled = true;
  await page.reload(); await settle(page);
  const okOpen = await gridSpans(sec);
  await page.click('.ts-adj-all');
  check(okOpen && await gridSpans(sec) && await row.locator('.ts-adj-sum').getAttribute('colspan') === '13', 'OT on: pay rules row spans match (tail 6), open and closed');
  check(await page.evaluate((k) => localStorage.getItem(k), KEY) === '0', `global toggle off saves ${KEY}=0`);
  mock.S.settings.ot_enabled = false;
  await page.reload(); await settle(page);
  await page.goto(`${ORIGIN}/admin/#/timesheets`); await settle(page);
  await page.selectOption('select[name=period]', { index: 1 }); await settle(page);
  await page.check('text=Show punches'); await settle(page);
  await punchActionChecks(page, mock, sec, g, auto, missedDay);
}

/** Timesheet punch list: Edit / Delete per punch (screen only); the edit modal has "Delete entry…" too. Mock restored afterwards. */
async function punchActionChecks(page, mock, sec, g, auto, missedDay) {
  const autoRow = sec.locator('.ts-punches tbody tr', { hasText: 'Auto clock-out' });
  check(await autoRow.count() === 1 && await autoRow.locator('button:has-text("Edit")').isVisible() && await autoRow.locator('button:has-text("Delete")').isVisible(),
    'timesheet punch list: Edit + Delete on the auto clock-out punch');
  await autoRow.locator('button:has-text("Edit")').click();
  check(await page.isVisible('.modal .entry-delete:has-text("Delete entry")'), 'edit modal offers "Delete entry…"');
  await page.click('.modal button:has-text("Cancel")');
  const paidBefore = Number((await sec.locator('.ts-emp-total strong').textContent()).match(/[\d.]+/)[0]);
  await autoRow.locator('button:has-text("Delete")').click();
  await page.click('.modal button:has-text("Delete entry")');
  check(await page.isVisible('.modal .alert-error, .modal .field-error, .modal [role=alert]:not([hidden])') || !mock.S.entries.find((x) => x.id === auto.id).deleted, 'delete without a reason is refused');
  await page.fill('.modal textarea[name=reason]', 'Duplicate test punch');
  await page.click('.modal button:has-text("Delete entry")'); await settle(page);
  const paidAfter = Number((await sec.locator('.ts-emp-total strong').textContent()).match(/[\d.]+/)[0]);
  check(mock.S.entries.find((x) => x.id === auto.id).deleted && await sec.locator('.ts-punches tbody tr', { hasText: 'Auto clock-out' }).count() === 0
    && Math.abs(paidBefore - paidAfter - missedDay.hours) < 0.005, `timesheet Delete removes the punch and reloads (paid ${paidBefore} → ${paidAfter})`);
  await page.locator('.ts-week').first().scrollIntoViewIfNeeded();
  delete mock.S.entries.find((x) => x.id === auto.id).deleted; // restore for later parts
  await page.reload(); await settle(page);
}
