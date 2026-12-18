'use strict';
// Manager print preview e2e (called from desktop.e2e.cjs Run B with a logged-in manager window).
// Real admin Timesheets page -> "Print timesheets" -> PunchClock print preview window (PDF of the page).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { sleep, waitFor } = require('./helpers.cjs');
const { pdfPageCount } = require('../app/print-helpers.cjs');

const TITLE = 'PunchClock — Print preview';
const SHOTS = process.env.PUNCHCLOCK_SHOTS || path.join(require('node:os').tmpdir(), 'punchclock-desktop-shots');

const previewInfo = (app) => app.evaluate(({ BrowserWindow }, title) => {
  const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === title);
  if (!w) return null;
  const p = w.webContents.getLastWebPreferences();
  return {
    id: w.id, url: w.webContents.getURL(), visible: w.isVisible(), modal: w.isModal(),
    parentTitle: w.getParentWindow() && w.getParentWindow().getTitle(),
    prefs: { sandbox: p.sandbox, contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration, preload: p.preload || null },
  };
}, TITLE);
const managerCall = (app, fn, arg) => app.evaluate(({ BrowserWindow }, [src, a]) => {
  const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'PunchClock Manager');
  return (0, eval)(src)(w, a); // eslint-disable-line no-eval
}, [fn.toString(), arg]);
const stateOf = (url) => JSON.parse(new URL(url).searchParams.get('state'));

