'use strict';
// Lock-down shared by every window: same-origin only, no popups, no permissions, no zoom.
const { app } = require('electron');

const sameOrigin = (url, origin) => {
  try { return new URL(url).origin === origin; } catch { return false; }
};

/** Harden a session once: deny permissions, cancel network requests to anything but the server. */
function hardenSession(ses, origin, { onDownload } = {}) {
  if (ses.__punchclockHardened) return;
  ses.__punchclockHardened = true;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (details, cb) => {
      const u = details.url.replace(/^ws/, 'http');
      cb({ cancel: !sameOrigin(u, origin) });
    },
  );
  ses.on('will-download', (event, item, wc) => {
    if (!onDownload || !sameOrigin(item.getURL(), origin)) { event.preventDefault(); return; }
    onDownload(item, wc);
  });
}

/** True for Ctrl/Cmd +, -, = or 0 (zoom keys). */
const isZoomKey = (input) => (input.control || input.meta) && ['+', '-', '=', '0', 'Add', 'Subtract'].includes(input.key);

/**
 * Lock down one window's webContents.
 * @param {Electron.WebContents} wc
 * @param {{ origin: string, dev: boolean, onNavigate?: (url: URL) => 'allow'|'block' }} opts
 *   onNavigate decides same-origin renderer navigations (default allow); other origins are always blocked.
 */
function lockDown(wc, { origin, dev, onNavigate }) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const guard = (event, url) => {
    if (!sameOrigin(url, origin)) { event.preventDefault(); return; }
    if (onNavigate && onNavigate(new URL(url)) === 'block') event.preventDefault();
  };
  wc.on('will-navigate', guard);
  wc.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !sameOrigin(event.url, origin)) event.preventDefault();
  });
  wc.on('will-redirect', (event, url) => { if (!sameOrigin(url, origin)) event.preventDefault(); });
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.on('did-finish-load', () => {
    wc.setZoomFactor(1);
    wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
  });
  wc.on('zoom-changed', () => wc.setZoomFactor(1));
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (isZoomKey(input)) event.preventDefault();
    if (!dev && (input.key === 'F12' || ((input.control || input.meta) && input.shift && /^[ijc]$/i.test(input.key)))) {
      event.preventDefault();
    }
  });
  if (!dev) wc.on('devtools-opened', () => wc.closeDevTools());
}

/** Generic rules for any webContents the app ever creates (belt and braces). */
function guardAllWebContents() {
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', (event) => event.preventDefault());
  });
}

/** Ctrl+Shift+<letter> on a keyDown input event. */
const isShortcut = (input, letter) => input.type === 'keyDown' && input.control && input.shift && !input.alt
  && String(input.key).toLowerCase() === letter;

module.exports = { hardenSession, lockDown, guardAllWebContents, sameOrigin, isShortcut };
