'use strict';
// Polls GET /api/health on the local PunchClock server until it answers { ok: true }.
const http = require('node:http');

function checkOnce(port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 4096) body += d; });
      res.on('end', () => {
        try { resolve(res.statusCode === 200 && JSON.parse(body).ok === true); } catch { resolve(false); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

/**
 * Wait until the server is healthy. Resolves true when up, false on timeout or when `signal` aborts.
 * @param {{ port: number, timeoutMs: number, intervalMs?: number, signal?: AbortSignal }} opts
 */
async function waitForHealth({ port, timeoutMs, intervalMs = 1000, signal }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal && signal.aborted) return false;
    if (await checkOnce(port)) return true;
    if (Date.now() + intervalMs > deadline) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

module.exports = { checkOnce, waitForHealth };
