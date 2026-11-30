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
- P1 done; P2 backlog done: 103 tests pass (`npm test` = server tests + `kiosk/test/*.test.mjs`); `npm run test:ui` = kiosk e2e-mock + admin smoke (Playwright, mocks).
- Layout: `src/app.js` createApp({dataDir, now, clientIp, staticRoots, dbFile}) → {app, ctx, close}; `index.js` start + idempotent graceful shutdown on SIGINT (WinSW Ctrl+C)/SIGTERM/SIGBREAK/SIGHUP, 3 s force-close; `quiet.js` silences node:sqlite ExperimentalWarning.
- `lib/` pure: time, hours, settings, auth, ip, csv, rateLimit, staticGuard (blocks /test/*, /admin/test/*, any CLAUDE.md, /shared except fonts/ and *.css; Windows-style normalization: case, %-encoding, `\`, trailing dots/spaces).
- `services/` DB logic (employees, entries, punch, reports, admins, sessions, store=settings+audit); `routes/` thin (kiosk, setup, admin → adminData/adminReports/adminSystem).
- Deactivation (`active:false`) forces pin_hmac+badge_id NULL in the same UPDATE/audit row (ignores pin/badge sent with it); re-activation leaves them empty.
- `GET entries?flagged=1` with no from/to → all flagged non-deleted, newest first; any range → oldest first (from/to always optional).
- Migrations: 001_init, 002_audit_admin_fk (rebuilds audit_log with admin_id ON DELETE SET NULL, keeps ids/rows; defensive, 001 already had it). Test: `db.migrate.test.js`.
- `jobs/` autoClockout (idempotent, every minute + startup), backup (VACUUM INTO, prune, catch-up), scheduler tick.
- `cli/reset-admin.js` (npm run reset-admin -- user pass).
- Tests: `test/helpers/tz.js` (import first), `helpers/server.js` (temp dir, fake clock, X-Test-IP). Sessions expire after 12 h fake time. P2 tests: api.p2, api.static, db.migrate.
- Choices beyond contract: booleans in JSON; entry.hours + punches.csv use rounding; open entries excluded from totals; timesheet clips to range; week_start_day change auto-moves anchor; extra errors CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
