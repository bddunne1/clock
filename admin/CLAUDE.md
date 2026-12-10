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
- v2 "Night shift" design (sidebar, row-rule tables, Big Shoulders titles). Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()` after render), `js/state.js`, `js/api.js` (friendly errors,
  401 → #/login, `downloadCsv`), `js/ui.js`, `js/time.js`, `js/entry-actions.js`, `js/employee-form.js` (scan: Enter/150 ms idle), `js/pto.js`.
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`, Esc closes top, focus returns, `wide`), `modalOpen()`, askReason,
  confirmBox, toast, `csvLink`, `authFrame`, `badge(text, kind)`, `clip()`, `select()` (3rd tuple = option title), `nameCell()`.
- Long user text: `nameCell` → `.clamp`; selects use `clip()`; modal title clamps 3 lines. No page/table h-scroll at 1366/1024 with
  100-char names. Table column classes: `num`, `text`, `opt` (hidden <1180 px, also in print), `actions`, `name`, `code`, `msg`.
  At <1180: employees PIN col and timesheet flags col (`.ts-flags`, redundant with the review alert) are `opt`. admin.css is at 299 lines.
- Holidays (P3.6): `#/holidays`, `views/holidays.js` (year select, modal, `#hol-err-<field>`). Settings: INVALID_SETTING → `#err-<key>`;
  announcement ≤200 + counter + preview. Employee form: inactive → badge/PIN locked.
- PTO (P3.7): `js/pto.js` `ptoSection(emp)` appended to the employee *edit* modal (modal wide; not on create); balance `.pto-balance`,
  "Record PTO used" (`.pto-use`, date today, 8 h, step 0.25) / "Add / remove hours" (`.pto-add`, text input: +80/-16/−16 only, commas etc. → "Use digits only"),
  entries table (Used/Added/Removed, signed hours, Edit/Delete confirmBox). 409 PTO_WARNINGS → `.pto-warnings` list + `.pto-save-anyway`
  (resend confirm:true); INVALID_PTO → `#pto-err-<field>`. Modal resolves truthy if PTO changed → list reloads. `fmtPto` = "36.5", "−4".
  Employees list "PTO left" (`td.pto-col`, `.pto-neg` = --alert).
- Timesheets: regular/OT/total = worked; summary Holiday + PTO + "Paid total" (`paid_total`, fallback total+holiday+pto); week grid
  Holiday/PTO/Paid cols, `tr.ts-hol-row`, `tr.ts-pto-row`, `th.hol`/`th.pto`; period line adds holiday + PTO. Exports note mentions PTO Hours.
- Tests: `node admin/test/smoke.mjs [outDir]` (99 checks; PTO in `test/smoke-pto.mjs` on a fresh mock; mock PTO in `test/mock-pto.mjs`:
  Garcia +80/−8 used in last full period, Johnson −4). `node admin/test/e2e-real.mjs` (~66 checks, real server, ~4 min; step 7b = PTO
  on Chen: +40, use today → HOLIDAY/WORKED warnings, use on yesterday/tomorrow, −50 → Save anyway, edit, delete, audit; step 8 checks
  timesheet + payroll.csv PTO Hours). QA: `TZ=America/Chicago node e2e/qa2-ui.e2e.mjs`.
