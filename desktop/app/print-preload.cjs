'use strict';
// Manager window only (sandboxed preload, contextIsolation on): the page's window.print() asks the main
// process for PunchClock's own print preview, because Electron's window.print() goes straight to the
// system print dialog ("Preview not available for this app" on Windows 11). Nothing else is exposed:
// no globals, only window.print is replaced, and it can only send this one message.
const { contextBridge, ipcRenderer } = require('electron');

const request = () => ipcRenderer.send('punchclock:print-preview');

contextBridge.executeInMainWorld({
  func: (send) => {
    const print = function print() { send(); };
    Object.defineProperty(window, 'print', { value: print, writable: false, configurable: false });
  },
  args: [request],
});
