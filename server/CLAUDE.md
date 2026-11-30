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
- P1 done: all docs/API.md endpoints + SPEC business rules implemented; 85 tests pass (`npm test`).
- Layout: `src/app.js` createApp({dataDir, now, clientIp, staticRoots, dbFile}) → {app, ctx, close}; `index.js` (start + graceful SIGINT/SIGTERM/SIGBREAK); `quiet.js` silences node:sqlite ExperimentalWarning (import first, then dynamic-import sqlite users).
- `lib/` pure: time (local dates, DST-safe day math, rounding), hours (split/OT/summarize), settings (defaults+validatePatch), auth, ip, csv, rateLimit.
- `services/` DB logic (employees, entries, punch, reports, admins, sessions, store=settings+audit); `routes/` thin (kiosk, setup, admin → adminData/adminReports/adminSystem).
- `jobs/` autoClockout (idempotent, every minute + startup), backup (VACUUM INTO, prune, catch-up if missed), scheduler tick.
- `cli/reset-admin.js` (npm run reset-admin -- user pass): creates/resets admin, revokes sessions, audit admin.reset_cli.
- Tests: `test/helpers/tz.js` (import first; forces America/Chicago), `helpers/server.js` (temp dir, fake clock, X-Test-IP header). Sessions expire after 12 h of fake time — re-login after big clock jumps.
- Choices beyond contract: booleans in JSON; entry.hours + punches.csv use rounding; open entries excluded from totals; timesheet clips to range; week_start_day change auto-moves anchor; audit_log.admin_id ON DELETE SET NULL; extra errors CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
