// Admin sessions (cookie token → sha256 in DB, 12 h fixed expiry) + auth middleware.
import { newToken, sha256 } from '../lib/auth.js';
import { fail } from './http.js';

export const COOKIE = 'pc_session';
export const SESSION_MS = 12 * 3_600_000;

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

export function startSession(ctx, res, adminId) {
  const token = newToken();
  const now = ctx.now();
  ctx.db.prepare('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)')
    .run(sha256(token), adminId, new Date(now.getTime() + SESSION_MS).toISOString());
  ctx.db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').run(now.toISOString(), adminId);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
}

export function endSession(ctx, req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) ctx.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

export function purgeExpiredSessions(ctx) {
  ctx.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(ctx.now().toISOString());
}

/** Middleware: sets req.admin = { id, username } and req.sessionHash, else 401. */
export function requireAdmin(ctx) {
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const row = token && ctx.db.prepare(`SELECT a.id, a.username, s.token_hash FROM sessions s
      JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ?`)
      .get(sha256(token), ctx.now().toISOString());
    if (!row) fail(401, 'UNAUTHENTICATED', 'Please log in');
    req.admin = { id: row.id, username: row.username };
    req.sessionHash = row.token_hash;
    next();
  };
}
