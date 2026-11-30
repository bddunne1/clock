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
- v2 "Night shift" redesign done (session 2): left sidebar (`aside#sidebar`, 3px --in bar on current page), tables with
  row rules (no cards), page titles in Big Shoulders, everything else Atkinson. `index.html` links /shared/tokens.css first.
- Layout: `js/router.js` (hash routes + auth/setup guard), `js/state.js`, `js/api.js` (fetch, friendly errors, 401 → #/login,
  `downloadCsv`), `js/ui.js` (h(), fill(), table, modal, askReason, toast, `csvLink`, `authFrame`, `badge(text, kind)`),
  `js/time.js`, `js/entry-actions.js`, `js/employee-form.js` ("Scan badge now": Enter or 150 ms idle), `js/views/*.js`.
- badge kinds: in / out / flag / alert / muted (dot + text). State colors only for meaning; overtime is bold, not amber.
- Table column classes: `num` (right, tabular), `text` (may wrap), `opt` (hidden under 1180 px: Source, Message), `actions`.
- Dashboard: "Who's in now" elapsed in display face (--in), "Needs review" rows with --out left rule; flagged list asks
  `entries?flagged=1` without dates (400 fallback removed in P2). Backup status in the right column.
- CSV links (`csvLink`) call GET /api/admin/me before downloading; 401 → #/login, no JSON saved as CSV.
- Login/setup reuse the kiosk split. Print: white paper, forced black. `--field-bg`: --panel on pages, --ink in modals.
- Employee form (P3): inactive employee + Active unticked → badge/PIN/scan/remove disabled, `.lock-hint` line
  "Reactivate this employee to give them a badge or PIN." (`INACTIVE_MSG`); ticking Active unlocks (one PATCH with
  active:true + pin is allowed). Locked fields are left out of the payload. 409 EMPLOYEE_INACTIVE → same message.
- Tests: `node admin/test/smoke.mjs [outDir]` (34 checks, stateful `test/mock-api.mjs`, shots → `admin/test/screenshots/`).
- `node admin/test/e2e-real.mjs [outDir]` (~40 checks): real server on a random port + temp data dir; setup,
  employees, kiosk punches, entries+audit, auto clock-out flag (waits for the minute tick), deactivate, timesheets/CSVs,
  settings, admins, backup, logout, expired session. Green at P3 (~3.5 min: auto clock-out cutoff set 2 min ahead
  since BUG-8 made it non-retroactive; kiosk punches moved after the cutoff; waits for midnight if <20 min away). Logout on 127.0.0.1 goes to `/` (kiosk).
- Use `fill(el, ...)` (not `replaceChildren`) for lists with null/arrays. Ideas: audit date filter; employee CSV import.
