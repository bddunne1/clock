// Nightly DB backup via VACUUM INTO, with retention. Result stored in settings.last_backup.
import { mkdirSync, readdirSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { nextDailyRun } from '../lib/time.js';
import { loadSettings, saveSettings, audit } from '../services/store.js';

const FILE_RE = /^punchclock-\d{8}-\d{4}(-\d+)?\.db$/;
const pad = (n) => String(n).padStart(2, '0');

export function backupDirFor(ctx, settings) {
  return settings.backup_dir ? path.resolve(settings.backup_dir) : path.join(ctx.dataDir, 'backups');
}

export function backupFileName(d) {
  return `punchclock-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.db`;
}

/** Delete all but the newest `keep` backup files. Returns deleted names. */
export function pruneBackups(dir, keep) {
  const files = readdirSync(dir).filter((f) => FILE_RE.test(f)).sort((a, b) => {
    const ka = a.replace(/(-\d+)?\.db$/, ''), kb = b.replace(/(-\d+)?\.db$/, '');
    if (ka !== kb) return ka < kb ? 1 : -1;
    const na = Number(a.match(/-(\d+)\.db$/)?.[1] || 0), nb = Number(b.match(/-(\d+)\.db$/)?.[1] || 0);
    return nb - na;
  });
  const doomed = files.slice(keep);
  for (const f of doomed) unlinkSync(path.join(dir, f));
  return doomed;
}

/** Run a backup now. Never throws; returns the last_backup record. */
export function runBackup(ctx, { adminId = null } = {}) {
  const { db } = ctx;
  const now = ctx.now();
  const settings = loadSettings(db);
  const dir = backupDirFor(ctx, settings);
  let record;
  try {
    mkdirSync(dir, { recursive: true });
    const base = backupFileName(now);
    let file = path.join(dir, base);
    for (let i = 2; existsSync(file); i++) file = path.join(dir, base.replace(/\.db$/, `-${i}.db`));
    db.prepare('VACUUM INTO ?').run(file);
    pruneBackups(dir, settings.backup_keep);
    record = { at: now.toISOString(), ok: true, path: file, error: null };
  } catch (err) {
    record = { at: now.toISOString(), ok: false, path: null, error: String(err?.message || err) };
  }
  saveSettings(db, { last_backup: record });
  audit(db, {
    ts: now.toISOString(), adminId, action: record.ok ? 'backup.run' : 'backup.fail', entity: 'backup',
    after: record, reason: adminId ? 'Manual backup' : 'Scheduled backup',
  });
  return record;
}

export function nextBackupRun(ctx) {
  const s = loadSettings(ctx.db);
  return nextDailyRun(ctx.now(), s.backup_time, s.last_backup?.at ?? null);
}

/** Scheduler hook: run if today's backup slot has passed and hasn't run since. */
export function maybeRunScheduledBackup(ctx) {
  if (nextBackupRun(ctx) > ctx.now()) return null;
  return runBackup(ctx);
}
