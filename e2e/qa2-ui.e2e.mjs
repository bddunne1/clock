// QA round 2 e2e (Playwright, real server, temp data dir, 1366×768):
//  1. very long names / messages / company / announcement → kiosk + admin layout (screenshots);
//  2. kiosk with a physical keyboard: slow PIN typing, Esc/Backspace, rapid back-to-back badge scans
//     for two different people;
//  3. keyboard-only admin: login, focus visible, modal focus trap, Esc closes + focus returns.
// Run: TZ=America/Chicago node e2e/qa2-ui.e2e.mjs [screenshotDir]
// Checks prefixed "R2-BUG-n" are known open bugs: they print KNOWN and do not fail the run.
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
const DATA = mkdtempSync(path.join(tmpdir(), 'punchclock-qa2-e2e-'));
const SHOTS = process.argv[2] || path.join(tmpdir(), 'punchclock-qa2-shots');
mkdirSync(SHOTS, { recursive: true });
const VIEW = { width: 1366, height: 768 };

let failures = 0;
const check = (ok, msg, known) => {
  const tag = ok ? 'ok  ' : known ? `KNOWN ${known}` : 'FAIL';
  console.log(`${tag} ${msg}`);
  if (!ok && !known) failures++;
};

const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', path.join(ROOT, 'server/src/index.js')], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: DATA, TZ: process.env.TZ || 'America/Chicago' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

