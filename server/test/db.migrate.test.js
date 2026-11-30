// Migration 002 rebuilds audit_log with admin_id ON DELETE SET NULL, keeping existing rows.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/index.js';

const INIT = readFileSync(new URL('../src/db/migrations/001_init.sql', import.meta.url), 'utf8');

test('002 upgrades a legacy audit_log FK and keeps data; admin delete then nulls admin_id', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  // Simulate a database created by an older 001 whose FK had no ON DELETE action.
  const legacy = INIT.replace('admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL', 'admin_id INTEGER REFERENCES admins(id)');
  assert.notEqual(legacy, INIT);
  db.exec(legacy);
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL); INSERT INTO schema_migrations VALUES (1, 'x')");
  db.exec(`INSERT INTO admins (id, username, password_hash, created_at) VALUES (1, 'a', 'h', 't'), (2, 'b', 'h', 't');
    INSERT INTO audit_log (id, ts, admin_id, action, entity, entity_id, before_json, after_json, reason) VALUES
      (5, 't1', 1, 'employee.create', 'employee', 3, NULL, '{"x":1}', 'r1'),
      (9, 't2', 2, 'entry.update', 'entry', 7, '{"a":1}', '{"a":2}', NULL),
      (11, 't3', NULL, 'entry.auto_close', 'entry', 8, NULL, NULL, NULL)`);
  assert.throws(() => db.exec('DELETE FROM admins WHERE id = 2'), /FOREIGN KEY/);

  migrate(db);
  const fk = db.prepare('PRAGMA foreign_key_list(audit_log)').all();
  assert.deepEqual(fk.map((f) => [f.table, f.from, f.on_delete]), [['admins', 'admin_id', 'SET NULL']]);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_audit_entity'").get());
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { id: 5, ts: 't1', admin_id: 1, action: 'employee.create', entity: 'employee', entity_id: 3, before_json: null, after_json: '{"x":1}', reason: 'r1' },
    { id: 9, ts: 't2', admin_id: 2, action: 'entry.update', entity: 'entry', entity_id: 7, before_json: '{"a":1}', after_json: '{"a":2}', reason: null },
    { id: 11, ts: 't3', admin_id: null, action: 'entry.auto_close', entity: 'entry', entity_id: 8, before_json: null, after_json: null, reason: null },
  ]);

  db.exec('DELETE FROM admins WHERE id = 2');
  assert.equal(db.prepare('SELECT admin_id FROM audit_log WHERE id = 9').get().admin_id, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, 3);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  // New rows still get fresh ids after the rebuild
  db.exec("INSERT INTO audit_log (ts, action, entity) VALUES ('t4', 'x', 'y')");
  assert.equal(db.prepare('SELECT MAX(id) AS m FROM audit_log').get().m, 12);
  migrate(db); // no-op second run
  db.close();
});
