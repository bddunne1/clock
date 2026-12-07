// Read-only DB helpers for the Windows maintenance scripts (`PunchClockServer.exe db <cmd> <file>`).
// Every helper opens the file readOnly and throws on any error (missing file, not a DB, no table).
import { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync } from 'node:fs';

function openReadOnly(file) {
  if (!file) throw new Error('missing database file argument');
  if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`database file not found: ${file}`);
  return new DatabaseSync(file, { readOnly: true });
}

function withDb(file, fn) {
  const db = openReadOnly(file);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** "<quick_check result>|<number of PunchClock tables among employees, time_entries, settings>", e.g. "ok|3". */
export function quickCheck(file) {
  return withDb(file, (db) => {
    const ok = Object.values(db.prepare('PRAGMA quick_check').get())[0];
    const t = db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'
      AND name IN ('employees', 'time_entries', 'settings')`).get();
    return `${ok}|${t.n}`;
  });
}

/** settings.backup_dir JSON-decoded, or '' when unset/empty. */
export function backupDir(file) {
  return withDb(file, (db) => {
    const r = db.prepare(`SELECT value FROM settings WHERE key = 'backup_dir'`).get();
    if (!r) return '';
    const v = JSON.parse(r.value);
    return v ? String(v) : '';
  });
}

/** Admin usernames ordered by username. */
export function adminNames(file) {
  return withDb(file, (db) => db.prepare('SELECT username FROM admins ORDER BY username').all().map((r) => r.username));
}
