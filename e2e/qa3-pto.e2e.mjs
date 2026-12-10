// QA round 3 (P3.7 PTO bank) e2e: Playwright, real server, temp data dir, 1366×768.
// Employee editor PTO section (add/use, warnings + Save anyway, field errors, edit, delete, nested-modal Esc),
// Employees "PTO left" column (refresh, negative in red, inactive), note XSS, timesheet PTO row/column + print.
// Run: TZ=America/Chicago node e2e/qa3-pto.e2e.mjs [screenshotDir]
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
const DATA = mkdtempSync(path.join(tmpdir(), 'punchclock-qa3-e2e-'));
const SHOTS = process.argv[2] || path.join(tmpdir(), 'punchclock-qa3-shots');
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
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);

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

  // Dates relative to the real "today": a worked day 2 days ago, a holiday 3 days ahead (Ana created today → eligible).
  const today = new Date();
  const worked = addDays(today, -2);
  const HOL = ymd(addDays(today, 3));
  const WORKED = ymd(worked);
  const mk = async (body) => (await api('POST', '/api/admin/employees', body)).data.employee;
  const ana = await mk({ first_name: 'Ana', last_name: 'Aaron', employee_code: 'A1' });
  const ina = await mk({ first_name: 'Ina', last_name: 'Idle', employee_code: 'I1' });
  await api('POST', '/api/admin/holidays', { date: HOL, name: 'QA Day' });
  const ent = await api('POST', '/api/admin/entries', {
    employee_id: ana.id, reason: 'qa',
    clock_in: new Date(worked.getFullYear(), worked.getMonth(), worked.getDate(), 8).toISOString(),
    clock_out: new Date(worked.getFullYear(), worked.getMonth(), worked.getDate(), 12).toISOString(),
  });
  check(ent.status === 201, `seed worked entry on ${WORKED}`);
  await api('PATCH', `/api/admin/employees/${ina.id}`, { active: false });
  const inaUse = await api('POST', `/api/admin/employees/${ina.id}/pto`, { kind: 'use', date: WORKED, hours: 2.5, confirm: true });
  check(inaUse.status === 201 && inaUse.data.balance === -2.5, 'seed: inactive Ina used 2.5 h → −2.5');

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await ctx.newPage();
  const pageErrors = [];
  p.on('pageerror', (e) => pageErrors.push(String(e)));
  await p.goto(`${base}/admin/#/login`);
  await p.fill('input[name=username]', 'qa');
  await p.fill('input[name=password]', 'password123');
  await p.press('input[name=password]', 'Enter');
  await p.waitForFunction(() => !location.hash.startsWith('#/login'));
  await p.goto(`${base}/admin/#/employees`);
  const row = (name) => p.locator('table tbody tr', { hasText: name });
  await row('Aaron').waitFor();

  // ---------- Employees list: PTO left column
  const hdr = await p.locator('table thead').innerText();
  check(/PTO left/i.test(hdr), 'Employees list has a "PTO left" column');
  check(/\b0 h\b/.test(await row('Aaron').innerText()), 'Ana shows 0 h PTO left');

  // ---------- Employee editor PTO section
  await row('Aaron').getByRole('button', { name: 'Edit' }).click();
  const sec = p.locator('section.pto-section');
  await sec.waitFor();
  await sec.locator('.pto-list table, .pto-list p').first().waitFor();
  check(/0 h/.test(await sec.locator('.pto-balance').innerText()), 'PTO section balance 0 h');
  const top = () => p.locator('.modal-backdrop').last();
  const bal = async () => (await sec.locator('.pto-balance').innerText()).trim();
  const waitBal = async (re) => { try { await p.waitForFunction((src) => new RegExp(src).test(document.querySelector('section.pto-section .pto-balance')?.textContent || ''), re.source, { timeout: 4000 }); return true; } catch { return false; } };
  const modalCount = () => p.locator('.modal-backdrop').count();

  // Add +40 with a hostile note
  await sec.locator('button.pto-add').click();
  await top().locator('#pto-hours').fill('+40');
  await top().locator('#pto-note').fill('grant <img src=x onerror="window.__xss=1">');
  await top().locator('#pto-note').press('Enter');
  check(await waitBal(/^40 h/), `add +40 → balance 40 h (got "${await bal()}")`);
  await sec.locator('tr.pto-row').first().waitFor();
  check(/\+40/.test(await sec.locator('tr.pto-row').first().innerText()), 'entry row shows +40');
  check(await p.evaluate(() => window.__xss === undefined), 'note with HTML is shown as text (no XSS)');

  // Record use on the holiday → HOLIDAY warning → Save anyway
  await sec.locator('button.pto-use').click();
  await top().locator('#pto-date').fill(HOL);
  await top().locator('#pto-hours').fill('8');
  await top().getByRole('button', { name: 'Record PTO used' }).click();
  const warns = top().locator('.pto-warnings li');
  await warns.first().waitFor();
  check((await warns.evaluateAll((l) => l.map((x) => x.dataset.code))).join() === 'HOLIDAY', 'use on holiday → HOLIDAY warning listed');
  check(await top().locator('.pto-save-anyway').evaluate((b) => b === document.activeElement), '"Save anyway" gets focus');
  await top().locator('.pto-save-anyway').click();
  check(await waitBal(/^32 h/), `Save anyway → saved, balance 32 h (got "${await bal()}")`);

  // Same day again: HOLIDAY + SAME_DAY in order; Esc closes only the PTO modal
  await sec.locator('button.pto-use').click();
  await top().locator('#pto-date').fill(HOL);
  await top().locator('#pto-hours').fill('4');
  await top().getByRole('button', { name: 'Record PTO used' }).click();
  await warns.first().waitFor();
  check((await warns.evaluateAll((l) => l.map((x) => x.dataset.code))).join() === 'HOLIDAY,SAME_DAY', 'second use same day → HOLIDAY, SAME_DAY');
  // editing a field hides the warnings (they must be re-checked)
  await top().locator('#pto-hours').fill('4.5');
  check(await top().locator('.pto-warnings').isHidden(), 'changing a field hides stale warnings');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(200);
  check(await modalCount() === 1 && await sec.isVisible(), 'Esc closes the PTO modal only; employee editor stays open');
  check(/^32 h/.test(await bal()), 'cancelled entry not saved');

  // Server-side field error for > 24 h
  await sec.locator('button.pto-use').click();
  await top().locator('#pto-date').fill(WORKED);
  await top().locator('#pto-hours').fill('24.25');
  await top().getByRole('button', { name: 'Record PTO used' }).click();
  const herr = top().locator('#pto-err-hours');
  try { await herr.waitFor({ state: 'visible', timeout: 3000 }); } catch { /* checked below */ }
  check(await herr.isVisible(), `24.25 h → hours field error shown ("${(await herr.innerText().catch(() => '')).trim()}")`);
  // Worked day → WORKED warning, then Save anyway
  await top().locator('#pto-hours').fill('4');
  await top().getByRole('button', { name: 'Record PTO used' }).click();
  await warns.first().waitFor();
  check((await warns.evaluateAll((l) => l.map((x) => x.dataset.code))).join() === 'WORKED', 'use on a worked day → WORKED');
  await top().locator('.pto-save-anyway').click();
  check(await waitBal(/^28 h/), `balance 28 h (got "${await bal()}")`);

  // Remove −30 with typographic minus → NEGATIVE_BALANCE → Save anyway → red balance
  await sec.locator('button.pto-add').click();
  await top().locator('#pto-hours').fill('−30');
  await top().getByRole('button', { name: 'Save hours' }).click();
  await warns.first().waitFor();
  check((await warns.evaluateAll((l) => l.map((x) => x.dataset.code))).join() === 'NEGATIVE_BALANCE', '−30 → NEGATIVE_BALANCE');
  await top().locator('.pto-save-anyway').click();
  check(await waitBal(/^−2 h/), `balance −2 h (got "${await bal()}")`);
  check(await sec.locator('.pto-balance .pto-neg').count() === 1, 'negative balance styled .pto-neg');
  const negColor = await sec.locator('.pto-balance .pto-bal').evaluate((e) => getComputedStyle(e).color);
  const posColor = await p.locator('body').evaluate((e) => getComputedStyle(e).color);
  check(negColor !== posColor, `negative balance has its own color (${negColor})`);
  await p.screenshot({ path: path.join(SHOTS, 'pto-editor.png') });

  // Edit the +40 row → +50 ; edit with no changes closes without saving
  const addRow = sec.locator('tr.pto-row.pto-add', { hasText: '+40' });
  await addRow.getByRole('button', { name: 'Edit' }).click();
  check((await top().locator('#pto-hours').inputValue()) === '+40', 'edit form prefilled +40');
  await top().locator('#pto-hours').fill('+50');
  await top().getByRole('button', { name: 'Save', exact: true }).click();
  check(await waitBal(/^8 h/), `edit +40→+50 → balance 8 h (got "${await bal()}")`);
  const negRow = sec.locator('tr.pto-row.pto-add', { hasText: '−30' });
  await negRow.getByRole('button', { name: 'Edit' }).click();
  check((await top().locator('#pto-hours').inputValue()) === '−30', 'edit form prefilled −30');
  await top().getByRole('button', { name: 'Save', exact: true }).click();
  await p.waitForTimeout(300);
  check(await modalCount() === 1, 'unchanged edit closes the PTO modal');
  const auditN = (await api('GET', '/api/admin/audit?entity=pto&limit=1')).data.total;

  // Delete the −30 row
  await negRow.getByRole('button', { name: 'Delete' }).click();
  await top().getByRole('button', { name: 'Delete entry' }).click();
  check(await waitBal(/^38 h/), `delete −30 → balance 38 h (got "${await bal()}")`);
  const auditN2 = (await api('GET', '/api/admin/audit?entity=pto&limit=1')).data;
  check(auditN2.total === auditN + 1 && auditN2.items[0].action === 'pto.delete', 'delete audited once; unchanged edit not audited');

  // Close editor → list column refreshed
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  check(await modalCount() === 0, 'Esc closes employee editor');
  try { await p.waitForFunction(() => /38 h/.test([...document.querySelectorAll('table tbody tr')].find((r) => r.textContent.includes('Aaron'))?.textContent || ''), null, { timeout: 4000 }); } catch { /* checked */ }
  check(/38 h/.test(await row('Aaron').innerText()), 'Employees list PTO left refreshed to 38 h after closing the editor');

  // Inactive filter: Ina −2.5 in red
  const sel = p.locator('select').filter({ has: p.locator('option', { hasText: /inactive/i }) }).first();
  if (await sel.count()) {
    const v = await sel.locator('option', { hasText: /inactive|all/i }).last().getAttribute('value');
    await sel.selectOption(v);
    await p.waitForTimeout(500);
  }
  if (await row('Idle').count()) {
    check(/−2\.5 h/.test(await row('Idle').innerText()), 'inactive Ina shows −2.5 h');
    check(await row('Idle').locator('.pto-neg').count() === 1, 'inactive negative balance red in list');
    // Inactive employee: PTO section works (API allows PTO for inactive employees)
    await row('Idle').getByRole('button', { name: 'Edit' }).click();
    await sec.locator('tr.pto-row').first().waitFor();
    // Grant typed with a thousands separator: must not silently save +1 h
    await sec.locator('button.pto-add').click();
    await top().locator('#pto-hours').fill('+1,000');
    await top().getByRole('button', { name: 'Save hours' }).click();
    await p.waitForTimeout(800);
    const inaBal = (await api('GET', `/api/admin/employees/${ina.id}/pto`)).data.balance;
    check(inaBal !== -1.5, `"+1,000" in Add/remove hours is not silently saved as +1 h (balance ${inaBal})`, 'BUG-1');
    if (await modalCount() > 1) await p.keyboard.press('Escape');
    // Edit a use row: move it to a holiday → HOLIDAY warning on PATCH → Save anyway
    const useRow = sec.locator('tr.pto-row.pto-use').first();
    await useRow.getByRole('button', { name: 'Edit' }).click();
    await top().locator('#pto-date').fill(HOL);
    await top().getByRole('button', { name: 'Save', exact: true }).click();
    try { await warns.first().waitFor({ timeout: 3000 }); } catch { /* checked */ }
    const codes = await warns.evaluateAll((l) => l.map((x) => x.dataset.code)).catch(() => []);
    // Ina was deactivated today, before the holiday → not paid it → no HOLIDAY warning expected
    check(!codes.includes('HOLIDAY'), `inactive Ina moved onto a holiday after her deactivation → no HOLIDAY warning (${codes})`);
    if (codes.length) await top().locator('.pto-save-anyway').click();
    await p.waitForTimeout(500);
    const moved = (await api('GET', `/api/admin/employees/${ina.id}/pto`)).data.entries.find((x) => x.kind === 'use');
    check(moved && moved.date === HOL, `edit moved Ina's PTO to ${HOL}`);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
  } else check(false, 'could not find inactive Ina in the list (filter UI?)');
  // New-employee form has no PTO section
  await p.getByRole('button', { name: 'Add employee' }).click();
  await p.waitForTimeout(300);
  check(await p.locator('.modal section.pto-section').count() === 0, 'new-employee form has no PTO section');
  await p.keyboard.press('Escape');
  // Move Ina's PTO back so the timesheet check below sees it in range
  const back = (await api('GET', `/api/admin/employees/${ina.id}/pto`)).data.entries.find((x) => x.kind === 'use');
  if (back) await api('PATCH', `/api/admin/pto/${back.id}`, { date: WORKED, confirm: true });

  // ---------- Timesheet: PTO row + column, inactive with PTO included, print
  const S = ymd(addDays(today, -7)); const E = ymd(addDays(today, 7));
  await p.goto(`${base}/admin/#/timesheets?start=${S}&end=${E}`);
  await p.waitForFunction(() => /Aaron/.test(document.body.textContent) && !/Loading/.test(document.querySelector('main')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(500);
  const body = await p.locator('body').innerText();
  check(/Idle/.test(body), 'timesheet includes inactive Ina (PTO use in range)');
  check(await p.locator('tr.ts-pto-row').count() >= 1, 'timesheet week table has a PTO row');
  check(/12\.00 PTO/.test(await p.locator('.ts-emp-total').first().innerText().catch(() => '')), 'Ana period line says 12.00 PTO (8 holiday-day + 4 worked-day)');
  await p.screenshot({ path: path.join(SHOTS, 'pto-timesheet.png'), fullPage: true });
  await p.emulateMedia({ media: 'print' });
  const printPto = await p.locator('tr.ts-pto-row').first().isVisible().catch(() => false);
  check(printPto, 'PTO row visible in print media');
  await p.screenshot({ path: path.join(SHOTS, 'pto-timesheet-print.png'), fullPage: true });
  await p.emulateMedia({ media: 'screen' });
  check(!pageErrors.length, `no page errors ${JSON.stringify(pageErrors)}`);
} catch (ex) {
  console.log('FAIL exception', ex);
  failures++;
} finally {
  if (browser) await browser.close();
  child.kill('SIGINT');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(DATA, { recursive: true, force: true });
  console.log(failures ? `${failures} failure(s)` : 'all checks passed');
  process.exit(failures ? 1 : 0);
}