/** In-page layout probe: page-level horizontal scroll + listed elements overflowing or off-screen. */
const layoutProbe = (selectors) => {
  const out = { pageOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, issues: [] };
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.hidden || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const clipped = cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '' || cs.overflowX === 'hidden';
      if (el.scrollWidth > el.clientWidth + 1 && !['auto', 'scroll'].includes(cs.overflowX)) {
        if (clipped) (out.truncated = out.truncated || []).push(sel);
        else out.issues.push(`${sel}: content ${el.scrollWidth}px > box ${el.clientWidth}px`);
      }
      if (el.scrollHeight > el.clientHeight + 1 && clipped) (out.truncated = out.truncated || []).push(`${sel} (lines)`);
      if (r.right > innerWidth + 1) out.issues.push(`${sel}: right edge ${Math.round(r.right)} > ${innerWidth}`);
      if (r.bottom > innerHeight + 1 && getComputedStyle(document.body).overflowY === 'hidden') out.issues.push(`${sel}: bottom ${Math.round(r.bottom)} > ${innerHeight} (page cannot scroll)`);
    }
  }
  return out;
};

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

  // --- data: maximum-length values (API limits: names 100, message 500, company 100, announcement 200 per R2 rules)
  const LONGWORD = 'Wolfeschlegelsteinhausenbergerdorffvoralternwarengewissenhaftschaferswessenschafewarenwohlgepflege'.slice(0, 100);
  const LONGNAME = 'Maximiliana-Alexandrina Konstantinopoulou-Papadimitriou van der Westhuizen-Oyelaran y Montenegro III'.slice(0, 100);
  const COMPANY = 'Northwestern Regional Interdisciplinary Occupational Therapy & Rehabilitation Associates, LLC Inc.'.slice(0, 100);
  const ANNOUNCE = ('Reminder: the parking lot resurfacing starts Monday — please use the overflow lot behind the warehouse. ' +
    'Timesheets are due Friday by noon. Supercalifragilisticexpialidociouslylongunbrokenwordthatkeepsgoingandgoingforeverandever. ').repeat(3).slice(0, 200);
  const MESSAGE = ('Happy work anniversary! Thanks for ten fantastic years of keeping the front desk running smoothly. ' +
    'Pneumonoultramicroscopicsilicovolcanoconiosis-level-dedication-right-there-in-one-unbroken-token. ').repeat(4).slice(0, 500);
  const s = await api('PATCH', '/api/admin/settings', { company_name: COMPANY, announcement: ANNOUNCE, kiosk_confirm_seconds: 10 });
  check(s.status === 200, 'max-length company + announcement accepted');
  const mk = async (body) => (await api('POST', '/api/admin/employees', body)).data.employee;
  const longA = await mk({ first_name: LONGWORD, last_name: LONGNAME, employee_code: 'C'.repeat(50), badge_id: 'BADGE-LONG-1', message: MESSAGE });
  const longB = await mk({ first_name: LONGNAME, last_name: LONGWORD, badge_id: 'BADGE-LONG-2', message: MESSAGE });
  const ana = await mk({ first_name: 'Ana', last_name: 'Quick', badge_id: '0001234567' });
  const bob = await mk({ first_name: 'Bob', last_name: 'Rapid', badge_id: '0007654321' });
  const cyd = await mk({ first_name: 'Cyd', last_name: 'Fast', badge_id: '0001111111' });
  const dee = await mk({ first_name: 'Dee', last_name: 'Faster', badge_id: '0002222222' });
  const pinny = await mk({ first_name: 'Pia', last_name: 'Keys', pin: '2468' });
  check(longA && longB && ana && bob && pinny, 'employees created');

  browser = await chromium.launch();
  const kctx = await browser.newContext({ viewport: VIEW });
  const k = await kctx.newPage();
  await k.goto(`${base}/`);
  await k.waitForFunction(() => document.getElementById('company').textContent.trim().length > 5);
  await k.waitForTimeout(300);

  // ---------- 1. kiosk layout with long text
  let probe = await k.evaluate(layoutProbe, ['.company', '.announcement', '#announcement-text', '.pad', '.keypad button.ok', '.clock']);
  await k.screenshot({ path: path.join(SHOTS, 'kiosk-idle-long.png') });
  check(probe.pageOverflowX <= 0 && !probe.issues.length, `kiosk idle: no overflow with long company/announcement ${JSON.stringify(probe)}`);
  const annShown = await k.evaluate(() => { const el = document.getElementById('announcement-text'); return { lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '24')), len: el.textContent.length }; });
  console.log(`info kiosk idle truncates (ellipsis): ${JSON.stringify(probe.truncated || [])}; a ${annShown.len}-char announcement shows ~${annShown.lines} lines`);
  const okBox = await k.locator('.keypad button.ok').boundingBox();
  check(okBox && okBox.y + okBox.height <= VIEW.height, `kiosk idle: "Clock in/out" fully on screen (bottom ${okBox && Math.round(okBox.y + okBox.height)})`);

  const scan = async (badge, delay = 8) => { await k.keyboard.type(badge, { delay }); await k.keyboard.press('Enter'); };
  const resultName = () => k.locator('#result-name').textContent();
  const waitResult = async () => { await k.waitForSelector('#result:not([hidden])', { timeout: 5000 }); await k.waitForTimeout(150); };

  await scan('BADGE-LONG-1');
  await waitResult();
  probe = await k.evaluate(layoutProbe, ['#result-title', '#result-name', '#result-message', '#result-announcement', '.result-body']);
  await k.screenshot({ path: path.join(SHOTS, 'kiosk-confirm-long.png') });
  check(probe.pageOverflowX <= 0 && !probe.issues.length, `kiosk confirm: long name/message/announcement fit 1366×768 ${JSON.stringify(probe)}`);
  const nameOk = await k.evaluate(() => {
    const el = document.getElementById('result-name');
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.textContent.length > 50;
  });
  check(nameOk, 'kiosk confirm: long first name visible inside the viewport');
  await k.keyboard.press('Escape');
  await k.waitForTimeout(200);

  // ---------- 2. physical keyboard + rapid scans
  const punchesFor = async (id) => (await api('GET', `/api/admin/entries?from=2000-01-01&to=2100-01-01&employee_id=${id}`)).data.entries.length;

  // Two people back-to-back, 150 ms apart (second walks up as the first walks away).
  await scan('0001234567');
  await k.waitForTimeout(150);
  await scan('0007654321');
  await waitResult();
  await k.waitForTimeout(400);
  check((await punchesFor(ana.id)) === 1 && (await punchesFor(bob.id)) === 1, 'two scans 150 ms apart → both punched');
  check((await resultName()) === 'Bob', `screen shows the second person (got "${await resultName()}")`);
  await k.keyboard.press('Escape');

  // Truly back-to-back: second scan starts right after the first Enter (first request still in flight).
  await scan('0001111111', 5);
  await scan('0002222222', 5);
  await k.waitForTimeout(800);
  const cydN = await punchesFor(cyd.id), deeN = await punchesFor(dee.id);
  check(cydN === 1 && deeN === 1, `scans with no gap → both punched (second one not dropped while the first is in flight) (cyd=${cydN}, dee=${deeN}, screen="${await resultName()}")`,
    undefined);
  await k.keyboard.press('Escape');
  await k.waitForTimeout(200);

  // Slow human typing with corrections: "99" Esc, then 2-4-6-8 Backspace 8 Enter.
  for (const key of ['9', '9', 'Escape', '2', '4', '6', '8', 'Backspace', '8']) { await k.keyboard.press(key); await k.waitForTimeout(120); }
  const dots = await k.evaluate(() => document.querySelectorAll('#pin-display .dot.filled').length);
  check(dots === 4, `keypad shows 4 masked digits after corrections (got ${dots})`);
  await k.keyboard.press('Enter');
  await waitResult();
  check((await resultName()) === 'Pia' && (await punchesFor(pinny.id)) === 1, 'physical keyboard PIN (with Esc/Backspace) punches the right person');
  await k.keyboard.press('Escape');
  await k.waitForTimeout(200);

  // A fast typist (30 ms/key) is indistinguishable from a reader: PIN goes out as a badge.
  await k.keyboard.type('2468', { delay: 30 });
  await k.keyboard.press('Enter');
  await waitResult();
  const fastTitle = await k.locator('#result-title').textContent();
  console.log(`info fast-typed PIN (30 ms/key) → "${fastTitle}" (spec: speed decides; see ambiguity note)`);
  await k.keyboard.press('Escape');

  // A held key must not look like a burst; Tab/space are swallowed (no focus ring wandering).
  await k.keyboard.down('5'); await k.waitForTimeout(600); await k.keyboard.up('5');
  await k.waitForTimeout(200);
  const afterHold = await k.evaluate(() => document.querySelectorAll('#pin-display .dot.filled').length);
  check(afterHold <= 1, `held key enters at most one digit (got ${afterHold})`);
  await k.keyboard.press('Escape');

  // ---------- 3. admin: long names layout + keyboard only
  const actx = await browser.newContext({ viewport: VIEW });
  const a = await actx.newPage();
  await a.goto(`${base}/admin/`);
  await a.waitForSelector('input[name=username]');
  const focusedName = await a.evaluate(() => document.activeElement?.name);
  const focusedTag = await a.evaluate(() => document.activeElement?.tagName.toLowerCase());
  check(focusedName === 'username', `R2-BUG-10: login: username field focused on load (focus is on <${focusedTag}>; router focuses #view after render, so typing goes nowhere and Tab lands on "Back to kiosk")`,
    focusedName === 'username' ? undefined : 'R2-BUG-10');
  for (let i = 0; i < 6 && (await a.evaluate(() => document.activeElement?.name)) !== 'username'; i++) await a.keyboard.press('Tab');
  await a.keyboard.type('qa');
  await a.keyboard.press('Tab');
  await a.keyboard.type('password123');
  await a.keyboard.press('Enter');
  await a.waitForSelector('#sidebar:not([hidden])', { timeout: 5000 });
  check(true, 'keyboard-only login works');

  // Put a long-named person on the dashboard (clocked in) and in entries/timesheets.
  for (const route of ['dashboard', 'employees', 'entries', 'timesheets', 'audit']) {
    await a.goto(`${base}/admin/#/${route}`);
    await a.waitForTimeout(700);
    if (route === 'entries') {
      // show today's range for everyone
      await a.waitForTimeout(300);
    }
    probe = await a.evaluate(layoutProbe, ['.view', 'table', 'td', '.page-head', '.card']);
    await a.screenshot({ path: path.join(SHOTS, `admin-${route}-long.png`), fullPage: false });
    const pageOk = probe.pageOverflowX <= 0 && !probe.issues.some((x) => x.startsWith('.view'));
    check(pageOk, `R2-BUG-5: admin ${route}: no page-level horizontal scroll with 100-char names (overflow ${probe.pageOverflowX}px)`, pageOk ? undefined : 'R2-BUG-5');
    const wide = probe.issues.filter((x) => x.startsWith('table:'));
    check(!wide.length, `R2-BUG-5: admin ${route}: table fits its column (long names do not push other columns off-screen) ${JSON.stringify(wide.slice(0, 1))}`, wide.length ? 'R2-BUG-5' : undefined);
    if (route === 'employees') {
      const edit = a.locator('tr', { hasText: LONGWORD.slice(0, 30) }).first().locator('button', { hasText: 'Edit' });
      const box = await edit.boundingBox().catch(() => null);
      const vis = box && box.x + box.width <= VIEW.width;
      check(vis, `R2-BUG-5: admin employees: "Edit" for the long-named row is on screen (right edge ${box && Math.round(box.x + box.width)}px)`, vis ? undefined : 'R2-BUG-5');
    }
  }

  // Focus visible: Tab through the first 15 stops and check each shows an outline or shadow.
  await a.goto(`${base}/admin/#/employees`);
  await a.waitForTimeout(500);
  await a.evaluate(() => document.activeElement?.blur());
  const noRing = [];
  for (let i = 0; i < 15; i++) {
    await a.keyboard.press('Tab');
    const info = await a.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none');
      return { ring, label: `${el.tagName.toLowerCase()} "${(el.textContent || el.name || '').trim().slice(0, 20)}"` };
    });
    if (!info.ring) noRing.push(info.label);
  }
  check(!noRing.length, `focus ring visible on every Tab stop ${JSON.stringify(noRing)}`);

  // Modal: open "Add employee" with the keyboard, Tab/Shift+Tab must stay inside, Esc closes, focus returns.
  const addBtn = a.locator('button', { hasText: 'Add employee' });
  await addBtn.focus();
  await a.keyboard.press('Enter');
  await a.waitForSelector('.modal[role=dialog]');
  check(await a.evaluate(() => !!document.activeElement.closest('.modal')), 'modal: focus moves into the dialog on open');
  const escaped = [];
  const outside = () => a.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el.closest('.modal')) return null; // body = focus left to browser chrome
    return `${el.tagName.toLowerCase()} "${(el.textContent || el.name || '').trim().slice(0, 20)}"`;
  });
  for (let i = 0; i < 40; i++) {
    await a.keyboard.press('Tab');
    const where = await outside();
    if (where) { escaped.push(where); break; }
  }
  for (let i = 0; i < 40 && !escaped.length; i++) {
    await a.keyboard.press('Shift+Tab');
    const where = await outside();
    if (where) { escaped.push(where); break; }
  }
  check(!escaped.length, `R2-BUG-2: modal traps focus (Tab left the dialog to ${escaped[0] || '-'})`, escaped.length ? 'R2-BUG-2' : undefined);
  await a.screenshot({ path: path.join(SHOTS, 'admin-modal-focus.png') });
  // Enter on a background control while the modal is open would act behind it:
  if (escaped.length) {
    const behind = await a.evaluate(() => document.activeElement.closest('#sidebar, #view') !== null);
    console.log(`info focus behind the modal is on ${behind ? 'a live page control (Enter would activate it)' : 'something else'}`);
  }
  await a.keyboard.press('Escape');
  await a.waitForTimeout(200);
  check(await a.evaluate(() => !document.querySelector('.modal')), 'modal: Esc closes it');
  check(await a.evaluate(() => document.activeElement?.textContent?.trim() === 'Add employee'), 'modal: focus returns to "Add employee"');

  // Edit the long-named employee via keyboard: open, Esc, page still sane.
  const editLong = a.locator('tr', { hasText: LONGWORD.slice(0, 30) }).first().locator('button', { hasText: 'Edit' });
  await editLong.focus();
  await a.keyboard.press('Enter');
  await a.waitForSelector('.modal[role=dialog]');
  probe = await a.evaluate(layoutProbe, ['.modal', '.modal-head h2', '.modal-actions']);
  await a.screenshot({ path: path.join(SHOTS, 'admin-edit-long.png') });
  await a.locator('.modal-actions .btn').last().scrollIntoViewIfNeeded();
  const actions = await a.locator('.modal-actions').boundingBox();
  check(actions && actions.y + actions.height <= VIEW.height + 1, 'admin edit modal: Save/Cancel reachable by scrolling on 1366×768');
  const xBox = await a.locator('.modal-x').boundingBox();
  const headOk = !probe.issues.some((x) => x.startsWith('.modal')) && xBox && xBox.x + xBox.width <= VIEW.width;
  check(headOk, `R2-BUG-5: edit modal title wraps and the × close button stays visible ${JSON.stringify({ issues: probe.issues.slice(0, 2), closeRight: xBox && Math.round(xBox.x + xBox.width) })}`, headOk ? undefined : 'R2-BUG-5');
  await a.keyboard.press('Escape');
} catch (err) {
  console.error(err);
  failures++;
} finally {
  if (browser) await browser.close();
  child.kill('SIGINT');
  await new Promise((r) => child.once('exit', r));
  rmSync(DATA, { recursive: true, force: true });
  console.log(`screenshots: ${SHOTS}`);
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed (KNOWN = open bugs)');
  process.exit(failures ? 1 : 0);
}
