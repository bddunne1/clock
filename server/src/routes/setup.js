// First-run setup: create the first admin (localhost only, only while no admins exist).
import { Router } from 'express';
import { isLoopback } from '../lib/ip.js';
import { audit } from '../services/store.js';
import { startSession } from '../services/sessions.js';
import { fail } from '../services/http.js';
import { createAdminRow, validateCredentials } from '../services/admins.js';

export function setupRouter(ctx) {
  const r = Router();
  const needsSetup = () => ctx.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n === 0;

  r.get('/status', (_req, res) => res.json({ needs_setup: needsSetup() }));

  r.post('/', async (req, res) => {
    if (!isLoopback(ctx.clientIp(req))) {
      fail(403, 'FORBIDDEN_IP', 'Setup can only be done on the kiosk PC itself (http://localhost:8080/admin/)');
    }
    if (!needsSetup()) fail(409, 'ALREADY_SETUP', 'Setup is already complete. Please log in.');
    const { username, password } = validateCredentials(req.body);
    const admin = await createAdminRow(ctx, username, password);
    // Re-check after the async hash: another request may have won the race.
    if (ctx.db.prepare('SELECT MIN(id) AS id FROM admins').get().id !== admin.id) {
      ctx.db.prepare('DELETE FROM admins WHERE id = ?').run(admin.id);
      fail(409, 'ALREADY_SETUP', 'Setup is already complete. Please log in.');
    }
    audit(ctx.db, { ts: ctx.now().toISOString(), adminId: admin.id, action: 'admin.setup', entity: 'admin', entityId: admin.id, after: admin });
    startSession(ctx, res, admin.id);
    res.status(201).json({ admin });
  });
  return r;
}
