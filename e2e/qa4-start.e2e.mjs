// QA round 4 (start-of-day rule) e2e: Playwright, real server, temp data dir, 1366×768.
// Settings "Start of day (first clock-in)" group: defaults, live preview, switch greys inputs, E + G < O error under
// the right input (client and server paths), saving + reload; timesheet "in 8:35 → 8:40 late" notes + punches column.
// 2026-12-18: late first clock-ins are paid from the end of the late window (8:40); late_penalty_minutes removed.
// Run: TZ=America/Chicago node e2e/qa4-start.e2e.mjs [screenshotDir]
// Checks tagged "BUG-n" are known open bugs: they print KNOWN and do not fail the run.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = mkdtempSync(path.join(tmpdir(), 'punchclock-qa4-e2e-'));
const SHOTS = process.argv[2] || path.join(tmpdir(), 'punchclock-qa4-shots');
mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const check = (ok, msg, known) => {
  console.log(`${ok ? 'ok  ' : known ? `KNOWN ${known}` : 'FAIL'} ${msg}`);
  if (!ok && !known) failures++;
};

const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', path.join(ROOT, 'server/src/index.js')], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: DATA, TZ: process.env.TZ || 'America/Chicago' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let browser;
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  let cookie = '';
  const api = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const t = await res.text();
    try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: t }; }
  };
  await api('POST', '/api/setup', { username: 'qa', password: 'password123' });

  // A worked Mon–Thu at least 3 days ago (real clock; entries cannot be in the future). Not Fri: closing 2:30 PM there,
  // so Ann's 4:55 PM out would be paid as punched (no 4:50 note, 7.75 h) and the Friday lunch threshold differs.
  // Not Sat/Sun: keeps DST change days (Sundays) out. QA_TODAY=YYYY-MM-DD (test-only, must not be after the real
  // today) fakes "today" so every weekday can be checked: for d in 14 15 16 17 18 19 20; do QA_TODAY=2026-12-$d …; done
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(process.env.QA_TODAY || '');
  const t0 = m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : new Date();
  let day = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - 3);
  while (![1, 2, 3, 4].includes(day.getDay())) day = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1);
  console.log(`     today ${ymd(t0)}${m ? ' (QA_TODAY)' : ''} → worked day ${ymd(day)} (${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day.getDay()]})`);
  const D = ymd(day);
  const at = (h, m, s = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, s).toISOString();
  const mk = async (first, last) => (await api('POST', '/api/admin/employees', { first_name: first, last_name: last })).data.employee;
  const ann = await mk('Ann', 'Alpha'); const bob = await mk('Bob', 'Beta'); const cat = await mk('Cat', 'Gamma'); const dan = await mk('Dan', 'Delta');
  const seed = async (e, a, b) => check((await api('POST', '/api/admin/entries', { employee_id: e.id, clock_in: a, clock_out: b, reason: 'qa' })).status === 201, `seed ${e.first_name} ${a}`);
  await seed(ann, at(8, 35), at(12, 0)); await seed(ann, at(12, 30), at(16, 55)); // late → 8:40; back from lunch untouched
  await seed(bob, at(7, 45), at(12, 0)); // early → 8:00
  await seed(cat, at(8, 7), at(12, 0)); // paid as punched
  await seed(dan, at(8, 20), at(12, 0)); // open → 8:30

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await ctx.newPage();
  const pageErrors = [];
  p.on('pageerror', (e) => pageErrors.push(String(e)));
  await p.goto(`${base}/admin/#/login`);
  await p.fill('input[name=username]', 'qa');
  await p.fill('input[name=password]', 'password123');
  await p.press('input[name=password]', 'Enter');
  await p.waitForURL(/#\/(dashboard|$)/, { timeout: 5000 }).catch(() => {});

  // ---- Settings group ----
  const DEF = { start_rule_enabled: true, early_start_time: '08:00', early_start_grace_minutes: 10, open_time: '08:30', late_window_minutes: 10 };
  // same-hash goto does not re-render: always reload so every block starts from the stored values
  const openSettings = async () => { await p.goto(`${base}/admin/#/settings`); await p.reload(); await p.waitForSelector('.rg-start .start-preview li, .rg-start .start-preview p'); };
  await openSettings();
  const grp = p.locator('.rg-start');
  check(await grp.locator('h3').innerText() === 'Start of day (first clock-in)', 'group heading "Start of day (first clock-in)"');
  const val = (k) => p.locator(`[name=${k}]`).inputValue();
  check(await p.locator('[name=start_rule_enabled]').isChecked(), 'switch on by default');
  check(JSON.stringify(await Promise.all(['early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes'].map(val))) === JSON.stringify(['08:00', '10', '08:30', '10']), 'default values 08:00/10/08:30/10');
  check(await p.locator('[name=late_penalty_minutes]').count() === 0 && !/penalty/i.test(await grp.innerText()), 'no Late penalty input');
  const lines = async () => (await grp.locator('.start-preview li').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
  const previewText = async () => (await grp.locator('.start-preview').innerText()).replace(/\s+/g, ' ').trim();
  let L = await lines();
  console.log('     preview:', JSON.stringify(L));
  check(L.length === 5 && /Before 8:00.*8:00/.test(L[0]) && /8:00–8:10.*actual/.test(L[1]) && /8:11–8:30.*8:30/.test(L[2]) && /8:31–8:40.*late: paid from 8:40$/.test(L[3]) && /After 8:40.*actual/.test(L[4]), 'default preview: 5 bands, "8:31–8:40 → late: paid from 8:40"');
  await p.screenshot({ path: path.join(SHOTS, 'qa4-settings-default.png'), fullPage: true }); await grp.screenshot({ path: path.join(SHOTS, 'qa4-group-default.png') });

  // live preview updates
  await p.fill('[name=late_window_minutes]', '15');
  L = await lines();
  check(/8:31–8:45.*late: paid from 8:45$/.test(L[3]) && /After 8:45/.test(L[4]), `late window 15 → preview "${L[3]}"`);
  await p.fill('[name=late_window_minutes]', '10');
  await p.fill('[name=open_time]', '09:00');
  L = await lines();
  check(/8:11–9:00/.test(L[2]) && /9:01–9:10/.test(L[3]) && /After 9:10/.test(L[4]), `open 09:00 → preview ${JSON.stringify(L.slice(2))}`);
  await p.fill('[name=late_window_minutes]', '0');
  L = await lines();
  check(L.length === 4 && /After 9:00/.test(L[3]), `late window 0 → no late band (${JSON.stringify(L)})`);
  await p.fill('[name=late_window_minutes]', '10');
  await p.fill('[name=early_start_grace_minutes]', '0');
  L = await lines();
  check(/^8:00 /.test(L[1]) && /8:01–9:00/.test(L[2]), `grace 0 → "${L[1]}" / "${L[2]}"`);

  // switch off greys + disables inputs; preview says off
  await p.locator('.rg-start label.switch').click();
  const disabled = await Promise.all(['early_start_time', 'early_start_grace_minutes', 'open_time', 'late_window_minutes'].map((k) => p.locator(`[name=${k}]`).isDisabled()));
  check(disabled.every(Boolean), 'switch off → all four inputs disabled');
  const op = await p.locator('[name=open_time]').evaluate((el) => getComputedStyle(el.closest('.field')).opacity);
  check(Number(op) < 1, `switch off → fields greyed (opacity ${op})`);
  check(/Off/.test(await previewText()), `switch off → preview "${await previewText()}"`);
  await p.screenshot({ path: path.join(SHOTS, 'qa4-settings-off.png'), fullPage: true }); await grp.screenshot({ path: path.join(SHOTS, 'qa4-group-off.png') });
  await p.locator('.rg-start label.switch').click();
  check(!(await p.locator('[name=open_time]').isDisabled()), 'switch back on → inputs enabled, values kept');
  check(await val('open_time') === '09:00', 'value kept across off/on');

  // cross-check errors under the right input (client side)
  { const cur = (await api('GET', '/api/admin/settings')).data.settings; check(Object.keys(DEF).every((k) => cur[k] === DEF[k]), 'preview edits were never saved'); }
  await api('PATCH', '/api/admin/settings', DEF);
  await openSettings();
  const errOf = (k) => p.locator(`#err-${k}`);
  const save = () => p.locator('button[type=submit]', { hasText: 'Save settings' }).click();
  await p.fill('[name=early_start_time]', '08:25');
  check(/must be before/.test(await previewText()), `E 08:25 → preview shows the error ("${await previewText()}")`);
  await save();
  await p.waitForTimeout(300);
  check(await errOf('early_start_time').isVisible() && /before the office opens/.test(await errOf('early_start_time').innerText()), `E 08:25 save → error under Early start: "${await errOf('early_start_time').innerText()}"`);
  check(!(await errOf('open_time').isVisible()) && !(await errOf('early_start_grace_minutes').isVisible()), 'only one error shown');
  await p.screenshot({ path: path.join(SHOTS, 'qa4-settings-crosscheck.png'), fullPage: true }); await grp.screenshot({ path: path.join(SHOTS, 'qa4-group-crosscheck.png') });
  await openSettings();
  await p.fill('[name=early_start_grace_minutes]', '30');
  await save(); await p.waitForTimeout(300);
  check(await errOf('early_start_grace_minutes').isVisible(), 'G 30 → error under Early start window');
  await openSettings();
  await p.fill('[name=open_time]', '08:10');
  await save(); await p.waitForTimeout(300);
  check(await errOf('open_time').isVisible(), 'O 08:10 → error under Office opens');
  await openSettings();
  await p.fill('[name=open_time]', '08:00'); await p.fill('[name=early_start_grace_minutes]', '5');
  await save(); await p.waitForTimeout(300);
  check(await errOf('early_start_grace_minutes').isVisible() && !(await errOf('open_time').isVisible()), 'O + G both changed → error under Early start window (first of E, G, O)');
  check((await api('GET', '/api/admin/settings')).data.settings.open_time === '08:30', 'nothing saved after client errors');

  // server path: client check bypassed (stale page while another admin changed the stored values)
  await openSettings();
  await api('PATCH', '/api/admin/settings', { early_start_time: '07:00', open_time: '07:30' });
  await p.fill('[name=early_start_grace_minutes]', '25'); // client sees E 08:00 O 08:30 → OK; server merges 07:00 + 25 vs 07:30 → OK
  await p.fill('[name=early_start_grace_minutes]', '35'); // client: 8:00+35 ≥ 8:30 → client error first
  await save(); await p.waitForTimeout(300);
  check(await errOf('early_start_grace_minutes').isVisible(), 'stale page: client still flags G 35');
  await api('PATCH', '/api/admin/settings', { early_start_time: '08:00', open_time: '08:30' });

  // invalid number in the group
  await openSettings();
  await p.fill('[name=late_window_minutes]', '121');
  await save(); await p.waitForTimeout(300);
  check(await errOf('late_window_minutes').isVisible(), `late window 121 → error under Late window ("${await errOf('late_window_minutes').innerText().catch(() => '')}")`);
  { const r = await api('PATCH', '/api/admin/settings', { late_penalty_minutes: 10 }); check(r.status === 400 && r.data.error === 'INVALID_SETTING' && r.data.field === 'late_penalty_minutes', `PATCH late_penalty_minutes → 400 (${r.status} ${r.data.field})`); }

  // change while off: an invalid E then switching off → error must still be fixable
  await openSettings();
  await p.fill('[name=early_start_time]', '08:25');
  await p.locator('.rg-start label.switch').click();
  await save(); await p.waitForTimeout(300);
  const offErr = await errOf('early_start_time').isVisible();
  const offDis = await p.locator('[name=early_start_time]').isDisabled();
  const offSw = await p.locator('[name=start_rule_enabled]').isChecked();
  const offFocus = await p.evaluate(() => document.activeElement && document.activeElement.name);
  check(offErr && !offDis && !offSw && offFocus === 'early_start_time', `UX-1 fixed: invalid E then switch off + save → error under an enabled, focused input, switch stays off (error=${offErr}, disabled=${offDis}, switch=${offSw}, focus=${offFocus})`);
  await p.fill('[name=early_start_time]', '08:00');
  await save(); await p.waitForTimeout(500);
  const offSaved = (await api('GET', '/api/admin/settings')).data.settings;
  check(offSaved.start_rule_enabled === false && offSaved.early_start_time === '08:00' && await p.locator('[name=early_start_time]').isDisabled(),
    `UX-1: fixed value saves with the switch off and the inputs lock again (enabled=${offSaved.start_rule_enabled}, E=${offSaved.early_start_time})`);
  await p.screenshot({ path: path.join(SHOTS, 'qa4-settings-off-error.png'), fullPage: true }); await grp.screenshot({ path: path.join(SHOTS, 'qa4-group-off-error.png') });

  // save a valid change and reload
  await api('PATCH', '/api/admin/settings', DEF);
  await openSettings();
  await p.fill('[name=late_window_minutes]', '15');
  await p.fill('[name=open_time]', '08:45');
  await save();
  await p.waitForTimeout(500);
  let st = (await api('GET', '/api/admin/settings')).data.settings;
  check(st.late_window_minutes === 15 && st.open_time === '08:45' && !('late_penalty_minutes' in st), `saved: late window ${st.late_window_minutes}, open ${st.open_time}, no penalty key`);
  await openSettings();
  check(await val('late_window_minutes') === '15' && await val('open_time') === '08:45', 'reload shows saved values');
  const audit = (await api('GET', '/api/admin/audit?entity=settings&limit=5')).data.items[0];
  check(audit.action === 'settings.update' && audit.after.open_time === '08:45' && audit.after.late_window_minutes === 15 && audit.before.open_time === '08:30', 'audit row for the UI save');
  await api('PATCH', '/api/admin/settings', { late_window_minutes: 10, open_time: '08:30' }); // back to defaults

  // ---- Timesheet ----
  const openTs = async () => {
    await p.goto(`${base}/admin/#/timesheets?start=${D}&end=${D}&punches=1`); await p.reload();
    await p.waitForSelector('.ts-week');
  };
  await openTs();
  const adj = (await p.locator('.ts-adj').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim()); // collapsible Pay rules row (0.1.3): AM/PM, nbsp
  console.log('     notes:', JSON.stringify(adj));
  check(adj.includes('Late in 8:35 AM → paid 8:40 AM'), 'Ann note "Late in 8:35 AM → paid 8:40 AM"');
  check(adj.includes('In 7:45 AM → paid 8:00 AM'), 'Bob note "In 7:45 AM → paid 8:00 AM"');
  check(adj.includes('In 8:20 AM → paid 8:30 AM'), 'Dan note "In 8:20 AM → paid 8:30 AM"');
  check(!adj.some((s) => /In 8:07/.test(s)), 'Cat (8:07) has no clock-in note');
  check(adj.includes('Out 4:55 PM → paid 4:50 PM') && !adj.some((s) => /Short lunch/.test(s)), 'Ann out 4:55 PM → paid 4:50 PM, gap 30 min → no lunch deduction');
  const lateCls = await p.locator('.ts-adj', { hasText: /Late in 8:35/ }).getAttribute('class');
  check(/adj-late/.test(lateCls), `late note styled as late (${lateCls})`);
  const punchText = (await p.locator('.ts-punches').allInnerTexts()).join('\n');
  check(/paid 8:40 AM late|paid 8:40 late/i.test(punchText.replace(/\s+/g, ' ')), 'punches column shows "→ paid 8:40 … late" for Ann');
  check(/paid 8:00/.test(punchText) && /paid 8:30/.test(punchText), 'punches column shows paid 8:00 (Bob) and 8:30 (Dan)');
  const header = await p.locator('.timesheet').innerText();
  check(/First clock-in before 8:00 paid from 8:00, 8:11–8:30 from 8:30, 8:31–8:40 from 8:40/.test(header), 'timesheet header states the start rule');
  // Ann paid hours: 8:40–12:00 (3.33) + 12:30–16:50 (4.33) = 7:40 h = 7.67
  const t = (await api('GET', `/api/admin/reports/timesheet?start=${D}&end=${D}&employee_id=${ann.id}`)).data.employees[0];
  check(t.total === 7.67, `Ann API total 7.67 (got ${t.total})`);
  check(/7\.67/.test(header), 'Ann 7.67 shown');
  await p.screenshot({ path: path.join(SHOTS, 'qa4-timesheet.png'), fullPage: true }); await p.locator('.ts-week').first().screenshot({ path: path.join(SHOTS, 'qa4-ts-week.png') }); await p.locator('.ts-punches').first().screenshot({ path: path.join(SHOTS, 'qa4-ts-punches.png') });

  // switch off through the UI → notes gone
  await openSettings();
  await p.locator('.rg-start label.switch').click();
  await save(); await p.waitForTimeout(500);
  st = (await api('GET', '/api/admin/settings')).data.settings;
  check(st.start_rule_enabled === false, 'switch off saved');
  await openTs();
  const adj2 = (await p.locator('.ts-adj').allInnerTexts()).map((s) => s.trim());
  check(!adj2.some((s) => /^(In|Late in) /.test(s.replace(/\s+/g, ' '))), `switch off → no clock-in notes (${JSON.stringify(adj2)})`);
  check(!/First clock-in/.test(await p.locator('.timesheet').innerText()), 'switch off → header has no start rule');
  check(pageErrors.length === 0, `no page errors (${pageErrors.join(' | ')})`);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  if (browser) await browser.close();
  child.kill();
  rmSync(DATA, { recursive: true, force: true });
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
