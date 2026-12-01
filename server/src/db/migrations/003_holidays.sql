-- Paid holiday calendar + when each employee was deactivated (for holiday eligibility).
CREATE TABLE holidays (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL UNIQUE,          -- YYYY-MM-DD local, the observed date
  name TEXT NOT NULL,                 -- 1–60 chars, trimmed
  hours REAL NOT NULL DEFAULT 8,      -- paid hours, 0.25–24, multiple of 0.25
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE employees ADD COLUMN deactivated_at TEXT;
-- Backfill inactive rows: latest deactivate audit timestamp, else updated_at.
UPDATE employees SET deactivated_at = COALESCE(
  (SELECT MAX(a.ts) FROM audit_log a
    WHERE a.entity = 'employee' AND a.entity_id = employees.id AND a.action = 'employee.deactivate'),
  updated_at)
WHERE active = 0;
