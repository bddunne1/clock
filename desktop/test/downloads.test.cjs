'use strict';
// Unit tests for the manager window's Save dialog options (no Electron needed).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { saveDialogOptions } = require('../app/downloads.cjs');

const DL = path.join(path.sep, 'home', 'bob', 'Downloads');

test('Excel timesheet: .xlsx name kept, Excel filter first', () => {
  const o = saveDialogOptions('timesheet-2026-01-01-to-2026-01-14.xlsx', DL);
  assert.equal(o.title, 'Save export');
  assert.equal(o.defaultPath, path.join(DL, 'timesheet-2026-01-01-to-2026-01-14.xlsx'));
  assert.deepEqual(o.filters, [{ name: 'Excel workbook', extensions: ['xlsx'] }, { name: 'All files', extensions: ['*'] }]);
});

test('no name -> timesheet.xlsx; path parts stripped; unknown type -> All files only', () => {
  assert.equal(saveDialogOptions('', DL).defaultPath, path.join(DL, 'timesheet.xlsx'));
  assert.equal(saveDialogOptions(undefined, DL).filters[0].extensions[0], 'xlsx');
  assert.equal(saveDialogOptions('..\\..\\evil.XLSX', DL).defaultPath, path.join(DL, 'evil.XLSX'));
  assert.deepEqual(saveDialogOptions('notes.bin', DL).filters, [{ name: 'All files', extensions: ['*'] }]);
});
