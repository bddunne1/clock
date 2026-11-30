-- Guarantee audit_log.admin_id REFERENCES admins(id) ON DELETE SET NULL, so deleting an admin keeps
-- their audit rows (admin_id becomes NULL). SQLite cannot alter a FK in place: rebuild the table and
-- copy every row (ids kept). Idempotent for databases whose 001 already had the clause.
CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  before_json TEXT,
  after_json TEXT,
  reason TEXT
);
INSERT INTO audit_log_new (id, ts, admin_id, action, entity, entity_id, before_json, after_json, reason)
  SELECT id, ts, CASE WHEN admin_id IN (SELECT id FROM admins) THEN admin_id END,
         action, entity, entity_id, before_json, after_json, reason
  FROM audit_log;
DROP TABLE audit_log;
ALTER TABLE audit_log_new RENAME TO audit_log;
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
