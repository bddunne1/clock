-- PTO bank: one row = one change to an employee's PTO bank (hours). See docs/SCHEMA.md "Migration 004_pto".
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
