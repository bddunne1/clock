'use strict';
// Manager print preview. Electron's window.print() opens the system print dialog straight away, and on
// Windows 11 that dialog says "Preview not available for this app". So in the manager window the page's
// window.print() (print-preload.cjs) and Ctrl+P make a PDF of the page with its print CSS
// (webContents.printToPDF) and show it in a modal "Print preview" window with Print… / Save as PDF… / Close.
// If the PDF can't be made, the old behaviour (system print dialog) is used and the failure is logged.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const electron = require('electron');
const { BrowserWindow, ipcMain, session, app } = electron;
const { sameOrigin } = require('./guards.cjs');
const { PDF_OPTIONS, pdfPageCount, previewFileName, pagesLabel } = require('./print-helpers.cjs');

const PRELOAD = path.join(__dirname, 'print-preload.cjs');
const PREVIEW_HTML = path.join(__dirname, 'preview.html');
const ICON = path.join(__dirname, 'icon.png');
const CHANNEL = 'punchclock:print-preview';
const PARTITION = 'punchclock-preview';
const TMP_PREFIX = 'punchclock-print-';
const TITLE = 'PunchClock — Print preview';
const SHOW_FALLBACK_MS = 5000;

const bridges = new Map(); // webContents id -> { wc, origin, open }
let allowedDir = null; // temp folder of the open preview (the only files the preview may load besides the app's)
let ipcLog = null;

const isInside = (file, dir) => {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
function allowedFileUrl(url) {
  try {
    const file = fileURLToPath(url.split('#')[0]);
    return isInside(file, __dirname) || Boolean(allowedDir && isInside(file, allowedDir));
  } catch { return false; }
}
// Local content only: the app's own files, the temp PDF and Chromium's built-in PDF viewer.
const allowedUrl = (url) => /^(chrome-extension|chrome|blob|data|about):/i.test(url) || (/^file:/i.test(url) && allowedFileUrl(url));

/** Preview session: nothing remote, no permissions, no downloads (Save as PDF… goes through the main process). */
function previewSession(log) {
  const ses = session.fromPartition(PARTITION);
  if (ses.__punchclockHardened) return ses;
  ses.__punchclockHardened = true;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
    const ok = allowedUrl(details.url);
    if (!ok) log.warn(`print preview: blocked ${details.url.slice(0, 120)}`);
    cb({ cancel: !ok });
  });
  ses.on('will-download', (event) => event.preventDefault());
  return ses;
}

/** Remove the temp folders of earlier previews (best effort; e.g. left behind by a crash). */
function sweepTemp(keep) {
  let names = [];
  try { names = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(TMP_PREFIX)); } catch { return; }
  for (const n of names) {
    const dir = path.join(os.tmpdir(), n);
    if (dir !== keep) fs.rm(dir, { recursive: true, force: true }, () => {});
  }
}

function installIpc(log) {
  if (ipcLog) return;
  ipcLog = log;
  ipcMain.on(CHANNEL, (event) => {
    const entry = bridges.get(event.sender.id);
    const frame = event.senderFrame;
    if (!entry || entry.wc !== event.sender || !frame || frame !== event.sender.mainFrame || !sameOrigin(frame.url, entry.origin)) {
      ipcLog.warn('print request from an unexpected page ignored');
      return;
    }
    entry.open('window.print()');
  });
  app.on('will-quit', () => { if (allowedDir) fs.rmSync(allowedDir, { recursive: true, force: true }); });
}

/** Old behaviour: the system print dialog for the manager page. */
function systemPrint(wc, log) {
  if (wc.isDestroyed()) return;
  log.info('opening the system print dialog');
  wc.print({ silent: false, printBackground: true }, (ok, reason) => {
    log.info(`system print dialog closed: ${ok ? 'sent to printer' : reason || 'cancelled'}`);
  });
}

/**
 * Print preview for the manager window: window.print() (via the preload) and Ctrl+P.
 * ctx: { config, log }. Call once per manager window; the window must use webPreferences.preload = PRELOAD.
 */
