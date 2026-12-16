'use strict';
// Pure helpers for the manager print preview (no Electron): PDF options, page count, file names.

/**
 * webContents.printToPDF options. The admin print CSS decides the paper (`@page { size: letter portrait;
 * margin: 12mm }` in admin/admin.css), so preferCSSPageSize is on; pageSize/margins only apply to pages
 * without an @page rule (Letter, 12 mm like the CSS). Backgrounds on: the print CSS already turns every
 * background white/transparent except what it wants on paper (grey table headers).
 */
const PDF_OPTIONS = Object.freeze({
  preferCSSPageSize: true,
  printBackground: true,
  pageSize: 'Letter',
  landscape: false,
  margins: { top: 12 / 25.4, bottom: 12 / 25.4, left: 12 / 25.4, right: 12 / 25.4 },
  displayHeaderFooter: false,
  generateTaggedPDF: false,
  generateDocumentOutline: false,
});

/** Number of pages in a PDF buffer (Chromium/Skia PDFs: one uncompressed `/Type /Page` per page). */
function pdfPageCount(buf) {
  if (!buf || buf.length < 8 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') return 0;
  const text = buf.toString('latin1');
  const pages = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return pages ? pages.length : 0;
}

const ISO_DATE = /^\d{4}-\d\d-\d\d$/;
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Default "Save as PDF" name from the manager page URL (admin hash routes, e.g.
 * `#/timesheets?start=2026-12-01&end=2026-12-15`): timesheets-2026-12-01-to-2026-12-15.pdf,
 * else <view>-<today>.pdf (punchclock-<today>.pdf when the view is unknown).
 */
function previewFileName(pageUrl, now = new Date()) {
  let view = '';
  let params = new URLSearchParams();
  try {
    const hash = new URL(pageUrl).hash.replace(/^#\/?/, '');
    const [route, query] = hash.split('?');
    view = (route || '').split('/')[0].toLowerCase().replace(/[^a-z0-9-]/g, '');
    params = new URLSearchParams(query || '');
  } catch { /* not a URL: defaults below */ }
  const base = view || 'punchclock';
  const start = params.get('start');
  const end = params.get('end');
  if (ISO_DATE.test(start || '') && ISO_DATE.test(end || '')) {
    return start === end ? `${base}-${start}.pdf` : `${base}-${start}-to-${end}.pdf`;
  }
  return `${base}-${localDate(now)}.pdf`;
}

/** "1 page" / "3 pages". */
const pagesLabel = (n) => `${n} ${n === 1 ? 'page' : 'pages'}`;

module.exports = { PDF_OPTIONS, pdfPageCount, previewFileName, pagesLabel };
