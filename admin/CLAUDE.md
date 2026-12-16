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
- 2026-12-16: start rule + compact detail print on top of PTO/OT/pay rules/Excel. NO CSV anywhere. Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()`), `js/state.js` (`otEnabled()`), `js/api.js` (friendly errors, 401 → #/login, `downloadFile`: GET /admin/me,
  then blob, filename from Content-Disposition), `js/ui.js`, `js/time.js`, `js/pay-rules.js` (rulesLine, dayAdjustments, weekAdjSummary, graceExample, start rule helpers; pure), `js/entry-actions.js`, `js/employee-form.js`, `js/pto.js`.
- admin.css 294 lines (cap 299; print tweaks go in print.css). `.opt` cols hidden <1180 px (employees PIN, timesheet flags `.ts-flags`).
- Large screens: `.view` no max-width; `body { zoom: var(--z) }` steps 1.05→1.6 from 1560 px (screen only); use `calc(100vh / var(--z))`. `.form-section` = container `formsec` (2 cols ≥1100).
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`, `wide`), askReason, confirmBox, toast, `downloadLink`, `badge`, `clip()`, `select()`, `nameCell()`, `switchControl()`.
- Overtime: `ot_enabled` switch; off → no OT columns/labels/hints anywhere (timesheets, print, exports, holidays, PTO form hint).
- Pay rules: settings `.rule-group.rg-start` + `.rg-end`; timesheet `.ts-rules` (start · close · lunch); `tr.ts-adj-row` collapsible: closed = `button.ts-adj-toggle` + `.ts-adj-sum`
  "N adjustments · −x h · 1 missed punch (Thu) · 2 late, docked (Mon, Fri)"; `.open` = `td.ts-adj-day` lines `.adj-in|late|missed|out|lunch|pay` (AM/PM, nbsp, titles)
  + week net. Late/missed = --out. Global `.ts-adj-all` → localStorage `pc.ts.payRulesOpen`. Punch list `.ts-paid` for in + out (`.late`).
- Start rule: START_KEYS, startRuleError (cross-check E+G<O on first changed of E/G/O), startPreview (`.start-preview` li.sp-*), startRuleText. Switch off → inputs
  disabled (values kept); an error on a start input unlocks them (UX-1) until save/blur-valid/switch. No `start_rule_enabled` (old server) → group hidden.
- Exports: one card `.export-xlsx` → timesheet.xlsx; `.xlsx-cols` lists `Worked|Regular, Overtime`, Holiday, PTO, Total; note Total = … + Holiday + PTO.
- PTO: `ptoSection(emp)` in the employee edit modal (`.pto-use`/`.pto-add`; 409 PTO_WARNINGS → `.pto-save-anyway` confirm:true; INVALID_PTO → `#pto-err-<field>`); list "PTO left" `.pto-neg`.
- Timesheets: summary Regular [Overtime] Holiday PTO "Paid total" (`paid_total`); week grid + rows `ts-adj-row`, `ts-hol-row`, `ts-pto-row` (tail 5 OT on / 4 off).
  Print: `js/print-summary.js` + `print.css`. "Print summary" → body.print-summary, `.ts-print-summary-box` (`@page summary` landscape, Excel numbers, all employees,
  refetch without employee_id); "Print detail" → body.print-detail (no summary table; employees flow, new page only when full; `.ts-emp-lead` = name + week 1
  kept together, `.ts-week` unsplit; 8.5pt; NO signatures; `.ts-rules` full-width `p` under `.ts-header`). Mock: 5 pages (pay rules open)/3 (closed) for 9. Class cleared on afterprint/next click/hashchange.
- Tests: `node admin/test/smoke.mjs [outDir]` (harness `smoke-lib.mjs`, fixed clock Thu 2026-12-03 15:00 — never real `new Date()`; parts smoke-holidays/pay(+adj)/start/scale/pto/print).
  Mock `mock-api.mjs` (+ `mock-pto.mjs`, `mock-start.mjs`; Garcia 11-26 auto out 0.05 h; Davis/Brown late 8:35/8:40). demo/build.mjs copies all 3. smoke-print `linkPages(pdf)`: link marks → PDF page (week tables not split).
- `node admin/test/e2e-real.mjs [outDir]` (real server ~4 min; `e2e-lib.mjs`, `e2e-pto.mjs`; xlsx header + PTO via server/test/helpers/xlsx.js). QA: `e2e/qa2-ui`, `qa3-pto`, `qa4-start`.
