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
- Exe: `npm run build:exe [-- --target linux-x64]`, `npm run test:exe` (21 checks on the real linux binary `dist/punchclock-server`: banner, statics, CLI, login, xlsx export, CSV 404, SIGINT). `dist/PunchClockServer.exe` (win) / `dist/punchclock-server`; `PunchClock.exe` = desktop app (desktop/). `build/` owned by backend (build/README.md; Node pinned in build/lib/node-dist.mjs).
- Entries: `src/main.js` = dispatcher (exe + dev) → `cli/dispatch.js` main(argv, io): serve | --version | --help | reset-admin u p | db quick-check|backup-dir|admins <file> (`cli/dbtools.js`, readOnly; exit 1 error, 2 usage). `index.js` = serve only. No top-level await in the entry chain (bundle is CJS); quiet.js first, then dynamic imports.
- `cli/serve.js`: HOST trimmed (default 0.0.0.0), PORT 8080; banner from `lib/startupLog.js` (line 1 kiosk/admin URLs, localhost for wildcard, IPv6 bracketed; line 2 `listening on host:port`, no http://; nothing parses it, deploy polls /api/health); listen callback returns on err (Express 5), 'error' handler exits 1; graceful shutdown SIGINT/SIGTERM/SIGBREAK/SIGHUP, 3 s force.
- `src/resources.js`: isSea, appRoot (repo / exe folder), appVersion, defaultDataDir, migrations(), webRoots(dataDir) (exe: extract to <data>/app/<ver>-<hash>), webHash. Only place using import.meta.url.
- app.js: createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}) → {app, ctx, close}; protectedDirs = repo code dirs (dev) + web.base + static roots.
- `lib/hours.js applyPayRules(entries, rules|null)`: per clock-in local date; rule 1 (last clock-out rounding) only if no open entry and last out on that date; rule 2 lunch not Fri, worked > after_hours, gaps count, whole minutes, spills to next date. summarize({rules, holidays}) → day punched_hours/lunch_deducted_minutes/clock_out_rounded/holiday_hours + `paidOut` Map. entry.hours = punched (raw).
- reports.timesheet fetches from start−1; lists employees with overlapping entries (+ inactive owed holiday pay). Top-level `rules`, `ot_enabled`, `ot_threshold` (null when off); entries get `paid_clock_out`.
- Settings: rounding_minutes removed (OBSOLETE_KEYS deleted; unknown keys → PATCH 400). close_time/_friday HH:MM, close_grace 0–120, lunch_minutes 0–120, lunch_after_hours 0–24. `ot_enabled` default false.
- Export: only `GET /export/timesheet.xlsx` (`services/exportXlsx.js` + `lib/xlsx.js`, SUM formulas w/ cached values, frozen B5, landscape). CSV routes removed (404).
- Holidays: `services/holidays.js` (CRUD, INVALID_HOLIDAY+field, 409 DUPLICATE_HOLIDAY, audit); OT on worked paid hours only; kiosk status `holiday`.
- Tests: `npm test` 302 pass. Guards: hours.payrules, api.payrules, api.{reports,ot,holidays}, qa-*, startupLog, cli. Helpers: `helpers/xlsx.js` (unzip/cells, also used by build/smoke-exe.mjs), `helpers/server.js` RULES_OFF, dayCore().
- `lib/` pure: time, hours, settings, auth, ip, xlsx, rateLimit, staticGuard (blocks *.db/-wal/-shm/-journal/.sqlite), startupLog.
- Limiters on monotonic clock. Login reserve()/commit()/succeed(); PIN limiter success never resets. Kiosk: loopback always allowed; unknown 4–6 digit badge retried as PIN.
- backup_dir validated on PATCH (absolute, exists, writable, outside app folders, realpath). Auto clock-out history replayed per entry (never retroactive, cap 24 h).
- Entries: strict ISO-8601, years 2000–2100. Soft delete. employees.deactivated_at set/cleared on active toggle. Migrations 001–003.
- Out of my scope: `e2e/qa-xss.e2e.mjs` still fetches punches.csv; root package.json description says "payroll CSV export".
- 2026-12-08: dist/PunchClockServer.exe rebuilt after merge; desktop zip + Setup.exe in dist/ are older (need `build:desktop` + `installer`).
