'use strict';
// Command line + install settings -> runtime config. No Electron imports (unit-testable with plain node).
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PORT = 8080;
const DEFAULT_HEALTH_TIMEOUT_S = 180;

/** `--name=value` / `--flag` pairs from argv (Chromium/Node switches are simply ignored). */
function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const m = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/i.exec(a);
    if (m) out[m[1].toLowerCase()] = m[2] === undefined ? true : m[2];
  }
  return out;
}

function toPort(v) {
  const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

/** Port from an install-settings.json ({ "Port": 8080, ... }; PowerShell may add a BOM). */
function readSettingsPort(file) {
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    return toPort(json && (json.Port ?? json.port));
  } catch {
    return null;
  }
}

/**
 * Resolve the runtime config.
 * @param {string[]} argv process.argv minus the executable
 * @param {string} appDir folder of PunchClock.exe
 */
function resolveConfig(argv, appDir) {
  const args = parseArgs(argv);
  let port = toPort(args.port);
  let portSource = port ? '--port' : null;
  const explicitSettings = typeof args.settings === 'string' && args.settings ? path.resolve(args.settings) : null;
  let settingsFile = explicitSettings;
  if (!port) {
    const candidates = explicitSettings
      ? [explicitSettings]
      : [path.join(appDir, '..', 'service', 'install-settings.json'), path.join(appDir, 'service', 'install-settings.json')];
    for (const file of candidates) {
      const p = readSettingsPort(file);
      if (p) { port = p; portSource = file; settingsFile = file; break; }
    }
  }
  if (!port) { port = DEFAULT_PORT; portSource = 'default'; }
  const timeout = Number(args['health-timeout']);
  return {
    port,
    portSource,
    settingsFile, // --settings file, or the install-settings.json the port came from (null if none)
    origin: `http://127.0.0.1:${port}`,
    windowed: args.windowed === true,
    dev: args.dev === true,
    version: args.version === true,
    userDataDir: typeof args['user-data-dir'] === 'string' ? path.resolve(args['user-data-dir']) : null,
    healthTimeoutMs: (Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_HEALTH_TIMEOUT_S) * 1000,
  };
}

module.exports = { parseArgs, resolveConfig, readSettingsPort, DEFAULT_PORT };
