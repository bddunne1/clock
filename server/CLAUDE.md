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
- P3 bug-fix done (BUG-1..8): `npm test` 176 pass / 0 todo. qa-* `todo` markers removed (regression guards). Extra guards: `test/api.p3.test.js`.
- Layout: `src/app.js` createApp({dataDir, now, clientIp, staticRoots, dbFile}) → {app, ctx, close}; `index.js` start + idempotent graceful shutdown on SIGINT (WinSW Ctrl+C)/SIGTERM/SIGBREAK/SIGHUP, 3 s force-close; `quiet.js` silences node:sqlite ExperimentalWarning.
- `lib/` pure: time, hours, settings, auth, ip, csv, rateLimit, staticGuard (404 for any `:`/`~` raw or decoded, /test/*, /admin/test/*, any CLAUDE.md, /shared except fonts/ and *.css; Windows-style normalization).
- Login limit: `FailureLimiter.reserve()` takes a slot synchronously before scrypt (blocked → 429), success `release()`s it; failures keep it. PIN limiter: success never resets failures.
- `services/` DB logic (employees, entries, punch, reports, admins, sessions, store=settings+audit); `routes/` thin (kiosk, setup, admin → adminData/adminReports/adminSystem).
- Employees: `active:false` forces pin_hmac+badge_id NULL; PATCH pin/badge on inactive (no active:true in same body) → 409 EMPLOYEE_INACTIVE. POST with active:false still keeps pin/badge (kiosk e2e-real relies on it).
- Entries: times compared via Date.parse; years outside 2000–2100 → 400 INVALID_RANGE; unparseable → BAD_REQUEST+field.
- Reports: timesheet flagged/open_entries count by clock-in date in range (= `entries`); punches.csv Date = date of rounded clock-in.
- Auto clock-out: settings PATCH of auto_clockout_time stores internal key `_auto_clockout_changed_at`; cutoff = first hm after max(clock_in, change) (future-dated change ignored). '_'-keys hidden from loadSettings/API (`getInternal`).
- `GET entries?flagged=1` with no from/to → all flagged non-deleted, newest first; any range → oldest first.
- Migrations: 001_init, 002_audit_admin_fk. `jobs/` autoClockout (every minute + startup), backup (VACUUM INTO, prune, catch-up), scheduler tick. `cli/reset-admin.js`.
- Tests: `test/helpers/tz.js` (import first), `helpers/server.js` (temp dir, fake clock, X-Test-IP). Sessions expire after 12 h fake time.
- Choices beyond contract: booleans in JSON; entry.hours + punches.csv use rounding; timesheet clips to range; extra errors CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
- Known: admin/test/e2e-real.mjs step 4 moves auto_clockout_time into the past expecting a close (now non-retroactive) → admin-ui must set a near-future time instead.
