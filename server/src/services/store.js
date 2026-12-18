// Settings persistence + audit log writes.
import { defaultSettings, OBSOLETE_KEYS } from '../lib/settings.js';

export function initSettings(db, now) {
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings(now))) insert.run(k, JSON.stringify(v));
  const drop = db.prepare('DELETE FROM settings WHERE key = ?');
  for (const k of OBSOLETE_KEYS) drop.run(k);
}

// Keys starting with '_' are internal job state (not settings): hidden from loadSettings/the API.
// Only known settings are returned (stale rows such as the removed rounding_minutes or late_penalty_minutes are ignored).
export function loadSettings(db) {
  const out = defaultSettings();
  for (const { key, value } of db.prepare("SELECT key, value FROM settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'").all()) {
    if (!Object.hasOwn(out, key)) continue;
    try {
      out[key] = JSON.parse(value);
    } catch {
      /* keep default for corrupt value */
    }
  }
  return out;
}

export function saveSettings(db, values) {
  const up = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  for (const [k, v] of Object.entries(values)) up.run(k, JSON.stringify(v));
}

/** Read an internal ('_'-prefixed) state value, or null. */
export function getInternal(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

/** Append an audit row. adminId null = system. */
export function audit(db, { ts, adminId = null, action, entity, entityId = null, before = null, after = null, reason = null }) {
  db.prepare(
    `INSERT INTO audit_log (ts, admin_id, action, entity, entity_id, before_json, after_json, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ts,
    adminId,
    action,
    entity,
    entityId,
    before == null ? null : JSON.stringify(before),
    after == null ? null : JSON.stringify(after),
    reason || null,
  );
}
