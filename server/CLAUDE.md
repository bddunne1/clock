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
- `npm test` 265 pass (Node 22 + 24). Exe: `npm run build:exe [-- --target linux-x64]`, `npm run test:exe` (18 checks on the real linux binary `dist/punchclock-server`). Exe names: `dist/PunchClockServer.exe` (win) / `dist/punchclock-server`; `PunchClock.exe` is the desktop app (desktop/). `build/` owned by backend (see build/README.md; Node pinned in build/lib/node-dist.mjs).
- Entries: `src/main.js` = single dispatcher entry (exe + dev) → `cli/dispatch.js` main(argv, io): serve | --version | --help | reset-admin u p | db quick-check|backup-dir|admins <file> (`cli/dbtools.js`, readOnly; exit 1 on error, 2 on usage). `index.js` = serve only; `cli/serve.js` = listen + graceful shutdown (SIGINT/SIGTERM/SIGBREAK/SIGHUP, 3 s force). `cli/reset-admin.js` direct run still works.
- No top-level await anywhere in the entry chain (bundle is CJS); quiet.js first, then dynamic import of anything touching node:sqlite.
- `src/resources.js`: isSea (node:sea, guarded), appRoot (repo / exe folder), appVersion, defaultDataDir (env, else <root>/data), migrations(), webRoots(dataDir) (dev: repo folders; exe: extractWeb to <data>/app/<ver>-<hash>), webHash (shared with build). Only place that uses import.meta.url (build defines it as undefined).
- app.js: createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}); staticRoots default = webRoots (kiosk/admin/shared). ctx.appRoot = repo/exe folder; protectedDirs = repo code dirs (dev) + web.base + static roots.
- Holidays: `services/holidays.js` CRUD/audit; `lib/hours.js` holidayEligible/summarize({holidays}) → holiday_hours, paid_total; OT on worked hours only. Timesheet lists inactive employees owed holiday pay. Kiosk status `holiday`.
- employees.deactivated_at: set on active→false, cleared on reactivation. `active:false` nulls pin_hmac+badge_id; PATCH pin/badge on inactive → 409 EMPLOYEE_INACTIVE.
- `lib/` pure: time (nextLocalTime DST-aware), hours, settings (strict numbers; OT int 1–168; company_name 1–80; announcement ≤200; isAbsoluteDir), auth, ip, csv, rateLimit, staticGuard (also *.db/-wal/-shm/-journal/.sqlite).
- Limiters on monotonic clock (`mono`). Login: reserve() → commit() on failure, succeed() clears. PIN limiter: success never resets. Kiosk: loopback always allowed; unknown 4–6 digit badge retried as PIN.
- backup_dir: validated on PATCH when changed (`jobs/backup.js checkBackupDir`: exists, dir, write probe, not app root, not inside protectedDirs, realpath). runBackup refuses non-absolute values.
- Auto clock-out: `_auto_clockout_changes` history replayed per entry by `entryCutoff`; earliest of old/new cutoff after clock-in; cap 24 h.
- Entries: strict ISO-8601 + calendar check; years 2000–2100 else INVALID_RANGE. Reports: flagged/open by clock-in date; punches.csv Date = rounded clock-in date.
- `services/` DB logic; `routes/` thin. '_'-keys hidden (`getInternal`). Migrations 001–003. jobs: autoClockout, backup (VACUUM INTO, prune, catch-up), scheduler.
- Tests: `helpers/tz.js` first, `helpers/server.js` (temp dir, fake clock + mono, X-Test-IP); sessions expire after 12 h fake time. New: `resources.test.js`, `cli.test.js`.
- Extras beyond contract: booleans in JSON; entry.hours rounded; errors CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
