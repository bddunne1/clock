# DB Schema (SQLite via node:sqlite) — orchestrator-owned

Migrations: `server/src/db/migrations/NNN_name.sql`, applied in order, tracked in `schema_migrations(version)`. `PRAGMA foreign_keys=ON; journal_mode=WAL`.

```sql
CREATE TABLE employees (
  id INTEGER PRIMARY KEY,
  employee_code TEXT UNIQUE,          -- payroll ID used in export
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  badge_id TEXT UNIQUE,               -- raw string from reader, trimmed
  pin_hmac TEXT UNIQUE,               -- HMAC-SHA256 hex of PIN
  active INTEGER NOT NULL DEFAULT 1,
  message TEXT,                       -- personal note shown after punch
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE time_entries (           -- one row = one shift; open while clock_out IS NULL
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  clock_in TEXT NOT NULL,             -- UTC ISO
  clock_out TEXT,
  in_source TEXT NOT NULL,            -- badge|pin|admin
  out_source TEXT,                    -- badge|pin|admin|auto
  auto_closed INTEGER NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0,
  flag_reason TEXT,
  deleted_at TEXT,                    -- soft delete
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_entries_emp_in ON time_entries(employee_id, clock_in);
CREATE UNIQUE INDEX idx_one_open_entry ON time_entries(employee_id) WHERE clock_out IS NULL AND deleted_at IS NULL;

CREATE TABLE admins (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,        -- scrypt$N$r$p$salt$hash
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,        -- sha256 of cookie token
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,   -- NULL = system/CLI (auto clock-out, backup)
  action TEXT NOT NULL,               -- e.g. entry.update, employee.create, settings.update
  entity TEXT NOT NULL,
  entity_id INTEGER,
  before_json TEXT,
  after_json TEXT,
  reason TEXT
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- value is JSON
```

## Settings keys & defaults
company_name "PunchClock" · announcement "" · week_start_day 0 · pay_period_anchor (most recent week_start_day on first run, YYYY-MM-DD) · ot_enabled false · ot_weekly_threshold_hours 40 (used only when ot_enabled) · close_time "17:00" · close_time_friday "14:30" · close_grace_minutes 10 · lunch_minutes 30 · lunch_after_hours 6 · lunch_after_hours_friday 7 (added 2026-12-21; inserted at startup like other defaults) · start_rule_enabled true · early_start_time "08:00" · early_start_grace_minutes 10 · open_time "08:30" · late_window_minutes 10 (late_penalty_minutes removed 2026-12-18) · auto_clockout_time "23:59" · min_punch_interval_seconds 60 · kiosk_confirm_seconds 4 · kiosk_allowed_ips ["127.0.0.1","::1"] · backup_dir "" (empty = `<data>/backups`) · backup_time "02:00" · backup_keep 30 · last_backup {at, ok, path, error}

Internal settings keys start with `_` and are hidden from the API (e.g. `_auto_clockout_changed_at`, used so a changed cutoff never applies retroactively).

## Migration 003_holidays (orchestrator, 2026-12-01)
```sql
CREATE TABLE holidays (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL UNIQUE,          -- YYYY-MM-DD local, the observed date
  name TEXT NOT NULL,                 -- 1–60 chars, trimmed
  hours REAL NOT NULL DEFAULT 8,      -- paid hours, 0.25–24, multiple of 0.25
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE employees ADD COLUMN deactivated_at TEXT;  -- set when active→false, cleared on reactivation. Backfill: for inactive rows use the latest employee deactivate audit ts, else updated_at.
```

## Migration 004_pto (orchestrator, 2026-12-10)
```sql
CREATE TABLE pto_entries (            -- one row = one change to an employee's PTO bank (hours)
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  kind TEXT NOT NULL CHECK (kind IN ('add','use')),  -- add = credit/debit, never paid; use = PTO taken, paid
  date TEXT NOT NULL,                 -- YYYY-MM-DD local (day off for 'use'; effective date for 'add')
  hours REAL NOT NULL,                -- multiple of 0.25. use: 0.25–24 (positive). add: signed, nonzero, −2000..2000
  note TEXT,                          -- ≤200 chars, trimmed, NULL if empty
  created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_pto_emp_date ON pto_entries(employee_id, date);
```
Balance = SUM(hours WHERE kind='add') − SUM(hours WHERE kind='use') over all rows, any date (future-dated rows count). Delete is a hard delete; the audit row keeps the old values.

## Migration 005_vacation (orchestrator, 2026-12-16)
```sql
ALTER TABLE employees ADD COLUMN hire_date TEXT;                                   -- YYYY-MM-DD local, NULL = not set
ALTER TABLE employees ADD COLUMN vacation_days_per_year REAL NOT NULL DEFAULT 0;   -- 0–60, multiple of 0.5
CREATE TABLE vacation_entries (       -- one row = vacation taken ('use', paid) or a manual change to a year's balance ('adjust')
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  kind TEXT NOT NULL CHECK (kind IN ('use','adjust')),
  date TEXT NOT NULL,                 -- YYYY-MM-DD local; decides which vacation year the row counts in
  days REAL NOT NULL,                 -- use: 0.5 or 1. adjust: signed, nonzero, multiple of 0.5, −60..60
  note TEXT,                          -- ≤200 chars, trimmed, NULL if empty
  created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_vacation_emp_date ON vacation_entries(employee_id, date);
```
Vacation year (needs hire_date): from an anniversary of hire_date through the day before the next one (a Feb 29 hire date's anniversary is Feb 28 in non-leap years). Balance of a year = vacation_days_per_year + SUM(adjust days dated in it) − SUM(use days dated in it). It refills to the full allowance on each anniversary; nothing carries over. Hard delete; audit keeps old values.
