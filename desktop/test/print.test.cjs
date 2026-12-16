'use strict';
// Unit tests for the manager print preview helpers (desktop/app/print-helpers.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PDF_OPTIONS, pdfPageCount, previewFileName, pagesLabel } = require('../app/print-helpers.cjs');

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
