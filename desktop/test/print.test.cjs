'use strict';
// Unit tests for the manager print preview helpers (desktop/app/print-helpers.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {
  PDF_OPTIONS, pdfPageCount, previewFileName, pagesLabel, READ_BODY_CLASS, setBodyClassScript, restoreBodyClassScript,
} = require('../app/print-helpers.cjs');

test('PDF options follow the page print CSS', () => {
  assert.equal(PDF_OPTIONS.preferCSSPageSize, true);
  assert.equal(PDF_OPTIONS.printBackground, true);
  assert.equal(PDF_OPTIONS.displayHeaderFooter, false);
  assert.ok(Math.abs(PDF_OPTIONS.margins.left * 25.4 - 12) < 1e-9, '12 mm like admin @page');
});

test('pdfPageCount counts /Type /Page objects, not /Pages', () => {
  const pdf = (body) => Buffer.from(`%PDF-1.4\n${body}\n%%EOF`, 'latin1');
  assert.equal(pdfPageCount(pdf('1 0 obj <</Type /Pages /Count 2>> 2 0 obj <</Type /Page>> 3 0 obj <</Type/Page /Parent 1 0 R>>')), 2);
  assert.equal(pdfPageCount(pdf('<</Type /Catalog>>')), 0);
  assert.equal(pdfPageCount(Buffer.from('<html>')), 0);
  assert.equal(pdfPageCount(null), 0);
});

test('previewFileName: timesheets range, single day, other views, bad URLs', () => {
  const now = new Date(2026, 11, 16, 9, 30);
  assert.equal(previewFileName('http://127.0.0.1:8080/admin/#/timesheets?start=2026-12-01&end=2026-12-15&days=0', now), 'timesheets-2026-12-01-to-2026-12-15.pdf');
  assert.equal(previewFileName('http://127.0.0.1:8080/admin/#/timesheets?start=2026-12-01&end=2026-12-01', now), 'timesheets-2026-12-01.pdf');
  assert.equal(previewFileName('http://127.0.0.1:8080/admin/#/timesheets', now), 'timesheets-2026-12-16.pdf');
  assert.equal(previewFileName('http://127.0.0.1:8080/admin/#/employees/12', now), 'employees-2026-12-16.pdf');
  assert.equal(previewFileName('http://127.0.0.1:8080/admin/#/timesheets?start=../../x&end=2026-12-15', now), 'timesheets-2026-12-16.pdf');
  assert.equal(previewFileName('http://127.0.0.1:8080/admin/', now), 'punchclock-2026-12-16.pdf');
  assert.equal(previewFileName('not a url', now), 'punchclock-2026-12-16.pdf');
});

test('pagesLabel', () => {
  assert.equal(pagesLabel(1), '1 page');
  assert.equal(pagesLabel(4), '4 pages');
});

// Body class scripts run in the page (webContents.executeJavaScript); here against a fake document.
const page = (cls) => {
  const ctx = { document: { body: cls === null ? null : { className: cls } } };
  return { ctx, run: (src) => vm.runInNewContext(src, ctx), cls: () => ctx.document.body && ctx.document.body.className };
};

test('READ_BODY_CLASS reads the whole className (null without a body)', () => {
  assert.equal(page('ts print-summary').run(READ_BODY_CLASS), 'ts print-summary');
  assert.equal(page('').run(READ_BODY_CLASS), '');
  assert.equal(page(null).run(READ_BODY_CLASS), null);
});

test('setBodyClassScript sets the previewed class and returns the one before', () => {
  const p = page('');
  assert.equal(p.run(setBodyClassScript('print-detail extra')), '');
  assert.equal(p.cls(), 'print-detail extra');
  assert.equal(page(null).run(setBodyClassScript('print-summary')), null);
  // Quotes, backslashes and script-like text stay data.
  const odd = 'a"b\\c\'d </script> ${x}';
  const q = page('x');
  assert.equal(q.run(setBodyClassScript(odd)), 'x');
  assert.equal(q.cls(), odd);
});

test('restoreBodyClassScript restores only while the class is still the one we set', () => {
  const p = page('print-summary');
  assert.equal(p.run(restoreBodyClassScript('print-summary', '')), true);
  assert.equal(p.cls(), '');
  const changed = page('print-detail'); // the page changed it itself meanwhile: leave it
  assert.equal(changed.run(restoreBodyClassScript('print-summary', '')), false);
  assert.equal(changed.cls(), 'print-detail');
  assert.equal(page(null).run(restoreBodyClassScript('a', 'b')), false);
});
