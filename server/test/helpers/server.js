// Start the real app on a random port with a temp data dir and a controllable clock.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app.js';

export async function startServer({ at = new Date(2026, 10, 30, 9, 0, 0), clientIpHeader = true } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'punchclock-test-'));
  // mono = fake monotonic clock (ms) for rate limits: moves only when time moves forward, so a
  // negative advance() models a wall-clock correction, not time passing.
  const clock = { t: at.getTime(), mono: 0 };
  const now = () => new Date(clock.t);
  const move = (t) => { clock.mono += Math.max(0, t - clock.t); clock.t = t; };
  const { app, ctx, close } = createApp({
    dataDir,
    now,
    mono: () => clock.mono,
    // Tests may pretend to come from another IP via X-Test-IP.
    clientIp: (req) => (clientIpHeader && req.headers['x-test-ip']) || req.socket.remoteAddress,
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    base, ctx, dataDir,
    now,
    /** Set clock to a Date. */
    setTime(d) { move(d.getTime()); },
    /** Advance clock by ms. */
    advance(ms) { move(clock.t + ms); },
    client: () => makeClient(base),
    async stop() {
      await new Promise((r) => server.close(r));
      close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function makeClient(base) {
  let cookie = '';
  async function req(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) {
      const [pair] = set.split(';');
      cookie = pair.endsWith('=') ? '' : pair;
    }
    const type = res.headers.get('content-type') || '';
    if (type.includes('spreadsheetml')) { // binary (xlsx) → Buffer
      return { status: res.status, data: Buffer.from(await res.arrayBuffer()), headers: res.headers, setCookie: set };
    }
    const raw = res.status === 204 ? '' : await res.text();
    const data = type.includes('json') && raw ? JSON.parse(raw) : raw;
    return { status: res.status, data, headers: res.headers, setCookie: set };
  }
  return {
    get: (u, h) => req('GET', u, undefined, h),
    post: (u, b = {}, h) => req('POST', u, b, h),
    patch: (u, b = {}, h) => req('PATCH', u, b, h),
    del: (u, b, h) => req('DELETE', u, b, h),
    get cookie() { return cookie; },
  };
}

/** Create the first admin through setup; returns logged-in client. */
export async function setupAdmin(srv, username = 'boss', password = 'password123') {
  const c = srv.client();
  const r = await c.post('/api/setup', { username, password });
  if (r.status !== 201) throw new Error(`setup failed: ${r.status} ${JSON.stringify(r.data)}`);
  return c;
}

export const local = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s);
export const iso = (...a) => local(...a).toISOString();

/**
 * Pay-rule settings that leave punched hours untouched (for tests about OT/holidays/splitting, not pay
 * rules): closing at 23:59 with no grace never moves a same-day clock-out; lunch rule off; start-of-day
 * rule off.
 */
export const RULES_OFF = {
  close_time: '23:59', close_time_friday: '23:59', close_grace_minutes: 0, lunch_minutes: 0, start_rule_enabled: false,
};
/** Day object without the pay-rule detail fields (for compact deepEqual on holiday fields). */
export const dayCore = ({ date, hours, holiday_hours, holiday_name }) => ({ date, hours, holiday_hours, holiday_name });
