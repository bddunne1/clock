'use strict';
// Startup/runtime log: %APPDATA%\PunchClock\logs\app.log (userData\logs). Rotates at ~1 MB and keeps
// app.log.1 and app.log.2. Never throws: logging must not be the reason the app fails.
// No Electron imports (unit-testable with plain node).
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

const pad = (n, w = 2) => String(n).padStart(w, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/**
 * @param {string} file log file path
 * @param {{ maxBytes?: number, keep?: number, echo?: boolean }} [opts]
 * @returns {{ file: string, info: Function, warn: Function, error: Function }}
 */
function createLogger(file, { maxBytes = 1024 * 1024, keep = 2, echo = true } = {}) {
  let size = 0;
  let broken = false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    size = fs.statSync(file).size;
  } catch { /* new file (or unwritable folder: writes below are best effort) */ }

  function rotate() {
    try { fs.rmSync(`${file}.${keep}`, { force: true }); } catch { /* ignore */ }
    for (let i = keep - 1; i >= 1; i--) {
      try { if (fs.existsSync(`${file}.${i}`)) fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`); } catch { /* ignore */ }
    }
    try { fs.renameSync(file, `${file}.1`); } catch { /* ignore */ }
    size = 0;
  }

  function write(level, args) {
    const text = args.map((a) => (a instanceof Error ? (a.stack || String(a)) : a));
    const line = `${stamp()} ${level.padEnd(5)} ${util.format(...text)}\n`;
    if (echo) {
      try { (level === 'INFO' ? console.log : console.error)(`[punchclock] ${line.trimEnd()}`); } catch { /* no console */ }
    }
    try {
      if (size > 0 && size + line.length > maxBytes) rotate();
      fs.appendFileSync(file, line);
      size += Buffer.byteLength(line);
      broken = false;
    } catch (err) {
      if (!broken && echo) try { console.error(`[punchclock] cannot write ${file}: ${err.message}`); } catch { /* ignore */ }
      broken = true;
    }
  }

  return {
    file,
    info: (...a) => write('INFO', a),
    warn: (...a) => write('WARN', a),
    error: (...a) => write('ERROR', a),
  };
}

module.exports = { createLogger, stamp };
