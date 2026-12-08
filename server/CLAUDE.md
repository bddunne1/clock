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
- Exe: `npm run build:exe [-- --target linux-x64]`, `npm run test:exe` (18 checks on the real linux binary `dist/punchclock-server`). Exe names: `dist/PunchClockServer.exe` (win) / `dist/punchclock-server`; `PunchClock.exe` is the desktop app (desktop/). `build/` owned by backend (see build/README.md; Node pinned in build/lib/node-dist.mjs).
- Entries: `src/main.js` = single dispatcher entry (exe + dev) → `cli/dispatch.js` main(argv, io): serve | --version | --help | reset-admin u p | db quick-check|backup-dir|admins <file> (`cli/dbtools.js`, readOnly; exit 1 on error, 2 on usage). `index.js` = serve only; `cli/serve.js` = listen + graceful shutdown (SIGINT/SIGTERM/SIGBREAK/SIGHUP, 3 s force). `cli/reset-admin.js` direct run still works.
- No top-level await anywhere in the entry chain (bundle is CJS); quiet.js first, then dynamic import of anything touching node:sqlite.
- `src/resources.js`: isSea (node:sea, guarded), appRoot (repo / exe folder), appVersion, defaultDataDir (env, else <root>/data), migrations(), webRoots(dataDir) (dev: repo folders; exe: extractWeb to <data>/app/<ver>-<hash>), webHash (shared with build). Only place that uses import.meta.url (build defines it as undefined).
- app.js: createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}); staticRoots default = webRoots (kiosk/admin/shared). ctx.appRoot = repo/exe folder; protectedDirs = repo code dirs (dev) + web.base + static roots.
- Pay rules + Excel (2026-12-02) done: `npm test` 272 pass (incl. startupLog). Guards: `test/hours.payrules.test.js` (worked examples, open, midnight, DST), `test/api.payrules.test.js` (settings, kiosk, xlsx structure), `api.{reports,ot,holidays}` + `qa-admin` xlsx rows. `helpers/xlsx.js` = test unzip/cell reader; `helpers/server.js` RULES_OFF (close 23:59, grace 0, lunch 0) for OT/holiday tests, dayCore(), xlsx → Buffer.
- `lib/hours.js applyPayRules(entries, rules|null)`: group by clock-in local date; rule 1 only if the day has no open entry and its last clock-out is on that date (clamped ≥ clock-in); rule 2 not Fri, worked > after_hours, gaps incl. gap before an open entry, deduction rounded to whole minutes, taken from clock-in date then spills to next date (midnight shifts). summarize({rules}) → day punched_hours/lunch_deducted_minutes/clock_out_rounded + `paidOut` Map (not serialized). hoursOnDate(entries, date, rules).
- reports.timesheet fetches from start−1 (whole clock-in day for rules); lists employees only if an entry overlaps the range. Top-level `rules`; entries get `paid_clock_out`. entry.hours = punched (raw) everywhere.
- Settings: rounding_minutes removed (OBSOLETE_KEYS deleted in initSettings; loadSettings returns only known keys → PATCH 400). close_time/close_time_friday HH:MM, close_grace_minutes 0–120, lunch_minutes 0–120, lunch_after_hours 0–24.
- Export: only `GET /export/timesheet.xlsx` (`services/exportXlsx.js` + `lib/xlsx.js`: inline strings, SUM formulas with cached values in Total row, styles 0.00/bold/thin borders, frozen B5, landscape fitToWidth). CSV code/routes removed (404). Verified with openpyxl + LibreOffice once.
- `ot_enabled` (default false): threshold null → no OT; top-level `ot_enabled`, `ot_threshold` null when off. xlsx totals Worked/Holiday/Total or Regular/Overtime/Holiday/Total.
- Holidays: `services/holidays.js` (CRUD, INVALID_HOLIDAY+field, 409 DUPLICATE_HOLIDAY, audit). summarize({holidays}) → day holiday_hours/holiday_name, week/emp `holiday`, `paid_total`; OT on worked paid hours only. Timesheet lists inactive employees owed holiday pay. Kiosk status `holiday`.
- employees.deactivated_at: set on active→false, cleared on reactivation, unchanged on repeat false.
- Layout: `src/app.js` createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}) → {app, ctx, close}. `index.js` graceful shutdown (SIGINT/SIGTERM/SIGBREAK/SIGHUP, 3 s force); startup banner from `lib/startupLog.js` (line 1 browsable kiosk/admin URLs, localhost for wildcard HOST, IPv6 bracketed; line 2 `listening on host:port` w/o http://; nothing parses it, tests/deploy poll /api/health). Listen callback ignores err (Express 5).
- `lib/` pure: time, hours, settings (strict numbers), auth, ip, xlsx, rateLimit, staticGuard (blocks *.db/-wal/-shm/-journal/.sqlite).
- Limiters on monotonic clock (`mono`). Login reserve()/commit()/succeed(); PIN limiter success never resets.
- Kiosk: 127.0.0.1/::1 always allowed; unknown 4–6 digit badge retried as PIN. hours_today = pay rules (rows from yesterday).
- backup_dir validated on PATCH when changed (absolute, exists, writable, outside app folders, realpath); runBackup refuses non-absolute.
- Auto clock-out: `_auto_clockout_changes` history replayed per entry by `entryCutoff` (never retroactive, cap 24 h).
- Entries: strict ISO-8601 + calendar check; years 2000–2100 else INVALID_RANGE. Soft delete everywhere.
- Migrations 001–003. jobs: autoClockout, backup (VACUUM INTO, prune, catch-up), scheduler. `cli/reset-admin.js`.
- Not done (out of my scope): `e2e/qa-xss.e2e.mjs` still fetches punches.csv; root package.json description says "payroll CSV export".
- MERGE 2026-12-08: startupLog banner must be ported into cli/serve.js (index.js now delegates to serve.js).
