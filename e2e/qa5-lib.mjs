// QA round 5 e2e helpers: real server on a temp data dir, JSON API client, Playwright login, check(), PDF text pages.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
export const check = (ok, msg, known) => {
  console.log(`${ok ? 'ok  ' : known ? `KNOWN ${known}` : 'FAIL'} ${msg}`);
  if (!ok && !known) failures++;
  return ok;
};
export const failed = () => failures;

export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
export const at = (d, h, m = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).toISOString();

/** Start the real server; returns { base, api, stop, shots }. */
export async function startReal(tag, shotsArg) {
  const DATA = mkdtempSync(path.join(tmpdir(), `punchclock-${tag}-`));
  const shots = shotsArg || path.join(tmpdir(), `punchclock-${tag}-shots`);
  mkdirSync(shots, { recursive: true });
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', path.join(ROOT, 'server/src/index.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: DATA, TZ: process.env.TZ || 'America/Chicago' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  let cookie = '';
  const api = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const t = await res.text();
    try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: t }; }
  };
  const stop = async () => {
    child.kill('SIGINT');
    await new Promise((r) => { child.on('exit', r); setTimeout(r, 4000); });
    rmSync(DATA, { recursive: true, force: true });
  };
  return { base, api, stop, shots, log: () => log };
}

export async function login(p, base, user = 'qa') {
  await p.goto(`${base}/admin/#/login`);
  await p.fill('input[name=username]', user);
  await p.fill('input[name=password]', 'password123');
  await p.press('input[name=password]', 'Enter');
  await p.waitForFunction(() => !location.hash.startsWith('#/login'));
}

/** PDF Buffer → { pages: [text per page], size: 'W x H' of page 1 } via poppler's pdftotext/pdfinfo. */
export function pdfText(buf, file) {
  writeFileSync(file, buf);
  const txt = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  const pages = txt.split('\f');
  if (pages.at(-1).trim() === '') pages.pop();
  return { pages, count: Number(/Pages:\s+(\d+)/.exec(info)[1]), size: (/Page size:\s+([\d.]+ x [\d.]+)/.exec(info) || [])[1] };
}
