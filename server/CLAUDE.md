# Backend agent — `server/` + root `package.json`

## Job
Build the Node/Express API exactly per `docs/API.md`, DB per `docs/SCHEMA.md`, rules per `docs/SPEC.md` (§Business rules, §Security, §Runtime layout).
Read only the doc sections you need for the current task.

## Rules
- Only edit `server/**`, root `package.json`, `.gitignore`. Never edit `docs/`, `kiosk/`, `admin/`, `deploy/`.
- Contract wrong or incomplete? Implement the most sensible version, and list it under "Contract proposals" in your final report. Don't silently diverge.
- Dependencies: `express` only unless truly needed (justify in report). No native modules. Use `node:sqlite`, `node:crypto`, `node:test`.
- ES modules (`"type":"module"`). Small files (<300 lines). Pure logic (hours/OT/rounding/period math) in `server/src/lib/` with no DB/HTTP imports so it's unit-testable.
- Time zone math: use local time via `Date` methods; tests set `TZ=America/Chicago` and cover DST transitions.
- Write unit tests for lib code and API tests (start app on random port, in-memory/temp DB) in `server/test/`.
- `npm test` must pass before you finish.

## Suggested layout
`src/index.js` (start) · `src/app.js` (express app factory `createApp({dataDir, now})` for tests) · `src/db/` (open, migrate, migrations/*.sql) · `src/routes/{kiosk,admin,setup}.js` · `src/lib/{time,hours,auth,settings}.js` · `src/jobs/{autoClockout,backup}.js` (scheduler checks every minute; inject clock for tests).

## Final report format (≤15 lines)
Done / files touched (dirs only) / test result line / contract proposals / open issues.

## Notes (agent-maintained, ≤20 lines — current state of server/)
- P3.7 PTO backend done: `npm test` 261 pass / 0 todo. Guards: `test/api.pto.test.js`, `test/hours.pto.test.js` (+ P3.6 `api.holidays`, `hours.holidays`). Root `e2e` script = qa-xss + qa2-ui.
- PTO: `services/pto.js` (list/create/update/delete, INVALID_PTO+field, 409 PTO_WARNINGS unless confirm===true; codes in order NEGATIVE_BALANCE, HOLIDAY, WORKED, SAME_DAY; PATCH kind change → 400 field kind (same kind OK); empty PATCH = no-op, no audit; PATCH: fields equal to current dropped (all equal → no write/audit, updated_at kept); HOLIDAY/WORKED/SAME_DAY only if date changes or hours increase; 24 h/day use limit excludes self; audit pto.create/update/delete). Employee `pto_balance` via one grouped LEFT JOIN in employees.js SELECT (PTO_SIGNED_SQL); stripped from employee audit rows. summarize({pto}) → day pto_hours, week/emp `pto`, paid_total incl pto, not in OT. Timesheet lists employees (inactive too) with PTO use in range. payroll.csv `PTO Hours` before Total.
- Holidays: `services/holidays.js` (CRUD, INVALID_HOLIDAY+field, 409 DUPLICATE_HOLIDAY, audit). `lib/hours.js` holidayEligible/eligibleHolidays; day holiday_hours (0)/holiday_name (null when not paid). Timesheet also lists inactive employees owed holiday pay. Kiosk status `holiday`.
- employees.deactivated_at: set on active→false (or POST active:false), cleared on reactivation, unchanged on repeat false.
- Layout: `src/app.js` createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}) → {app, ctx, close}; ctx.appRoot/protectedDirs for backup_dir checks. `index.js` graceful shutdown (SIGINT/SIGTERM/SIGBREAK/SIGHUP, 3 s force).
- `lib/` pure: time (nextLocalTime = first wall-clock occurrence, DST-aware), hours, settings (strict numbers: JSON number or digit string; OT int 1–168; company_name trimmed 1–80; announcement ≤200; isAbsoluteDir), auth, ip, csv, rateLimit, staticGuard (also blocks *.db/-wal/-shm/-journal/.sqlite).
- Limiters run on a monotonic clock (`mono`, default performance.now; with injected `now` → monotonicFrom(now); test helper passes a fake mono that only moves forward). Login: reserve() slot → commit() on failure, succeed() on success clears committed failures (in-flight slots stay). PIN limiter: success never resets.
- Kiosk: 127.0.0.1/::1 always allowed; unknown badge of 4–6 digits retried as PIN (source 'pin', WRONG_PIN counts toward lockout).
- backup_dir: validated on PATCH only when changed (lib type/absolute check + `jobs/backup.js checkBackupDir`: exists, dir, temp-file write, not app root nor inside kiosk/admin/shared/server/node_modules/static roots, realpath). Never resolved relative; runBackup refuses non-absolute stored values.
- Auto clock-out: history `_auto_clockout_changes` [{at,from,to}] (last 50; future-dated ignored), replayed per entry by `entryCutoff`: new time still ahead → it rules; already passed → min(old pending, next new occurrence); a cutoff due before a change still applies; cap 24 h after clock-in.
- Entries: strict ISO-8601 date-time regex + calendar check (no Feb 30/24:00) before Date.parse; years 2000–2100 else INVALID_RANGE.
- `services/` DB logic (employees, entries, punch, reports, admins, sessions, store); `routes/` thin. '_'-keys hidden from loadSettings/API (`getInternal`).
- Employees: `active:false` nulls pin_hmac+badge_id; PATCH pin/badge on inactive → 409 EMPLOYEE_INACTIVE.
- Reports: timesheet flagged/open count by clock-in date in range; punches.csv Date = rounded clock-in date. `GET entries?flagged=1` w/o range → all flagged newest first.
- Migrations 001_init, 002_audit_admin_fk, 003_holidays (backfill deactivated_at), 004_pto. jobs: autoClockout (every minute + startup), backup (VACUUM INTO, prune, catch-up), scheduler. `cli/reset-admin.js`.
- Tests: `helpers/tz.js` first, `helpers/server.js` (temp dir, fake clock + fake mono, X-Test-IP). Sessions expire after 12 h fake time.
- Extras beyond contract: booleans in JSON; entry.hours + punches.csv rounded; errors CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
