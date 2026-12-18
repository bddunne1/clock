// Newest-first list order (2026-12-18): Time entries, Dashboard (Who's in now, Needs review), Add/Edit highlight.
// The mock sends entries oldest first (like the real server for non-flagged queries), so these checks prove the client sorts.
import { ORIGIN, check, shot, settle, NOW } from './smoke-lib.mjs';

const localDate = (iso) => new Date(iso).toLocaleDateString('sv-SE');
const desc = (l) => [...l].sort((a, b) => new Date(b.clock_in) - new Date(a.clock_in) || b.id - a.id);
/** Format ISO times in the page with the app's own time.js: [[date, time], …]. */
const fmt = (page, isos) => page.evaluate(async (l) => {
  const t = await import('/admin/js/time.js');
  return l.map((iso) => [t.fmtDate(iso), t.fmtTime(iso)]);
}, isos);
const cellText = (page, sel, cols) => page.$$eval(sel, (rows, c) => rows.map((tr) => c.map((i) => tr.cells[i].textContent.trim())), cols);

export async function orderChecks(page, mock) {
  const live = () => mock.S.entries.filter((x) => !x.deleted);
  const last = (id) => mock.S.employees.find((e) => e.id === id).last_name;

  // Dashboard: Who's in now = latest arrival first; Needs review = newest flagged first
  await page.goto(`${ORIGIN}/admin/#/dashboard`); await settle(page);
  const open = desc(live().filter((x) => !x.clock_out));
  const inNames = await cellText(page, '#who-in tbody tr', [0]);
  check(open.length > 1 && inNames.length === open.length && open.every((x, i) => inNames[i][0].includes(last(x.employee_id))),
    `dashboard Who's in now: latest clock-in on top (${inNames.map((r) => r[0].split(/\s/)[0]).join(', ')})`);
  const flagged = desc(live().filter((x) => x.flagged)).slice(0, 10);
  const want = await fmt(page, flagged.map((x) => x.clock_in));
  const when = await cellText(page, '#needs-review tbody tr', [1]);
  check(flagged.length > 0 && when.length === flagged.length && want.every(([d, t], i) => when[i][0].startsWith(d) && when[i][0].includes(`${t} to`)),
    'dashboard Needs review: newest flagged entry on top');
  await shot(page, '70-dashboard');

  // Time entries (all employees, last 30 days): newest day first, newest punch first within the day
  const to = localDate(NOW), from = localDate(NOW - 30 * 86400e3);
  await page.goto(`${ORIGIN}/admin/#/entries?from=${from}&to=${to}`); await settle(page);
  const inRange = desc(live().filter((x) => localDate(x.clock_in) >= from && localDate(x.clock_in) <= to));
  const exp = await fmt(page, inRange.map((x) => x.clock_in));
  const got = await cellText(page, '#view tbody tr', [0, 2]);
  check(got.length === exp.length && exp.every(([d, t], i) => got[i][0] === d && got[i][1] === t), `entries: newest first (${got[0]?.join(' ')} … ${got.at(-1)?.join(' ')})`);
  await shot(page, '70-entries', { fullPage: false });
  // Flagged only + one employee: still newest first
  const e1 = inRange[0].employee_id;
  await page.goto(`${ORIGIN}/admin/#/entries?employee_id=${e1}&from=${from}&to=${to}`); await settle(page);
  const mine = await fmt(page, inRange.filter((x) => x.employee_id === e1).map((x) => x.clock_in));
  const gotMine = await cellText(page, '#view tbody tr', [0, 1]);
  check(gotMine.length === mine.length && mine.every(([d, t], i) => gotMine[i][0] === d && gotMine[i][1] === t), 'entries (one employee): newest first');
  await page.goto(`${ORIGIN}/admin/#/entries?flagged=1&from=${from}&to=${to}`); await settle(page);
  const fl = await fmt(page, inRange.filter((x) => x.flagged).map((x) => x.clock_in));
  const gotFl = await cellText(page, '#view tbody tr', [0, 2]);
  check(fl.length > 0 && gotFl.length === fl.length && fl.every(([d, t], i) => gotFl[i][0] === d && gotFl[i][1] === t), 'entries (flagged only): newest first');

  // Add an older entry (a Saturday ~2 weeks back): it is highlighted and scrolled into view; then removed again
  await page.goto(`${ORIGIN}/admin/#/entries?from=${from}&to=${to}`); await settle(page);
  const sat = new Date(NOW - 14 * 86400e3); sat.setDate(sat.getDate() - ((sat.getDay() + 1) % 7));
  const day = localDate(sat.getTime());
  await page.click('.page-actions >> text=Add entry');
  await page.selectOption('.modal select[name=employee_id]', String(e1));
  await page.fill('.modal input[name=clock_in]', `${day}T09:00`); await page.fill('.modal input[name=clock_out]', `${day}T11:00`);
  await page.fill('.modal textarea[name=reason]', 'Order check'); await page.click('.modal-actions .btn-primary'); await settle(page);
  const added = live().find((x) => x.in_source === 'admin' && localDate(x.clock_in) === day && x.employee_id === e1);
  const hl = page.locator('#view tbody tr.just-saved');
  const inView = await hl.evaluate((tr) => { const r = tr.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; }).catch(() => false);
  check(added && await hl.count() === 1 && (await hl.textContent()).includes('9:00') && inView
    && await hl.evaluate((tr) => getComputedStyle(tr.cells[0]).backgroundColor !== 'rgba(0, 0, 0, 0)'), 'entries: added row highlighted and scrolled into view');
  await shot(page, '70-entries-added', { fullPage: false });
  if (added) added.deleted = true; // keep later timesheet/print numbers unchanged
}
