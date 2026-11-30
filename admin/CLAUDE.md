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
- ui.js: h(), fill(), table, modal (stack; focus trap Tab/Shift+Tab; `#app.inert` + lower modals inert; Esc only closes the
  top one; focus returns), `modalOpen()`, askReason, toast, `csvLink`, `authFrame`, `badge(text, kind)`,
  `clip(text, 40)`, `select()` (labels >48 chars clipped; 3rd tuple item = full-text option title), `nameCell(text, {lines, tag, attrs})`.
- Long user text (P3 R2): name/code/message cells use `nameCell` → `.clamp` (wraps anywhere, 2 lines or `.clamp-1`, ellipsis,
  title tooltip, 12ch–34ch; print unclamps). Employee selects use `clip(fullName(e))`. Modal title clamps at 3 lines, × is flex:none.
  `td.text` + audit diff `li` wrap anywhere (global `li` is break-word: it must not win inside cells). Audit "Who" = `nameCell` 1 line.
  Verified no page/table h-scroll at 1366/1024 with 100-char names (dashboard, employees, entries, timesheets, exports, audit).
- Table column classes: `num`, `text` (wraps), `opt` (hidden <1180 px), `actions`, `name`, `code`, `msg`. Ideas: audit date filter; CSV import.
- Settings: announcement maxlength 200 (server limit) + live `n / 200` counter + "Kiosk preview" (3-line clamp, 30em ≈ kiosk
  line length at 1366×768) + "Too long for the kiosk" note. Field errors (400 INVALID_SETTING with `field`, e.g. backup_dir)
  show inline `#err-<key>` + aria-invalid + focus; cleared on input. OT threshold input: step 1, min 1, max 168 (whole hours).
- Dashboard: flagged list `entries?flagged=1` (no dates). CSV links check GET /api/admin/me first.
  Employee form: inactive + Active unticked → badge/PIN locked with `.lock-hint` (`INACTIVE_MSG`); 409 EMPLOYEE_INACTIVE same msg.
- Tests: `node admin/test/smoke.mjs [outDir]` (54 checks incl. focus trap/inert, login focus, counter/preview, backup_dir
  inline error, long names @1366/1024; mock `test/mock-api.mjs`). `node admin/test/e2e-real.mjs [outDir]` (~40 checks, real
  server, ~3.5 min, waits for a minute tick; waits for midnight if <20 min away). QA: `TZ=America/Chicago node e2e/qa2-ui.e2e.mjs`.
