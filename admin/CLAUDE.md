# Admin UI agent — `admin/`

## Job
Build the manager web app per `docs/SPEC.md` §Admin, using `docs/API.md` (all non-kiosk endpoints). Served at `/admin/` by the backend.

## Rules
- Visual design: follow `docs/DESIGN.md` (v2 "Night shift"). Link `/shared/tokens.css` first; never redefine its values. Fonts are in `shared/fonts` (offline). `shared/` is orchestrator-owned: propose token changes in your report.
- Only edit `admin/**`. Plain HTML/CSS/ES modules, no frameworks, no build step, no CDN (offline LAN). Single-page app with hash routing (`#/dashboard`, `#/employees`, `#/entries`, `#/timesheets`, `#/settings`, `#/audit`, `#/admins`, `#/login`, `#/setup`).
- Files: `index.html`, `admin.css`, `js/api.js` (fetch wrapper; 401 → `#/login`), `js/router.js`, `js/views/<view>.js` one per screen, `js/ui.js` (table, modal, toast, form helpers). Keep each file <300 lines.
- Every mutating entry action asks for a reason (modal). Display times in local time; send UTC ISO.
- "Scan badge now" field: focused input captures wedge reader output (Enter-terminated or 150 ms idle).
- Timesheet view printable (`@media print`), export button downloads the Excel timesheet (`timesheet.xlsx`); no CSV.
- Desktop-first (1366+ wide) but usable at 1024.
- Testing without backend: Playwright with `page.route('/api/**')` mocks; screenshot each view at deviceScaleFactor 1 and check them.

## Final report format (≤15 lines)
Done / views checked / contract proposals / open issues.

## Notes (agent-maintained, ≤20 lines — current state of admin/)
- 2026-12-10: PTO branch merged onto practical-knuth (OT switch, pay rules, Excel, full width). NO CSV anywhere;
- Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()`), `js/state.js` (`otEnabled()`), `js/api.js` (friendly errors, 401 → #/login, `downloadFile`: GET /admin/me,
  then blob, filename from Content-Disposition), `js/ui.js`, `js/time.js`, `js/pay-rules.js` (rulesLine, dayAdjustments, weekAdjSummary, graceExample; pure), `js/entry-actions.js`, `js/employee-form.js`, `js/pto.js`.
- admin.css is at 299 lines (cap): merge one-liners before adding. `.opt` cols hidden <1180 px (employees PIN, timesheet flags `.ts-flags`).
- Large screens: `.view` no max-width; `body { zoom: var(--z) }` steps 1.05→1.6 from 1560 px (screen only); use `calc(100vh / var(--z))`. `.form-section` = container `formsec` (2 cols ≥1100).
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`, `wide`), askReason, confirmBox, toast, `downloadLink`, `badge`, `clip()`, `select()`, `nameCell()`, `switchControl()`.
- Overtime: `ot_enabled` switch; off → no OT columns/labels/hints anywhere (timesheets, print, exports, holidays, PTO form hint).
- Pay rules: settings group; timesheet `.ts-rules`; `tr.ts-adj-row` collapsible (12-15): closed = `button.ts-adj-toggle` (aria-expanded) + `.ts-adj-sum`
  "N adjustments · −x h · 1 missed punch (Thu)"; `.open` = `td.ts-adj-day` lines `.adj-missed|out|lunch|pay` (AM/PM, nbsp groups, titles) + week net.
  Missed = snapped entry with auto_closed + out_source auto (--out). Global `.ts-adj-all` → localStorage `pc.ts.payRulesOpen`. Day cols 9% (even).
- Exports: one card `.export-xlsx` → timesheet.xlsx; `.xlsx-cols` lists `Worked|Regular, Overtime`, Holiday, PTO, Total; note Total = … + Holiday + PTO.
- PTO: `ptoSection(emp)` in the employee *edit* modal (wide): `.pto-balance`, `.pto-use`/`.pto-add` forms, 409 PTO_WARNINGS → `.pto-warnings` + `.pto-save-anyway`
  (confirm:true), INVALID_PTO → `#pto-err-<field>`, parseSigned (digits only). Employees list "PTO left" (`td.pto-col`, `.pto-neg`).
- Timesheets: summary Regular [Overtime] Holiday PTO "Paid total" (`paid_total`, fallback total+holiday+pto); week grid Regular [OT] Holiday PTO Paid +
  rows `ts-adj-row`, `ts-hol-row`, `ts-pto-row` (colspan 5 OT on / 4 off); period line adds holiday + PTO.
- Tests: `node admin/test/smoke.mjs [outDir]` (216 checks; harness `smoke-lib.mjs` with fixed clock NOW/TODAY Thu 2026-12-03 15:00 — never real `new Date()`;
  parts smoke-holidays/pay(+adj)/scale/pto). Mock `mock-api.mjs` 299 lines (Garcia Thu 11-26 in 4:57 PM, auto out → 0.05 h; Miller auto-out 11-24 is the one smoke edits) (+ `mock-pto.mjs`: Garcia +80/−8 used, Johnson −4; xlsx stub). demo/build.mjs copies both mocks.
- `node admin/test/e2e-real.mjs [outDir]` (real server ~4 min; harness + steps 10–12 `e2e-lib.mjs`, step 7b PTO `e2e-pto.mjs`; step 8 checks timesheet PTO + xlsx
  header `Worked, Holiday, PTO, Total` and Chen PTO/Total via server/test/helpers/xlsx.js; CSV 404). QA: `e2e/qa2-ui.e2e.mjs`, `e2e/qa3-pto.e2e.mjs`.
