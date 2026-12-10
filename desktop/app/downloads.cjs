'use strict';
// Save dialog options for manager-window downloads (pure; no Electron). The only export today is the
// Excel timesheet (timesheet-<start>-to-<end>.xlsx, saved by admin/js/api.js downloadFile via a blob link).
const path = require('node:path');

const TYPES = {
  xlsx: { name: 'Excel workbook', extensions: ['xlsx'] },
  csv: { name: 'CSV file', extensions: ['csv'] },
  pdf: { name: 'PDF document', extensions: ['pdf'] },
};
const FALLBACK = 'timesheet.xlsx';

/** Build Electron setSaveDialogOptions() for a download named `filename`, defaulting into `downloadsDir`. */
function saveDialogOptions(filename, downloadsDir) {
  const name = path.basename(String(filename || '').replace(/\\/g, '/')) || FALLBACK;
  const ext = path.extname(name).slice(1).toLowerCase();
  const type = TYPES[ext];
  return {
    title: 'Save export',
    defaultPath: path.join(downloadsDir, name),
    filters: [...(type ? [type] : []), { name: 'All files', extensions: ['*'] }],
  };
}

module.exports = { saveDialogOptions };