function attachPrintPreview(managerWin, ctx) {
  const { config, log } = ctx;
  const wc = managerWin.webContents;
  installIpc(log);
  let preview = null;
  let busy = false;

  async function open(source) {
    if (preview && !preview.isDestroyed()) { preview.focus(); return; }
    if (busy || managerWin.isDestroyed() || !wc.getURL().startsWith(`${config.origin}/`)) return;
    busy = true;
    const pageUrl = wc.getURL();
    log.info(`print preview requested (${source}) for ${pageUrl.split('?')[0]}`);
    let dir = null;
    try {
      const data = await wc.printToPDF(PDF_OPTIONS);
      const pages = pdfPageCount(data);
      if (!pages) throw new Error(`printToPDF returned no pages (${data ? data.length : 0} bytes)`);
      dir = fs.mkdtempSync(path.join(os.tmpdir(), TMP_PREFIX));
      sweepTemp(dir);
      const name = previewFileName(pageUrl);
      const file = path.join(dir, name);
      fs.writeFileSync(file, data);
      log.info(`print preview: ${pagesLabel(pages)}, ${Math.round(data.length / 1024)} KB`);
      if (managerWin.isDestroyed()) throw new Error('manager window closed');
      preview = openPreviewWindow({ managerWin, ctx, dir, file, name, pages });
      preview.on('closed', () => { preview = null; });
    } catch (err) {
      log.error(`print preview failed (${err && err.message ? err.message : err}); using the system print dialog instead`);
      if (dir) fs.rm(dir, { recursive: true, force: true }, () => {});
      systemPrint(wc, log);
    } finally {
      busy = false;
    }
  }

  bridges.set(wc.id, { wc, origin: config.origin, open });
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.shift && !input.alt && String(input.key).toLowerCase() === 'p') {
      event.preventDefault();
      open('Ctrl+P');
    }
  });
  const id = wc.id;
  managerWin.on('closed', () => bridges.delete(id));
}

function openPreviewWindow({ managerWin, ctx, dir, file, name, pages }) {
  const { config, log } = ctx;
  allowedDir = dir;
  const win = new BrowserWindow({
    title: TITLE, icon: ICON, backgroundColor: '#0F1A2B', autoHideMenuBar: true, show: false,
    width: 1200, height: 860, minWidth: 800, minHeight: 500, parent: managerWin, modal: true,
    webPreferences: {
      partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
      plugins: true, devTools: config.dev, spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.on('page-title-updated', (e) => e.preventDefault());
  previewSession(log);
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.on('will-frame-navigate', (event) => { if (!event.isMainFrame && !allowedUrl(event.url)) event.preventDefault(); });
  wc.on('will-attach-webview', (event) => event.preventDefault());
  if (!config.dev) wc.on('devtools-opened', () => wc.closeDevTools());

  const timer = setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) { win.maximize(); win.show(); } }, SHOW_FALLBACK_MS);
  win.once('ready-to-show', () => { clearTimeout(timer); win.maximize(); win.show(); win.focus(); });
  win.once('show', () => log.info('print preview window shown'));

  const set = (s) => wc.executeJavaScript(`window.preview && window.preview.set(${JSON.stringify(s)})`, false).catch(() => {});
  let saving = false;
  async function save() {
    if (saving) return;
    saving = true;
    try {
      const { canceled, filePath } = await electron.dialog.showSaveDialog(win, {
        title: 'Save as PDF', defaultPath: path.join(app.getPath('downloads'), name),
        filters: [{ name: 'PDF document', extensions: ['pdf'] }],
      });
      if (canceled || !filePath || win.isDestroyed()) return;
      const target = /\.pdf$/i.test(filePath) ? filePath : `${filePath}.pdf`;
      await fs.promises.copyFile(file, target);
      log.info(`print preview saved as ${target}`);
      set({ status: `Saved to ${target}` });
    } catch (err) {
      log.error('print preview: Save as PDF failed:', err);
      set({ status: `Couldn’t save the PDF: ${err && err.message ? err.message : err}`, error: true });
    } finally {
      saving = false;
    }
  }
  function print() {
    log.info('print preview: Print… pressed');
    // The system dialog belongs to the manager window; close the (modal) preview first.
    win.once('closed', () => setImmediate(() => systemPrint(managerWin.webContents, log)));
    win.close();
  }
  const act = (what) => (what === 'print' ? print() : what === 'save' ? save() : win.close());
  wc.on('did-navigate-in-page', (_e, url) => {
    const m = /^file:.*#(print|save|close)-\d+$/.exec(url);
    if (m) act(m[1]);
  });
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = (input.control || input.meta) && !input.alt && !input.shift;
    const key = String(input.key).toLowerCase();
    if (input.key === 'Escape') { event.preventDefault(); win.close(); }
    else if (ctrl && key === 'p') { event.preventDefault(); print(); }
    else if (ctrl && key === 's') { event.preventDefault(); save(); }
  });
  win.on('closed', () => {
    clearTimeout(timer);
    log.info('print preview window closed');
    if (allowedDir === dir) allowedDir = null;
    fs.rm(dir, { recursive: true, force: true }, () => {});
    if (!managerWin.isDestroyed()) managerWin.focus();
  });

  const state = { pdf: pathToFileURL(file).href, pages, pagesLabel: pagesLabel(pages) };
  win.loadFile(PREVIEW_HTML, { query: { state: JSON.stringify(state) } }).catch((err) => log.warn('print preview load:', err));
  return win;
}

module.exports = { attachPrintPreview, PRELOAD };
