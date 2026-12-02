// Real-server harness for e2e-real.mjs: temp data dir, random free port, clean shutdown.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const state = { browser: null };

const freePort = () => new Promise((res, rej) => {
  const s = createServer(); s.unref(); s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

let server, dataDir;
export async function cleanup() {
  if (state.browser) await state.browser.close().catch(() => {});
  if (server && server.exitCode === null) {
    const gone = new Promise((r) => server.once('exit', r));
    server.kill('SIGINT');
    await Promise.race([gone, sleep(5000)]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true }).catch(() => {});
}

export async function startServer() {
  dataDir = await mkdtemp(join(tmpdir(), 'punchclock-admin-e2e-'));
  const port = await freePort();
  server = spawn(process.execPath, [join(ROOT, 'server/src/index.js')], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUNCHCLOCK_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`server exited:\n${log}`);
    try { if ((await fetch(`${origin}/api/health`)).ok) return origin; } catch { /* not up yet */ }
    await sleep(100);
  }
  throw new Error(`server did not start:\n${log}`);
}


/** Steps 10–12 of e2e-real.mjs: admins add/delete (+ CANNOT_DELETE_SELF), Back up now, log out. */
export async function adminsBackupLogout({ page, ORIGIN, check, go, view, api, settle }) {
  // 10. Admins: add + delete; deleting yourself → CANNOT_DELETE_SELF
  await go('admins');
  await page.click('.page-actions >> text=Add admin');
  await page.fill('.modal input[name=username]', 'clerk');
  await page.fill('.modal input[name=password]', 'password2'); await page.fill('.modal input[name=confirm]', 'password2');
  await page.click('.modal-actions .btn-primary'); await settle();
  check((await view()).includes('clerk'), 'admin added');
  const selfRow = page.locator('#view tbody tr', { hasText: '(you)' });
  check(await selfRow.locator('button:has-text("Delete")').isDisabled(), 'Delete is disabled on your own row');
  const me = (await api('GET', '/admin/me')).body.admin;
  const selfDel = await api('DELETE', `/admin/admins/${me.id}`);
  check(selfDel.status === 409 && selfDel.body.error === 'CANNOT_DELETE_SELF', 'API refuses to delete yourself (CANNOT_DELETE_SELF)');
  await page.locator('#view tbody tr', { hasText: 'clerk' }).locator('button:has-text("Delete")').click();
  await page.click('.modal-actions .btn-danger'); await settle();
  check(!(await view()).includes('clerk'), 'admin deleted');

  // 11. Back up now
  await go('dashboard');
  await page.click('.dash-aside >> text=Back up now'); await settle();
  check(/Last backup/.test(await page.textContent('.dash-aside')) && !/failed/i.test(await page.textContent('.dash-aside')), 'Back up now succeeds and the dashboard shows it');

  // 12. Log out (on localhost it returns to the kiosk screen), then the admin app asks for login
  await page.click('#logout-btn');
  await page.waitForURL((u) => new URL(u).pathname === '/', { timeout: 5000 }).catch(() => {});
  check(new URL(page.url()).pathname === '/', `log out on the kiosk PC returns to the punch screen (${page.url()})`);
  await go('dashboard');
  check(page.url().includes('#/login'), 'after logout the admin app shows #/login');

}