async function run({ check, app, mgr, kiosk, log, tmp }) {
  let period;
  await check('print preview: Timesheets "Print timesheets" opens PunchClock print preview (PDF, pages, toolbar)', async () => {
    // A few closed entries for Maria in a finished part of a pay period, so the timesheet has rows.
    period = await mgr.evaluate(async () => {
      const j = (u, o) => fetch(u, o).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
      const { body: { employees } } = await j('/api/admin/employees');
      const { body: { periods } } = await j('/api/admin/periods?count=3');
      const today = new Date().toISOString().slice(0, 10);
      const p = periods.find((x) => x.start < today) || periods[0];
      const day = new Date(`${p.start}T00:00:00`);
      for (let i = 0; i < 3; i++, day.setDate(day.getDate() + 1)) {
        const at = (h, m) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString(); };
        if (new Date(at(17, 0)) > new Date()) break;
        for (const [a, b] of [[[8, 2], [12, 0]], [[12, 31], [17, 4]]]) {
          await j('/api/admin/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ employee_id: employees[0].id, clock_in: at(...a), clock_out: at(...b), reason: 'desktop print test' }) });
        }
      }
      return p;
    });
    await mgr.evaluate((p) => { location.hash = `#/timesheets?start=${p.start}&end=${p.end}`; }, period);
    await mgr.waitForFunction((p) => location.hash.includes(p.start) && document.querySelector('.ts-title') && !document.querySelector('.loading')
      && [...document.querySelectorAll('.ts-emp')].some((e) => e.textContent.includes('Maria')), period, { timeout: 15000 });
    await managerCall(app, (w) => {
      // System print stub: records the options and the manager page's body class at the moment it is called.
      globalThis.__prints = [];
      w.webContents.print = (opts, cb) => {
        const entry = { opts, bodyClass: undefined };
        globalThis.__prints.push(entry);
        w.webContents.executeJavaScript('document.body.className', false)
          .then((c) => { entry.bodyClass = c; }, () => { entry.bodyClass = null; })
          .then(() => { if (cb) cb(false, 'cancelled'); });
      };
    });
    assert.doesNotMatch(await mgr.evaluate(() => String(window.print)), /\[native code\]/, 'manager window.print is the preview bridge');
    // "Print timesheets" (0.1.4) or "Print detail" (admin with the separate summary print).
    await mgr.locator('button:text-is("Print timesheets"), button:text-is("Print detail")').click({ timeout: 10000 });
    const info = await waitFor(async () => { const i = await previewInfo(app); return i && i.visible && i.url.includes('preview.html') && i; },
      { timeout: 20000, what: 'print preview window' });
    assert.equal(info.modal, true);
    assert.equal(info.parentTitle, 'PunchClock Manager');
    assert.deepEqual(info.prefs, { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: null },
      `preview webPreferences ${JSON.stringify(info.prefs)}`);
    const st = stateOf(info.url);
    const pdfFile = new URL(st.pdf).pathname;
    assert.equal(path.basename(pdfFile), `timesheets-${period.start}-to-${period.end}.pdf`);
    const pdf = fs.readFileSync(pdfFile);
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    const pages = pdfPageCount(pdf);
    assert.ok(pages > 0, 'PDF has pages');
    assert.equal(st.pages, pages);
    const pinfo = spawnSync('pdfinfo', [pdfFile], { encoding: 'utf8' });
    if (pinfo.status === 0) {
      assert.match(pinfo.stdout, new RegExp(`Pages:\\s+${pages}\\n`));
      assert.match(pinfo.stdout, /Page size:\s+612 x 792 pts \(letter\)/, 'admin @page letter portrait honoured');
    }
    const text = spawnSync('pdftotext', ['-bbox', '-f', '1', '-l', '1', pdfFile, '-'], { encoding: 'utf8' });
    if (text.status === 0) {
      assert.match(text.stdout, />Timesheet</, 'print-only timesheet title in the PDF');
      assert.match(text.stdout, />Maria</);
      const xs = [...text.stdout.matchAll(/xMin="([\d.]+)"/g)].map((m) => Number(m[1]));
      assert.ok(Math.min(...xs) >= 33, `left margin ≈ 12 mm (34 pt), got ${Math.min(...xs)}`);
    }
    const pv = await waitFor(() => app.windows().find((p) => p.url().includes('preview.html')), { what: 'preview page' });
    assert.equal(await pv.locator('#pages').textContent(), `${pages} ${pages === 1 ? 'page' : 'pages'}`);
    assert.match(await pv.locator('.info p').textContent(), /Pages will print exactly as shown here/);
    for (const [id, label] of [['fit', 'Fit to width'], ['print', 'Print…'], ['save', 'Save as PDF…'], ['close', 'Close']]) {
      assert.equal(await pv.locator(`#${id}`).textContent(), label);
    }
    const embedSrc = () => pv.evaluate(() => document.querySelector('embed[type="application/pdf"]').src);
    assert.match(await embedSrc(), /^file:.*\.pdf#toolbar=0&navpanes=0&view=Fit$/, 'whole pages, built-in viewer toolbar hidden');
    await pv.locator('#fit').click();
    assert.match(await embedSrc(), /view=FitH$/);
    assert.equal(await pv.locator('#fit').textContent(), 'Whole pages');
    await pv.locator('#fit').click();
    assert.match(await embedSrc(), /view=Fit$/);
    assert.equal(await pv.evaluate(() => fetch('http://127.0.0.1:1/').then(() => 'loaded', () => 'blocked')), 'blocked');
    assert.equal(await pv.evaluate(() => String(window.open('https://example.com/'))), 'null');
    // Screenshot for review (deviceScaleFactor 1): 1920x1080 window, PDF viewer rendered.
    await app.evaluate(({ BrowserWindow }, id) => { const w = BrowserWindow.fromId(id); w.setBounds({ x: 0, y: 0, width: 1920, height: 1080 }); }, info.id);
    await sleep(2500);
    const shot = await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).webContents.capturePage()
      .then((img) => {
        // Share of white pixels below the toolbar: the PDF viewer drew paper (plugins on), not just the grey area.
        const { width, height } = img.getSize();
        const bmp = img.toBitmap();
        let white = 0; let total = 0;
        for (let y = 120; y < height; y += 4) for (let x = 0; x < width; x += 4) {
          const i = (y * width + x) * 4;
          total++; if (bmp[i] > 245 && bmp[i + 1] > 245 && bmp[i + 2] > 245) white++;
        }
        return { png: img.toPNG().toString('base64'), size: { width, height }, white: white / total };
      }), info.id);
    fs.mkdirSync(SHOTS, { recursive: true });
    const shotFile = path.join(SHOTS, 'print-preview.png');
    fs.writeFileSync(shotFile, Buffer.from(shot.png, 'base64'));
    assert.ok(Math.abs(shot.size.width - 1920) <= 2, `screenshot at deviceScaleFactor 1 (${JSON.stringify(shot.size)})`);
    console.log(`      screenshot: ${shotFile} (${Math.round(shot.white * 100)}% paper)`);
    assert.ok(shot.white > 0.2, `PDF pages visible in the preview (white share ${shot.white.toFixed(2)})`);
    globalThis.__pdfFile = pdfFile;
  });

  await check('print preview: Save as PDF… writes the PDF (stubbed Save dialog); Close closes it and deletes the temp file', async () => {
    const pv = await waitFor(() => app.windows().find((p) => p.url().includes('preview.html')), { what: 'preview page' });
    const target = path.join(tmp, 'saved-print', 'my-timesheets'); // no extension: .pdf is added
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await app.evaluate(({ dialog }, file) => {
      globalThis.__saveOpts = null;
      dialog.showSaveDialog = async (_w, opts) => { globalThis.__saveOpts = opts; return { canceled: false, filePath: file }; };
    }, target);
    await pv.locator('#save').click();
    await waitFor(() => fs.existsSync(`${target}.pdf`), { what: 'saved PDF' });
    const opts = await app.evaluate(() => globalThis.__saveOpts);
    assert.equal(path.basename(opts.defaultPath), `timesheets-${period.start}-to-${period.end}.pdf`);
    assert.deepEqual(opts.filters[0], { name: 'PDF document', extensions: ['pdf'] });
    await waitFor(async () => /Saved to .*my-timesheets\.pdf/.test(await pv.locator('#status').textContent()), { what: 'saved status' });
    const saved = fs.readFileSync(`${target}.pdf`);
    assert.equal(saved.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(pdfPageCount(saved) > 0);
    assert.ok(saved.equals(fs.readFileSync(globalThis.__pdfFile)));
    await pv.evaluate(() => document.getElementById('close').click());
    await waitFor(async () => !(await previewInfo(app)), { what: 'preview closed' });
    await waitFor(() => !fs.existsSync(path.dirname(globalThis.__pdfFile)), { what: 'temp PDF folder deleted' });
    assert.ok(mgr.url().includes('#/timesheets'), 'manager still on Timesheets');
  });

  await check('print preview: Ctrl+P opens it, Print… closes it and opens the system print dialog; Esc closes', async () => {
    const ctrlP = () => managerCall(app, (w) => {
      w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers: ['control'] });
      w.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers: ['control'] });
    });
    await ctrlP();
    await waitFor(async () => { const i = await previewInfo(app); return i && i.visible && i.url.includes('preview.html'); }, { timeout: 20000, what: 'preview via Ctrl+P' });
    const pv = await waitFor(() => app.windows().find((p) => p.url().includes('preview.html')), { what: 'preview page' });
    assert.equal(await app.evaluate(() => globalThis.__prints.length), 0);
    await pv.evaluate(() => document.getElementById('print').click());
    await waitFor(async () => !(await previewInfo(app)) && (await app.evaluate(() => globalThis.__prints.length)) === 1, { what: 'system print after Print…' });
    assert.deepEqual(await app.evaluate(() => globalThis.__prints[0].opts), { silent: false, printBackground: true });
    await ctrlP();
    const info = await waitFor(async () => { const i = await previewInfo(app); return i && i.visible && i; }, { timeout: 20000, what: 'preview again' });
    await app.evaluate(({ BrowserWindow }, id) => {
      const wc = BrowserWindow.fromId(id).webContents;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    }, info.id);
    await waitFor(async () => !(await previewInfo(app)), { what: 'preview closed by Esc' });
  });

  await check('print preview: landscape @page (admin "Print summary", if present) gives landscape pages', async () => {
    const btn = mgr.locator('button:text-is("Print summary")');
    if (!(await btn.count())) { console.log('      (no "Print summary" button in this admin build: skipped)'); return; }
    await btn.click({ timeout: 10000 });
    const info = await waitFor(async () => { const i = await previewInfo(app); return i && i.visible && i.url.includes('preview.html') && i; },
      { timeout: 20000, what: 'summary preview' });
    const pdfFile = new URL(stateOf(info.url).pdf).pathname;
    const pinfo = spawnSync('pdfinfo', [pdfFile], { encoding: 'utf8' });
    if (pinfo.status === 0) assert.match(pinfo.stdout, /Page size:\s+792 x 612 pts/, `landscape letter\n${pinfo.stdout}`);
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).close(), info.id);
    await waitFor(async () => !(await previewInfo(app)), { what: 'summary preview closed' });
  });

  // User bug (0.1.7): "Print summary" and "Print detail" previews differed but Print… printed the same thing, because
  // the page clears its print-summary/print-detail body class on afterprint, which printToPDF fires too.
  const printCount = () => app.evaluate(() => globalThis.__prints.length);
  const lastPrint = () => app.evaluate(() => globalThis.__prints[globalThis.__prints.length - 1]);
  const bodyClass = () => mgr.evaluate(() => document.body.className);
  await check('print preview: Print… prints the previewed layout (Print summary / Print detail), body class restored after', async () => {
    if (!(await mgr.locator('button:text-is("Print summary")').count())) { console.log('      (no "Print summary" button in this admin build: skipped)'); return; }
    for (const [label, mode, other] of [['Print summary', 'print-summary', 'print-detail'], ['Print detail', 'print-detail', 'print-summary']]) {
      await mgr.locator(`button:text-is("${label}")`).click({ timeout: 10000 });
      await waitFor(async () => { const i = await previewInfo(app); return i && i.visible && i.url.includes('preview.html'); }, { timeout: 20000, what: `${label} preview` });
      const pv = await waitFor(() => app.windows().find((p) => p.url().includes('preview.html')), { what: 'preview page' });
      const before = await bodyClass();
      console.log(`      ${label}: body class while the preview is open = "${before}"`);
      const n = await printCount();
      await pv.evaluate(() => document.getElementById('print').click());
      await waitFor(async () => !(await previewInfo(app)) && (await printCount()) === n + 1 && (await lastPrint()).bodyClass !== undefined, { what: `system print after ${label} Print…` });
      const p = await lastPrint();
      assert.deepEqual(p.opts, { silent: false, printBackground: true });
      assert.ok(p.bodyClass.split(/\s+/).includes(mode), `${label}: system print sees body.${mode} (got "${p.bodyClass}")`);
      assert.ok(!p.bodyClass.split(/\s+/).includes(other), `${label}: not ${other} (got "${p.bodyClass}")`);
      await waitFor(async () => (await bodyClass()) === before, { what: `body class restored to "${before}" after ${label}` });
    }
    assert.match(log(), /print: page set to the previewed layout \(body class "print-detail", was ""\)/);
    // Manager page changed while the preview was open: its class is left alone, the page prints as it is now.
    const hash = await mgr.evaluate(() => location.hash);
    await mgr.locator('button:text-is("Print summary")').click({ timeout: 10000 });
    await waitFor(async () => { const i = await previewInfo(app); return i && i.visible && i.url.includes('preview.html'); }, { timeout: 20000, what: 'summary preview' });
    const pv = await waitFor(() => app.windows().find((p) => p.url().includes('preview.html')), { what: 'preview page' });
    await mgr.evaluate(() => { location.hash = `${location.hash}&moved=1`; });
    const n = await printCount();
    await pv.evaluate(() => document.getElementById('print').click());
    await waitFor(async () => (await printCount()) === n + 1 && (await lastPrint()).bodyClass !== undefined, { what: 'print after page change' });
    assert.ok(!/print-summary/.test((await lastPrint()).bodyClass), 'class not forced onto a changed page');
    assert.match(log(), /print: the manager page changed since the preview was made; printing the page as it is now/);
    await mgr.evaluate((h) => { location.hash = h; }, hash);
    await mgr.waitForFunction(() => document.querySelector('.ts-title') && !document.querySelector('.loading'), null, { timeout: 15000 });
  });

  await check('print preview: PDF failure falls back to the system print dialog with the chosen layout (logged)', async () => {
    await managerCall(app, (w) => { w.webContents.printToPDF = () => Promise.reject(new Error('test: no PDF')); });
    const n = await printCount();
    const btn = mgr.locator('button:text-is("Print summary")');
    const hasSummary = (await btn.count()) > 0;
    if (hasSummary) await btn.click({ timeout: 10000 }); else await mgr.evaluate(() => window.print());
    await waitFor(async () => (await printCount()) === n + 1 && (await lastPrint()).bodyClass !== undefined, { what: 'fallback print' });
    if (hasSummary) assert.ok((await lastPrint()).bodyClass.split(/\s+/).includes('print-summary'), `fallback prints the summary layout (got "${(await lastPrint()).bodyClass}")`);
    assert.equal(await previewInfo(app), null);
    await managerCall(app, (w) => { delete w.webContents.printToPDF; });
    await waitFor(() => /ERROR print preview failed \(test: no PDF\); using the system print dialog instead/.test(log()), { what: 'fallback logged' });
  });

  await check('kiosk window has no print bridge (native window.print, no preload)', async () => {
    assert.match(await kiosk.evaluate(() => String(window.print)), /\[native code\]/);
    const preload = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.getParentWindow()).webContents.getLastWebPreferences().preload);
    assert.ok(!preload, 'kiosk has no preload');
    assert.equal(await mgr.evaluate(() => typeof window.require + typeof window.process + typeof window.ipcRenderer), 'undefinedundefinedundefined');
  });
}

module.exports = { run };
