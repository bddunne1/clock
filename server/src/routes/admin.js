// /api/admin: login/logout/me (public), then everything else behind requireAdmin.
import { Router } from 'express';
import { verifyPassword } from '../lib/auth.js';
import { startSession, endSession, requireAdmin } from '../services/sessions.js';
import { fail } from '../services/http.js';
import { dataRouter } from './adminData.js';
import { reportsRouter } from './adminReports.js';
import { systemRouter } from './adminSystem.js';

// Dummy hash so unknown usernames take as long as wrong passwords.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');

export function adminRouter(ctx) {
  const r = Router();

  r.post('/login', async (req, res) => {
    const ip = ctx.clientIp(req);
    // Reserve the attempt before the async password check so parallel requests can't bypass the limit.
    const slot = ctx.loginLimiter.reserve(ip);
    const wait = slot ? 0 : ctx.loginLimiter.blockedFor(ip);
    if (!slot) fail(429, 'RATE_LIMITED', `Too many login attempts. Try again in ${wait} seconds.`, { retry_after: wait });
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const row = username ? ctx.db.prepare('SELECT * FROM admins WHERE username = ?').get(username) : null;
    const ok = await verifyPassword(password, row?.password_hash || DUMMY_HASH);
    if (!row || !ok) {
      ctx.loginLimiter.commit(ip, slot); // the reserved slot stays as the failure
      fail(401, 'BAD_LOGIN', 'Wrong username or password');
    }
    ctx.loginLimiter.succeed(ip, slot); // success clears this IP's earlier failures
    startSession(ctx, res, row.id);
    res.json({ admin: { id: row.id, username: row.username } });
  });

  r.post('/logout', (req, res) => {
    endSession(ctx, req, res);
    res.status(204).end();
  });

  r.use(requireAdmin(ctx));
  r.get('/me', (req, res) => res.json({ admin: req.admin }));
  r.use(dataRouter(ctx));
  r.use(reportsRouter(ctx));
  r.use(systemRouter(ctx));
  r.use((_req, _res) => fail(404, 'NOT_FOUND', 'Unknown API endpoint'));
  return r;
}
