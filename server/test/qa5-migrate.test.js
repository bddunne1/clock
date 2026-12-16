// QA round 5 — upgrade from a 0.1.5 database (migrations 001–004 + real-looking data) to 005_vacation, then use
// the upgraded install through HTTP: old admin logs in, old data/hours unchanged, new fields default, vacation works.
import './helpers/tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/lib/auth.js';
import { local } from './helpers/server.js';
import { readXlsx, rowValues } from './helpers/xlsx.js';

const MIG = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');

async function buildOldDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL'); // 0.1.5 ran in WAL mode
  db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const files = readdirSync(MIG).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort().filter((f) => Number(f.slice(0, 3)) <= 4);
  assert.deepEqual(files.map((f) => f.slice(0, 3)), ['001', '002', '003', '004']);
  for (const f of files) {
    db.exec(readFileSync(path.join(MIG, f), 'utf8'));
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(Number(f.slice(0, 3)), '2026-12-01T00:00:00.000Z');
  }
  const t = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
  const created = t(2026, 11, 1, 9);
  db.prepare('INSERT INTO admins (id, username, password_hash, created_at) VALUES (1, ?, ?, ?)').run('boss', await hashPassword('password123'), created);
  for (const [k, v] of [['pay_period_anchor', '2026-11-29'], ['ot_enabled', true], ['company_name', 'Old Co'], ['start_rule_enabled', false],
    ['close_time', '23:59'], ['close_time_friday', '23:59'], ['close_grace_minutes', 0], ['lunch_minutes', 0]]) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, JSON.stringify(v)); // settings rows are JSON
  }
  const emp = db.prepare(`INSERT INTO employees (id, employee_code, first_name, last_name, badge_id, active, deactivated_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  emp.run(1, 'E1', 'Ann', 'Old', '11112222', 1, null, created, created);
  emp.run(2, 'E2', 'Bob', 'Gone', null, 0, t(2026, 12, 5, 12), created, created);
  const ent = db.prepare(`INSERT INTO time_entries (employee_id, clock_in, clock_out, in_source, out_source, created_at, updated_at)
    VALUES (?, ?, ?, 'kiosk', ?, ?, ?)`);
  for (const d of [1, 2, 3, 4]) ent.run(1, t(2026, 12, d, 7), t(2026, 12, d, 18), 'kiosk', created, created); // 44 h
  ent.run(2, t(2026, 12, 1, 8), t(2026, 12, 1, 12), 'kiosk', created, created);
  ent.run(1, t(2026, 12, 15, 8), null, null, created, created); // open entry
  db.prepare(`INSERT INTO pto_entries (employee_id, kind, date, hours, note, created_by, created_at, updated_at) VALUES
    (1, 'add', '2026-11-30', 40, 'opening', 1, ?, ?), (1, 'use', '2026-12-05', 8, NULL, 1, ?, ?)`).run(created, created, created, created);
  db.prepare("INSERT INTO holidays (date, name, hours, created_at, updated_at) VALUES ('2026-12-25', 'Christmas', 8, ?, ?)").run(created, created);
  db.prepare(`INSERT INTO audit_log (ts, admin_id, action, entity, entity_id, after_json) VALUES (?, 1, 'employee.create', 'employee', 1, '{"id":1}')`).run(created);
  db.close();
}

test('qa5 migration: 0.1.5 database (001–004 + data, WAL) upgrades to 005 and works through the API', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'punchclock-qa5-mig-'));
  const clock = { t: local(2026, 12, 16, 9).getTime() };
  let close;
  let server;
  try {
    await buildOldDb(path.join(dir, 'punchclock.db'));
    server = createApp({ dataDir: dir, now: () => new Date(clock.t), mono: () => clock.t });
    ({ close } = server);
    const srv = await new Promise((r) => { const s = server.app.listen(0, '127.0.0.1', () => r(s)); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    let cookie = '';
    const req = async (method, url, body) => {
      const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const type = r.headers.get('content-type') || '';
      if (type.includes('spreadsheetml')) return { status: r.status, data: Buffer.from(await r.arrayBuffer()) };
      const raw = r.status === 204 ? '' : await r.text();
      return { status: r.status, data: type.includes('json') && raw ? JSON.parse(raw) : raw };
    };
    try {
      const { db } = server.ctx;
      assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version), [1, 2, 3, 4, 5]);
      assert.equal((await req('GET', '/api/setup/status')).data?.needs_setup ?? false, false);
      assert.equal((await req('POST', '/api/admin/login', { username: 'boss', password: 'password123' })).status, 200, 'old admin logs in');
      const emps = (await req('GET', '/api/admin/employees?active=all')).data.employees;
      assert.deepEqual(emps.map((e) => [e.employee_code, e.hire_date, e.vacation_days_per_year, e.vacation_balance, e.pto_balance, e.clocked_in]),
        [['E2', null, 0, null, 0, false], ['E1', null, 0, null, 32, true]]);
      // old hours unchanged; vacation fields 0
      const ts = (await req('GET', '/api/admin/reports/timesheet?start=2026-11-29&end=2026-12-12')).data;
      const a = ts.employees.find((e) => e.employee_code === 'E1');
      assert.deepEqual([a.regular, a.overtime, a.pto, a.vacation, a.paid_total], [40, 4, 8, 0, 52]);
      assert.ok(a.weeks[0].days.every((d) => d.vacation_hours === 0));
      assert.ok(ts.employees.find((e) => e.employee_code === 'E2'), 'inactive employee with punches in range');
      // new fields work on old rows
      const up = await req('PATCH', '/api/admin/employees/1', { hire_date: '2019-12-20', vacation_days_per_year: 10 });
      assert.deepEqual([up.status, up.data.employee.vacation_balance, up.data.employee.badge_id], [200, 10, '11112222']);
      const v = await req('POST', '/api/admin/employees/1/vacation', { kind: 'use', date: '2026-12-11', days: 1 });
      assert.equal(v.status, 201, JSON.stringify(v.data));
      assert.deepEqual(v.data.year, { start: '2025-12-20', end: '2026-12-19', allowance_days: 10, used_days: 1, adjust_days: 0, balance_days: 9 });
      const g = await req('POST', '/api/admin/employees/2/vacation', { kind: 'use', date: '2026-12-01', days: 0.5, confirm: true });
      assert.deepEqual([g.status, g.data.warnings.map((w) => w.code)], [201, ['NO_HIRE_DATE', 'WORKED']], 'inactive old employee');
      const x = readXlsx((await req('GET', '/api/admin/export/timesheet.xlsx?start=2026-12-06&end=2026-12-19')).data);
      assert.deepEqual(rowValues(x.cells, 4).slice(-6), ['Regular', 'Overtime', 'Holiday', 'PTO', 'Vacation', 'Total']);
      const audit = (await req('GET', '/api/admin/audit?limit=50')).data.items.map((i) => i.action);
      assert.deepEqual(audit.slice(0, 3), ['vacation.create', 'vacation.create', 'employee.update']);
      assert.equal(audit.at(-1), 'employee.create', 'old audit rows kept');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally {
      await new Promise((r) => srv.close(r));
    }
  } finally {
    close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
