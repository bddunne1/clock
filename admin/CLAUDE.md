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
- Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()` after render: [autofocus] field or #view, never while a
  modal is open or the view focused something), `js/state.js`, `js/api.js` (friendly errors, 401 → #/login, `downloadCsv`),
  `js/ui.js`, `js/time.js`, `js/entry-actions.js`, `js/employee-form.js` (scan: Enter/150 ms idle). admin.css is at 299 lines.
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`, Esc closes top), `modalOpen()`, askReason, confirmBox, toast,
  `csvLink`, `authFrame`, `badge(text, kind)`, `clip()`, `select()` (3rd tuple = option title), `nameCell()`, `switchControl()`.
- Long user text: `nameCell` → `.clamp` (tooltip, print unclamps); selects use `clip()`. No page/table h-scroll at 1366/1024 with
  100-char names. Table column classes: `num`, `text`, `opt` (hidden <1180 px), `actions`, `name`, `code`, `msg`; `tr.past`/`td.zero`.
- Holidays: `#/holidays`, year select (±2 yrs, `?year=`), add/edit modal (DUPLICATE_HOLIDAY → `#hol-err-date`, INVALID_HOLIDAY →
  `#hol-err-<field>`). Timesheets: regular/OT/total = worked; Holiday + "Paid total" (`paid_total`); `.ts-holidays` line; week grid
  `th.hol` + `.ts-hol-name`, `tr.ts-hol-row`. Employee modal shows `.deactivated-at` for inactive.
- Settings: 400 INVALID_SETTING `field` → inline `#err-<key>` (aria-invalid, focus, cleared on input). Announcement ≤200 + counter + preview.
- Overtime on/off (2026-12-02): `ot_enabled` switch (`label.switch`, role=switch) in settings; threshold field hidden and never sent
  while off; hints `.ot-only`/`.ot-off`. `state.otEnabled()` (missing key = on, old server). Timesheets use `data.ot_enabled !== false`:
  off → no Reg/OT sub-header, OT cols, meta line, wording. Exports + holidays help read settings state. Dashboard has no OT.
- Dashboard: flagged list `entries?flagged=1`. CSV links check /api/admin/me first. Inactive employee: badge/PIN locked (`.lock-hint`).
- Tests: `node admin/test/smoke.mjs [outDir]` (~95 checks; OT off by default, then switched on/off via settings UI; mock opts
  `otEnabled`, hook `S.forceSettingError`; seeds "Founders Day" in the last full period). `node admin/test/e2e-real.mjs [outDir]`
  (real server, ~4 min; holiday + payroll.csv with OT off, then OT on in settings and rechecks). QA: `TZ=America/Chicago node e2e/qa2-ui.e2e.mjs`.
