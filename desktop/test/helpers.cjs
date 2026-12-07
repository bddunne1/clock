'use strict';
// Shared helpers for the desktop e2e test: real server process, API seeding, polling.
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function waitFor(fn, { timeout = 15000, interval = 200, what = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
    await sleep(interval);
  }
}

/** `node server/src/main.js serve` on 127.0.0.1:port with its own data dir. */
class Server {
  constructor(port, dataDir) { this.port = port; this.dataDir = dataDir; this.proc = null; this.log = ''; }
  get base() { return `http://127.0.0.1:${this.port}`; }
  async start() {
    const proc = spawn(process.execPath, ['server/src/main.js', 'serve'], {
      cwd: REPO,
      env: { ...process.env, PORT: String(this.port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: this.dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;
    proc.stdout.on('data', (d) => { this.log += d; });
    proc.stderr.on('data', (d) => { this.log += d; });
    proc.exited = new Promise((r) => proc.once('exit', r));
    await waitFor(async () => {
      if (proc.exitCode !== null) throw new Error(`server exited (${proc.exitCode})\n${this.log}`);
      return (await fetch(`${this.base}/api/health`)).ok;
    }, { timeout: 20000, interval: 100, what: 'server health' });
  }
  async stop() {
    const proc = this.proc;
    this.proc = null;
    if (!proc || proc.exitCode !== null || proc.signalCode) return;
    proc.kill('SIGTERM');
    const t = setTimeout(() => proc.kill('SIGKILL'), 5000);
    await proc.exited;
    clearTimeout(t);
  }
  kill() { if (this.proc && this.proc.exitCode === null) try { this.proc.kill('SIGKILL'); } catch { /* gone */ } }
}

/** First-run setup + one employee, via the API (same as kiosk/test/e2e-real.cjs). */
async function seed(base, employee) {
  let cookie = '';
  const api = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('pc_session=')) cookie = c.split(';')[0];
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text}`);
    return JSON.parse(text);
  };
  await api('POST', '/api/setup', { username: 'owner', password: 'correct horse 42' });
  await api('PATCH', '/api/admin/settings', { company_name: 'Acme Plumbing' });
  await api('POST', '/api/admin/employees', employee);
}

module.exports = { REPO, sleep, freePort, waitFor, Server, seed };
