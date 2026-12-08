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
- v2 "Night shift": `aside#sidebar` in `#app`, tables with row rules. Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()`), `js/state.js`, `js/api.js` (friendly errors, 401 → #/login,
  `downloadFile`: GET /admin/me, then fetch as blob, filename from Content-Disposition), `js/ui.js`, `js/time.js`, `js/pay-rules.js`
  (rulesLine, dayNotes, graceExample), `js/entry-actions.js`, `js/employee-form.js` (scan: Enter/150 ms idle). admin.css 295 lines (near cap: merge one-liners).
- Large screens (12-08): `.view` has no max-width (side padding clamp(48px, 4%, 96px)). Whole UI scales via `body { zoom: var(--z) }`, --z steps
  1.05→1.6 from 1560 px wide (each step also needs a min height), screen only. Under zoom vh is multiplied: use `calc(100vh / var(--z))`.
  Settings/Export `.form-section` = container `formsec`; ≥1100 px: settings fields in 2 columns (switch/textarea/backup span), export 2 cols.
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`), askReason, confirmBox, toast, `downloadLink`, `authFrame`, `badge`,
  `clip()`, `select()`, `nameCell()`, `switchControl()`. Long names: `.clamp`; no h-scroll at 1024–2560.
- Pay rules + Excel (2026-12-02): NO CSV anywhere, no rounding. Settings group "Pay rules" (close_time, close_time_friday,
  close_grace_minutes + live `.grace-example`, lunch_minutes, lunch_after_hours hidden/not sent while lunch = 0). Exports = one
  card `.export-xlsx` (current period default) → timesheet.xlsx. Timesheets: "Download Excel" link, `.ts-rules` meta line,
  `tr.ts-adj-row` with `.ts-adj.adj-out` ("out 4:55 → 4:50") / `.adj-lunch` ("−10 min lunch"), day cell title "Punched x h, paid y h",
  punches show `.ts-paid` (paid_clock_out). Entries page total says "as punched" (entry.hours = raw).
- Holidays: `#/holidays`, year select, modal (inline `#hol-err-<field>`); timesheets Holiday + "Paid total". Settings: 400 `field` → `#err-<key>`.
- Overtime: `ot_enabled` switch; threshold hidden/not sent while off; `.ot-only`/`.ot-off` hints. Announcement ≤200 + counter + preview.
- Tests: `node admin/test/smoke.mjs [outDir]` (~170 checks; harness `smoke-lib.mjs`, parts `smoke-holidays.mjs`, `smoke-pay.mjs`, `smoke-scale.mjs` (1024–2560);
  mock `mock-api.mjs` at 299 lines, simplified pay rules, xlsx stub, hook `S.forceSettingError`). Fixed fake clock: smoke-lib
  `NOW`/`TODAY` (Thu 2026-12-03 15:00) → `createMock({ now })` + `ctx.clock.install`; never use real `new Date()` in smoke checks.
  `.ts-adj` notes wrap (white-space normal) so the daily grid fits at 1024. `node admin/test/e2e-real.mjs [outDir]`
  (real server ~4 min; harness + steps 10–12 in `e2e-lib.mjs`; pay rules math, xlsx headers/filename, CSV 404). QA: `e2e/qa2-ui.e2e.mjs`.
