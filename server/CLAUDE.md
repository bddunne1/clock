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
- 2026-12-21: Friday lunch rule (lunch_after_hours_friday, default 7): `npm test` 435 pass. e2e: kiosk, admin, qa-xss, qa2-ui, qa3-pto, qa5-vacation, qa5-print pass; qa4-start fails only when real today−3 is a Friday (Mondays; pre-existing, its Ann day assumes 17:00 close). Guards: hours.fridaylunch, api.fridaylunch, hours.endofday, api.endofday, vacation.lib, hours.{vacation,payrules,startrule,pto,holidays}, api.{vacation,payrules,startrule,ot,holidays,reports,pto}, db.migrate005, qa-*, qa3-pto, cli. test:exe last 21/21 on 12-10.
- Exe: `npm run build:exe [-- --target linux-x64]`, `test:exe` (banner, statics, CLI, login, xlsx, CSV 404, SIGINT) on `dist/punchclock-server`; win = `dist/PunchClockServer.exe`. `build/` owned by backend (Node pinned in build/lib/node-dist.mjs; needs devDeps → `npm ci`).
- Entries: `src/main.js` → `cli/dispatch.js` (serve | --version | --help | reset-admin | db quick-check|backup-dir|admins); `cli/serve.js` banner via `lib/startupLog.js`, graceful shutdown 3 s. No top-level await in entry chain (CJS bundle). `src/resources.js` = only import.meta.url user.
- app.js createApp({dataDir, now, mono, clientIp, staticRoots, dbFile}) → {app, ctx, close}; protectedDirs = code dirs + web.base + static roots.
- `lib/hours.js` applyPayRules(entries, rules|null) per clock-in date: rule 0 startOfDayTarget (first entry, open or closed; minute-truncated m: m<E→E early, E..E+G unchanged, ≤O→O open, ≤O+W→O+W late (8:31–8:40:59 → 8:40; none when W is 0); clamp ≤ clock-out, kind kept; only if rules.start_rule_enabled===true), rule 1 endOfDayTarget if no open entry: only [close−grace, close) → close−grace (grace 0 = off), clamped to PAID clock-in; ≥ close and earlier = as punched; rule 2 lunch every day, > lunchThreshold (Fri clock-in date: lunch_after_hours_friday, else lunch_after_hours; missing key → no Friday lunch) on paid worked, gaps = punched, whole minutes, spills. summarize → day hours/punched_hours/lunch_deducted_minutes/clock_in_rounded/clock_out_rounded/holiday_*/pto_hours/vacation_hours; `paidOut`/`paidIn` Maps. entry.hours = raw.
- reports.timesheet: fetch from start−1; lists overlapping-entry employees + inactive owed holiday pay + any (incl. inactive) with PTO or vacation use in range. Top-level rules, ot_enabled, ot_threshold (null when off); entries get paid_clock_in + paid_clock_out. payRules(s) = 11 keys (6 end-of-day/lunch + 5 start-of-day).
- Export: only `GET /export/timesheet.xlsx` (services/exportXlsx.js + lib/xlsx.js): totals `[Regular, Overtime,] Holiday, PTO, Vacation, Total` (OT off: `Worked, Holiday, PTO, Vacation, Total`); day cells = worked paid hours; Total row SUM formulas w/ cached values. CSV routes gone (404); lib/csv.js deleted.
- Settings: OBSOLETE_KEYS rounding_minutes + late_penalty_minutes (PATCH → 400 INVALID_SETTING, not returned, row deleted by initSettings at startup). close_time/_friday, close_grace 0–120, lunch_minutes 0–120, lunch_after_hours + lunch_after_hours_friday 0–24, ot_enabled default false. Start rule: start_rule_enabled bool, early_start_time/open_time HH:MM, early_start_grace/late_window_minutes 0–120; cross-check E+G<O on merged values only when the PATCH has E, G or O (field = first of those in list order). Missing rows → defaults (loadSettings + initSettings).
- PTO: services/pto.js (CRUD, INVALID_PTO+field, 409 PTO_WARNINGS unless confirm===true; order NEGATIVE_BALANCE, HOLIDAY, WORKED, SAME_DAY; no-op PATCH = no write/audit; 24 h/day use limit). Employee pto_balance via grouped LEFT JOIN (PTO_SIGNED_SQL), stripped from audit rows.
- Vacation (days; 005): pure year math `lib/vacation.js` (anniversary, Feb 29→Feb 28, vacationYearOf/yearSummary/vacationBalance, 8 h/day). services/vacation.js mirrors pto.js: INVALID_VACATION+field, 409 VACATION_WARNINGS order NO_HIRE_DATE, BEFORE_HIRE, OVER_ALLOWANCE (year of row date, only if change lowers it and <0), HOLIDAY, WORKED, SAME_DAY, PTO_SAME_DAY; on PATCH all but OVER_ALLOWANCE only when date changes or days increase; 1 use day/date. Employee hire_date/vacation_days_per_year (BAD_REQUEST+field) + vacation_balance (derived, not audited) computed with `today` = ymd(ctx.now()) passed from routes (getEmployee/listEmployees default to real clock).
- Holidays: services/holidays.js (CRUD, DUPLICATE_HOLIDAY); holidayEligible/eligibleHolidays; kiosk status `holiday`. employees.deactivated_at set/cleared on active toggle.
- Limiters on monotonic clock (login reserve/commit/succeed; PIN success never resets). Kiosk: loopback allowed; unknown 4–6 digit badge retried as PIN.
- backup_dir validated on PATCH (absolute, exists, writable, outside app folders, realpath). Auto clock-out history replayed per entry (never retroactive, cap 24 h).
- Entries: strict ISO-8601, years 2000–2100, soft delete. Migrations 001–005. jobs: autoClockout, backup (VACUUM INTO), scheduler. Extras: CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED(500).
- Tests: helpers/tz.js first; helpers/server.js (fake clock+mono, X-Test-IP, RULES_OFF, dayCore — dayCore omits pto_hours/pay-rule fields); helpers/xlsx.js (readXlsx/rowValues; also build/smoke-exe.mjs). Hand-built RULES objects in tests must include lunch_after_hours_friday. Defaults: OT off + pay rules on (incl. start rule) — tests wanting raw hours patch `{ ot_enabled: true, ...RULES_OFF }` (RULES_OFF also sets start_rule_enabled:false).
- Out of scope: dist/ desktop zip + Setup.exe need `build:desktop` + `installer` after merge.
