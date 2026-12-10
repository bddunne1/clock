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
- 2026-12-10 merge (PTO onto practical-knuth) resolved: `npm test` 327 pass / 0 todo; `npm run test:exe` 21/21 (linux binary). Guards: hours.{payrules,pto,holidays}, api.{payrules,ot,holidays,reports,pto}, qa-*, qa3-pto, startupLog, cli.
- Exe: `npm run build:exe [-- --target linux-x64]`, `test:exe` (banner, statics, CLI, login, xlsx, CSV 404, SIGINT) on `dist/punchclock-server`; win = `dist/PunchClockServer.exe`. `build/` owned by backend (Node pinned in build/lib/node-dist.mjs; needs devDeps → `npm ci`).
- Entries: `src/main.js` → `cli/dispatch.js` (serve | --version | --help | reset-admin | db quick-check|backup-dir|admins); `cli/serve.js` banner via `lib/startupLog.js`, graceful shutdown 3 s. No top-level await in entry chain (CJS bundle). `src/resources.js` = only import.meta.url user.
- app.js createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}) → {app, ctx, close}; protectedDirs = code dirs + web.base + static roots.
- `lib/hours.js` applyPayRules(entries, rules|null) per clock-in date (rule 1 last clock-out rounding if no open entry; rule 2 lunch not Fri, > after_hours, gaps count, whole minutes, spills). summarize({rules, holidays, pto, threshold|null}) → day hours/punched_hours/lunch_deducted_minutes/clock_out_rounded/holiday_*/pto_hours, week+emp `pto`, paid_total = reg+OT+holiday+pto; PTO + holiday never in OT, PTO untouched by rules; `paidOut` Map. entry.hours = raw.
- reports.timesheet: fetch from start−1; lists overlapping-entry employees + inactive owed holiday pay + any (incl. inactive) with PTO use in range. Top-level rules, ot_enabled, ot_threshold (null when off); entries get paid_clock_out.
- Export: only `GET /export/timesheet.xlsx` (services/exportXlsx.js + lib/xlsx.js): totals `[Regular, Overtime,] Holiday, PTO, Total` (OT off: `Worked, Holiday, PTO, Total`); day cells = worked paid hours; Total row SUM formulas w/ cached values. CSV routes gone (404); lib/csv.js deleted.
- Settings: rounding_minutes obsolete (PATCH → 400). close_time/_friday, close_grace 0–120, lunch_minutes 0–120, lunch_after_hours 0–24, ot_enabled default false.
- PTO: services/pto.js (CRUD, INVALID_PTO+field, 409 PTO_WARNINGS unless confirm===true; order NEGATIVE_BALANCE, HOLIDAY, WORKED, SAME_DAY; no-op PATCH = no write/audit; 24 h/day use limit). Employee pto_balance via grouped LEFT JOIN (PTO_SIGNED_SQL), stripped from audit rows.
- Holidays: services/holidays.js (CRUD, DUPLICATE_HOLIDAY); holidayEligible/eligibleHolidays; kiosk status `holiday`. employees.deactivated_at set/cleared on active toggle.
- Limiters on monotonic clock (login reserve/commit/succeed; PIN success never resets). Kiosk: loopback allowed; unknown 4–6 digit badge retried as PIN.
- backup_dir validated on PATCH (absolute, exists, writable, outside app folders, realpath). Auto clock-out history replayed per entry (never retroactive, cap 24 h).
- Entries: strict ISO-8601, years 2000–2100, soft delete. Migrations 001–004. jobs: autoClockout, backup (VACUUM INTO), scheduler. Extras: CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
- Tests: helpers/tz.js first; helpers/server.js (fake clock+mono, X-Test-IP, RULES_OFF, dayCore — dayCore omits pto_hours/pay-rule fields); helpers/xlsx.js (readXlsx/rowValues; also build/smoke-exe.mjs). Defaults: OT off + pay rules on — tests wanting raw hours patch `{ ot_enabled: true, ...RULES_OFF }`.
- Out of scope: dist/ desktop zip + Setup.exe need `build:desktop` + `installer` after merge.
