// Admin user management.
import { hashPassword } from '../lib/auth.js';
import { audit } from './store.js';
import { fail, badRequest } from './http.js';

export function validateCredentials(body, { usernameRequired = true } = {}) {
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (usernameRequired && !/^[A-Za-z0-9._@-]{1,50}$/.test(username)) {
    badRequest('Username is required (letters, numbers, . _ @ - only, max 50)', { field: 'username' });
  }
  validatePassword(password);
  return { username, password };
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) badRequest('Password must be at least 8 characters', { field: 'password' });
  if (password.length > 200) badRequest('Password is too long', { field: 'password' });
}

export const serializeAdmin = (r) => ({ id: r.id, username: r.username, created_at: r.created_at, last_login_at: r.last_login_at });

export async function createAdminRow(ctx, username, password) {
  const hash = await hashPassword(password);
  if (ctx.db.prepare('SELECT id FROM admins WHERE username = ?').get(username)) {
    fail(409, 'DUPLICATE_USERNAME', 'That username is already taken');
  }
  const { lastInsertRowid } = ctx.db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
    .run(username, hash, ctx.now().toISOString());
  return serializeAdmin(ctx.db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(lastInsertRowid)));
}

export function listAdmins(db) {
  return db.prepare('SELECT * FROM admins ORDER BY username COLLATE NOCASE').all().map(serializeAdmin);
}

export async function setAdminPassword(ctx, id, password, actor, keepSessionHash) {
  validatePassword(password);
  const row = ctx.db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
  if (!row) fail(404, 'NOT_FOUND', 'Admin not found');
  const hash = await hashPassword(password);
  ctx.db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, id);
  // Sign out the admin's other sessions.
  ctx.db.prepare('DELETE FROM sessions WHERE admin_id = ? AND token_hash != ?').run(id, keepSessionHash || '');
  audit(ctx.db, { ts: ctx.now().toISOString(), adminId: actor.id, action: 'admin.password', entity: 'admin', entityId: id });
  return serializeAdmin(row);
}

export function deleteAdmin(ctx, id, actor) {
  const row = ctx.db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
  if (!row) fail(404, 'NOT_FOUND', 'Admin not found');
  if (id === actor.id) fail(409, 'CANNOT_DELETE_SELF', 'You cannot delete your own admin account');
  if (ctx.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n <= 1) fail(409, 'LAST_ADMIN', 'Cannot delete the last admin');
  ctx.db.prepare('DELETE FROM admins WHERE id = ?').run(id);
  audit(ctx.db, { ts: ctx.now().toISOString(), adminId: actor.id, action: 'admin.delete', entity: 'admin', entityId: id, before: serializeAdmin(row) });
}
