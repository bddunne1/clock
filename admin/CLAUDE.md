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
- P1 done: all views built and checked against the mock and against the real backend (session 1).
- Layout: `js/router.js` (hash routes + auth/setup guard), `js/state.js` (shared state, route params, cached settings),
  `js/api.js` (fetch, error-code → friendly text, 401 → #/login), `js/ui.js` (h(), fill(), table, modal, askReason, toast),
  `js/time.js` (local formatting, datetime-local ↔ UTC ISO), `js/entry-actions.js` (add/edit/delete/resolve + reason),
  `js/employee-form.js` (employee modal + "Scan badge now": Enter or 150 ms idle), `js/views/*.js` one per route.
- Added route `#/exports` (payroll CSV per period, punches CSV per range). Backup status/run is on the dashboard + settings.
- Edge kiosk mode has no back button: "← Back to kiosk" (href="/") in the header and on login/setup. Logout on localhost → "/".
- Use `fill(el, ...)`, not native `replaceChildren`, for lists that may contain null or arrays (native prints "null").
- Tests: `node admin/test/smoke.mjs [outDir]` runs Playwright against `test/mock-api.mjs` (stateful mock) and writes
  screenshots plus a print PDF (default `admin/test/screenshots/`, gitignored). The mock's timesheet math is simplified.
- Handles the P1 contract additions: CANNOT_DELETE_SELF, DUPLICATE_USERNAME, BACKUP_FAILED, no future times,
  anchor follows week_start_day, deactivating clears badge+PIN, audit `before`/`after` objects + `admin_username`.
- Ideas, not done: audit filter by date; employee CSV import.
