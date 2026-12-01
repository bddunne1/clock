# Admin UI agent — `admin/`

## Job
Build the manager web app per `docs/SPEC.md` §Admin, using `docs/API.md` (all non-kiosk endpoints). Served at `/admin/` by the backend.

## Rules
- Visual design: follow `docs/DESIGN.md` (v2 "Night shift"). Link `/shared/tokens.css` first; never redefine its values. Fonts are in `shared/fonts` (offline). `shared/` is orchestrator-owned: propose token changes in your report.
- Only edit `admin/**`. Plain HTML/CSS/ES modules, no frameworks, no build step, no CDN (offline LAN). Single-page app with hash routing (`#/dashboard`, `#/employees`, `#/entries`, `#/timesheets`, `#/settings`, `#/audit`, `#/admins`, `#/login`, `#/setup`).
- Files: `index.html`, `admin.css`, `js/api.js` (fetch wrapper; 401 → `#/login`), `js/router.js`, `js/views/<view>.js` one per screen, `js/ui.js` (table, modal, toast, form helpers). Keep each file <300 lines.
- Every mutating entry action asks for a reason (modal). Display times in local time; send UTC ISO.
- "Scan badge now" field: focused input captures wedge reader output (Enter-terminated or 150 ms idle).
- Timesheet view printable (`@media print`), export buttons link to CSV endpoints.
- Desktop-first (1366+ wide) but usable at 1024.
- Testing without backend: Playwright with `page.route('/api/**')` mocks; screenshot each view at deviceScaleFactor 1 and check them.

## Final report format (≤15 lines)
Done / views checked / contract proposals / open issues.

## Notes (agent-maintained, ≤20 lines — current state of admin/)
- v2 "Night shift" design: sidebar (`aside#sidebar` inside `#app`, 3px --in bar), tables with row rules, titles in Big Shoulders.
- Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()` after render: [autofocus] field or #view, never
  while a modal is open or when the view already focused something), `js/state.js`, `js/api.js` (friendly errors, 401 →
  #/login, `downloadCsv`), `js/ui.js`, `js/time.js`, `js/entry-actions.js`, `js/employee-form.js` (scan: Enter/150 ms idle).
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`, Esc closes top, focus returns), `modalOpen()`, askReason,
  confirmBox, toast, `csvLink`, `authFrame`, `badge(text, kind)`, `clip()`, `select()` (3rd tuple = option title), `nameCell()`.
- Long user text: `nameCell` → `.clamp` (2 lines/`.clamp-1`, tooltip, print unclamps); selects use `clip()`; modal title clamps 3 lines.
  No page/table h-scroll at 1366/1024 with 100-char names (dashboard, employees, entries, timesheets, exports, audit, holidays).
- Table column classes: `num`, `text` (wraps), `opt` (hidden <1180 px), `actions`, `name`, `code`, `msg`; `tr.past`/`td.zero` muted.
- Holidays (P3.6): `#/holidays` (nav under Settings), `views/holidays.js`: year select (±2 yrs, `?year=`), table, add/edit modal
  (date, name ≤60, hours default 8 step 0.25; DUPLICATE_HOLIDAY → `#hol-err-date`, INVALID_HOLIDAY → `#hol-err-<field>`), confirmBox delete.
  Timesheets: regular/OT/total = worked; summary adds Holiday + "Paid total" (`paid_total`, fallback total+holiday); `.ts-holidays`
  line; week grid: `th.hol` + `.ts-hol-name` (name from day.holiday_name or data.holidays), `tr.ts-hol-row`, Holiday/Paid cols.
  Exports mention Holiday Hours; employee modal shows `.deactivated-at` for inactive; list "Inactive" badge title has the date.
- Settings: announcement ≤200 + live counter + kiosk preview (3-line clamp). 400 INVALID_SETTING `field` → inline `#err-<key>`
  (aria-invalid, focus, cleared on input). OT threshold step 1, 1–168.
- Dashboard: flagged list `entries?flagged=1`. CSV links check /api/admin/me first. Employee form: inactive + Active unticked → badge/PIN locked with `.lock-hint` (`INACTIVE_MSG`); 409 EMPLOYEE_INACTIVE same msg.
- Tests: `node admin/test/smoke.mjs [outDir]` (~76 checks incl. holidays CRUD/errors, timesheet holiday cols + print; mock
  `test/mock-api.mjs` seeds "Founders Day" on a weekday of the last full period). `node admin/test/e2e-real.mjs [outDir]` (46 checks,
  real server, ~4 min; adds a 7.5 h holiday today, checks timesheet + payroll.csv). QA: `TZ=America/Chicago node e2e/qa2-ui.e2e.mjs`.
