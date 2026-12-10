// Step 7b of e2e-real.mjs: PTO bank on one employee through the real UI + API (docs/API.md "PTO bank").
// Add +40, record use (today → HOLIDAY/WORKED warnings; then ptoDay), −50 → NEGATIVE_BALANCE → Save anyway, edit, delete, audit.
export async function ptoSteps({ page, check, go, api, settle, shot, C, ptoDay, todayStr }) {
  const ptoForm = '.modal:has(#pto-date)';
  const ptoBal = () => page.textContent('.modal .pto-balance .pto-bal');
  const ptoSave = async () => { await page.click(`${ptoForm} .modal-actions .btn-primary`); await settle(); };
  const chenRow = () => page.locator('#view tbody tr', { hasText: 'Chen' });
  await go('employees');
  check((await page.locator('#view thead th').allTextContents()).includes('PTO left') && (await chenRow().locator('td.pto-col').textContent()) === '0 h', 'Employees: PTO left column (0 h for a new employee)');
  await chenRow().locator('text=Edit').click(); await settle();
  check(await page.isVisible('.modal .pto-section') && (await ptoBal()) === '0 h' && await page.isVisible('.modal .pto-list tr.empty'), 'employee modal: PTO section, 0 h, no entries');
  await page.click('.modal .pto-add');
  await page.fill('#pto-hours', '+40'); await page.fill('#pto-note', 'e2e annual grant');
  await ptoSave();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '40 h' && await page.isVisible('.modal .pto-list tr:has-text("Added")'), 'add +40 hours → 40 h, listed as Added');
  await page.click('.modal .pto-use');
  check(await page.inputValue('#pto-date') === todayStr && await page.inputValue('#pto-hours') === '8', 'record PTO used defaults: today, 8 h');
  await ptoSave(); // today: holiday + worked (auto-closed entry) → warnings, nothing saved
  const codes = await page.locator('.pto-warnings li').evaluateAll((l) => l.map((x) => x.dataset.code));
  check(codes.includes('HOLIDAY') && codes.includes('WORKED') && (await api('GET', `/admin/employees/${C}/pto`)).body.entries.length === 1, `real 409 PTO_WARNINGS shown, nothing saved (${codes})`);
  await page.fill('#pto-date', ptoDay); await page.fill('#pto-note', 'e2e vacation');
  check(!(await page.isVisible('.pto-warnings')), 'warnings hide when the entry is changed');
  await ptoSave();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '32 h' && await page.isVisible('.modal .pto-list tr:has-text("e2e vacation")'), `record PTO used on ${ptoDay} → 32 h`);
  await page.click('.modal .pto-add');
  await page.fill('#pto-hours', '−50'); await page.fill('#pto-note', 'e2e expired');
  await ptoSave();
  check(await page.isVisible('.pto-warnings li[data-code=NEGATIVE_BALANCE]'), 'removing 50 h warns NEGATIVE_BALANCE');
  await page.click('.pto-save-anyway'); await settle();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '−18 h' && await page.isVisible('.modal .pto-balance .pto-neg')
    && await page.isVisible('.modal .pto-list tr:has-text("Removed")'), 'Save anyway saves −50 → −18 h in the danger color, listed as Removed');
  await shot('e2e-08-pto');
  await page.locator('.modal .pto-list tr', { hasText: 'e2e expired' }).locator('text=Edit').click();
  check(await page.inputValue('#pto-hours') === '−50', 'edit form shows signed hours');
  await page.fill('#pto-hours', '-20'); await ptoSave();
  check(!(await page.isVisible(ptoForm)) && (await ptoBal()) === '12 h', 'edit −50 → −20 → 12 h');
  await page.locator('.modal .pto-list tr', { hasText: 'e2e expired' }).locator('text=Delete').click();
  await page.click('.modal:has-text("Delete PTO entry") .modal-actions .btn-danger'); await settle();
  const chenPto = (await api('GET', `/admin/employees/${C}/pto`)).body;
  check((await ptoBal()) === '32 h' && chenPto.balance === 32 && chenPto.entries.length === 2, 'delete after confirm → 32 h');
  await page.keyboard.press('Escape'); await settle();
  check((await chenRow().locator('td.pto-col').textContent()) === '32 h', 'closing the modal refreshes PTO left (32 h)');
  const ptoAudit = (await api('GET', '/admin/audit?entity=pto&limit=50')).body.items.map((a) => a.action);
  check(['pto.create', 'pto.update', 'pto.delete'].every((a) => ptoAudit.includes(a)), `PTO changes are audited (${[...new Set(ptoAudit)]})`);
}
