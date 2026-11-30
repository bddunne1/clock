// Dashboard, settings, audit log, admin users, backups.
import { Router } from 'express';
import { validatePatch } from '../lib/settings.js';
import { loadSettings, saveSettings, audit } from '../services/store.js';
import { fail, parseId } from '../services/http.js';
import { createAdminRow, listAdmins, setAdminPassword, deleteAdmin, validateCredentials } from '../services/admins.js';
import { runBackup, nextBackupRun, backupDirFor, checkBackupDir } from '../jobs/backup.js';
import { noteAutoClockoutChange } from '../jobs/autoClockout.js';

export function systemRouter(ctx) {
  const r = Router();
  const { db } = ctx;

  r.get('/dashboard', (_req, res) => {
    const clocked = db.prepare(`SELECT t.id AS entry_id, t.employee_id, t.clock_in, e.first_name, e.last_name
      FROM time_entries t JOIN employees e ON e.id = t.employee_id
      WHERE t.clock_out IS NULL AND t.deleted_at IS NULL ORDER BY t.clock_in`).all();
    res.json({
      clocked_in: clocked.map((c) => ({
        employee_id: c.employee_id, name: `${c.first_name} ${c.last_name}`, clock_in: c.clock_in, entry_id: c.entry_id,
      })),
      flagged_count: db.prepare('SELECT COUNT(*) AS n FROM time_entries WHERE flagged = 1 AND deleted_at IS NULL').get().n,
      last_backup: loadSettings(db).last_backup ?? null,
      server_time: ctx.now().toISOString(),
    });
  });

  r.get('/settings', (_req, res) => res.json({ settings: loadSettings(db) }));
  r.patch('/settings', (req, res) => {
    const current = loadSettings(db);
    const result = validatePatch(req.body, current);
    if (!result.ok) fail(400, 'INVALID_SETTING', result.message, { field: result.field });
    const dir = result.values.backup_dir;
    if (dir && dir !== current.backup_dir) {
      const why = checkBackupDir(dir, ctx);
      if (why) fail(400, 'INVALID_SETTING', `backup_dir ${why}`, { field: 'backup_dir' });
    }
    const changed = Object.fromEntries(
      Object.entries(result.values).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(current[k])),
    );
    if (Object.keys(changed).length) {
      saveSettings(db, changed);
      if ('auto_clockout_time' in changed) noteAutoClockoutChange(db, ctx.now(), current.auto_clockout_time);
      const before = Object.fromEntries(Object.keys(changed).map((k) => [k, current[k]]));
      audit(db, { ts: ctx.now().toISOString(), adminId: req.admin.id, action: 'settings.update', entity: 'settings', before, after: changed });
    }
    res.json({ settings: loadSettings(db) });
  });

  r.get('/audit', (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const where = [];
    const params = [];
    if (req.query.entity) { where.push('l.entity = ?'); params.push(String(req.query.entity)); }
    if (req.query.entity_id) { where.push('l.entity_id = ?'); params.push(Number(req.query.entity_id)); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM audit_log l ${w}`).get(...params).n;
    const items = db.prepare(`SELECT l.*, a.username AS admin_username FROM audit_log l
      LEFT JOIN admins a ON a.id = l.admin_id ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset)
      .map((x) => ({
        id: x.id, ts: x.ts, admin_id: x.admin_id, admin_username: x.admin_username ?? null,
        action: x.action, entity: x.entity, entity_id: x.entity_id,
        before: x.before_json ? JSON.parse(x.before_json) : null,
        after: x.after_json ? JSON.parse(x.after_json) : null,
        reason: x.reason,
      }));
    res.json({ items, total });
  });

  r.get('/admins', (_req, res) => res.json({ admins: listAdmins(db) }));
  r.post('/admins', async (req, res) => {
    const { username, password } = validateCredentials(req.body);
    const admin = await createAdminRow(ctx, username, password);
    audit(db, { ts: ctx.now().toISOString(), adminId: req.admin.id, action: 'admin.create', entity: 'admin', entityId: admin.id, after: admin });
    res.status(201).json({ admin });
  });
  r.patch('/admins/:id', async (req, res) => {
    const admin = await setAdminPassword(ctx, parseId(req.params.id), req.body?.password, req.admin, req.sessionHash);
    res.json({ admin });
  });
  r.delete('/admins/:id', (req, res) => {
    deleteAdmin(ctx, parseId(req.params.id), req.admin);
    res.status(204).end();
  });

  r.post('/backup/run', (req, res) => {
    const last = runBackup(ctx, { adminId: req.admin.id });
    res.status(last.ok ? 200 : 500).json(last.ok ? { last_backup: last } : { error: 'BACKUP_FAILED', message: last.error, last_backup: last });
  });
  r.get('/backup/status', (_req, res) => {
    const s = loadSettings(db);
    res.json({ last_backup: s.last_backup ?? null, backup_dir: backupDirFor(ctx, s), next_run: nextBackupRun(ctx).toISOString() });
  });
  return r;
}
