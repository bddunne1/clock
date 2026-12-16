-- Vacation bank (days, separate from PTO). See docs/SCHEMA.md "Migration 005_vacation".
-- Existing employees get hire_date NULL and vacation_days_per_year 0.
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
