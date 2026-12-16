// Migration 005_vacation on a database created with the previous schema (001–004): existing installs upgrade cleanly.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrations } from '../src/resources.js';
import { createApp } from '../src/app.js';
import { listEmployees, getEmployee } from '../src/services/employees.js';
import { listVacation } from '../src/services/vacation.js';

const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((x) => x.name);

test('005 upgrades a 001–004 database: old employees get hire_date NULL and 0 days/yr; data kept', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'punchclock-mig005-'));
  try {
    const file = path.join(dir, 'punchclock.db');
    const old = new DatabaseSync(file);
    old.exec('PRAGMA foreign_keys = ON');
    old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
    const prev = migrations().filter((m) => m.version < 5);
    assert.deepEqual(prev.map((m) => m.version), [1, 2, 3, 4]);
    for (const m of prev) {
      old.exec(m.sql);
      old.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, 'x');
    }
    old.exec(`INSERT INTO employees (id, employee_code, first_name, last_name, active, created_at, updated_at) VALUES
        (1, 'E1', 'Ann', 'Old', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        (2, 'E2', 'Bob', 'Gone', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO pto_entries (employee_id, kind, date, hours, created_at, updated_at) VALUES (1, 'add', '2026-01-01', 12.5, 't', 't')`);
    assert.equal(cols(old, 'employees').includes('hire_date'), false);
    old.close();

    const { ctx, close } = createApp({ dataDir: dir, now: () => new Date(2026, 11, 16, 9, 0) });
    try {
      const { db } = ctx;
      assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v, 5);
      assert.deepEqual(cols(db, 'employees').slice(-2), ['hire_date', 'vacation_days_per_year']);
      assert.deepEqual(cols(db, 'vacation_entries'), ['id', 'employee_id', 'kind', 'date', 'days', 'note', 'created_by', 'created_at', 'updated_at']);
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_vacation_emp_date'").get());
      assert.deepEqual(db.prepare('SELECT id, hire_date, vacation_days_per_year FROM employees ORDER BY id').all().map((r) => ({ ...r })), [
        { id: 1, hire_date: null, vacation_days_per_year: 0 }, { id: 2, hire_date: null, vacation_days_per_year: 0 },
      ]);
      const list = listEmployees(db, {}, '2026-12-16');
      assert.deepEqual(list.map((e) => [e.employee_code, e.hire_date, e.vacation_days_per_year, e.vacation_balance, e.pto_balance]),
        [['E2', null, 0, null, 0], ['E1', null, 0, null, 12.5]]);
      assert.equal(getEmployee(db, 1, '2026-12-16').vacation_balance, null);
      assert.deepEqual(listVacation(db, 1, '2026-12-16'), { year: null, next_year: null, entries: [] });
      // Constraints: kind CHECK, employee FK, days NOT NULL; new employee rows default to 0 days/yr
      assert.throws(() => db.exec("INSERT INTO vacation_entries (employee_id, kind, date, days, created_at, updated_at) VALUES (1, 'add', '2026-01-01', 1, 't', 't')"), /CHECK/);
      assert.throws(() => db.exec("INSERT INTO vacation_entries (employee_id, kind, date, days, created_at, updated_at) VALUES (9, 'use', '2026-01-01', 1, 't', 't')"), /FOREIGN KEY/);
      assert.throws(() => db.exec("INSERT INTO vacation_entries (employee_id, kind, date, created_at, updated_at) VALUES (1, 'use', '2026-01-01', 't', 't')"), /NOT NULL/);
      db.exec("INSERT INTO employees (id, first_name, last_name, created_at, updated_at) VALUES (3, 'c', 'd', 't', 't')");
      assert.equal(db.prepare('SELECT vacation_days_per_year AS v FROM employees WHERE id = 3').get().v, 0);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally {
      close();
    }
    // Reopening runs no migration twice
    const again = createApp({ dataDir: dir, now: () => new Date(2026, 11, 16, 9, 0) });
    assert.equal(again.ctx.db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, 5);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
