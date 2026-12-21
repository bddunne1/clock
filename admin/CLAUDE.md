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
- 2026-12-21: Friday lunch: setting `lunch_after_hours_friday` (default 7, 0–24) in the End of day group after `lunch_after_hours` (now labelled Mon–Thu and weekends); hidden + not sent when lunch is 0 or the server lacks the key. `lunchRuleText` → "30 min lunch on days over 6 h (Fri over 7 h)"; 24 / missing key → ", not Fri". Mock deducts on Fridays over the Friday threshold.
- 2026-12-18: end of day: only last clock-out in [close−grace, close) rounds (4:50/2:20); at/after closing + auto clock-outs paid as punched (no clock_out_rounded). Late band = paid from O + W (8:40), no late penalty. 2026-12-16: vacation bank + start rule + compact detail print on top of PTO/OT/pay rules/Excel. NO CSV anywhere. Layout: `js/router.js` (hash routes + auth/setup guard; `placeFocus()`), `js/state.js` (`otEnabled()`), `js/api.js` (friendly errors, 401 → #/login, `downloadFile`: GET /admin/me,
  then blob, filename from Content-Disposition), `js/ui.js`, `js/time.js`, `js/pay-rules.js` (rulesLine, dayAdjustments, weekAdjSummary, graceExample, start rule helpers; pure), `js/entry-actions.js`, `js/employee-form.js` (Hire date + Vacation days/yr, `.vac-fields`), `js/pto.js`, `js/vacation.js`.
- admin.css 299 lines (FULL: new CSS → a new file or merge lines; print tweaks go in print.css). `.opt` cols hidden <1180 px (employees PIN, timesheet flags `.ts-flags`); `.opt-1440` <1440 (employees Message) so PTO + Vacation columns fit 1366. Large screens: `.view` no max-width; `body { zoom: var(--z) }` steps 1.05→1.6 from 1560 px (screen only); use `calc(100vh / var(--z))`. `.form-section` = container `formsec` (2 cols ≥1100).
- Lists newest first (12-18): `newestFirst(rows, key)` in ui.js (key desc, then id/entry_id desc) on Time entries (+ added/edited row `tr.just-saved` highlighted, scrolled to center), dashboard Who's in + Needs review, PTO + vacation lists. Audit = server id DESC (paged). Calendar order kept: timesheet grid/punches, print, Excel, holidays; employees/admins alphabetical.
- ui.js: h(), fill(), table, modal (stack, focus trap, `#app.inert`, `wide`), askReason, confirmBox, toast, `downloadLink`, `badge`, `clip()`, `select()`, `nameCell()`, `switchControl()`. Overtime `ot_enabled` off → no OT columns/labels/hints anywhere (timesheets, print, exports, holidays, PTO/vacation hints).
- Pay rules: settings `.rule-group.rg-start` + `.rg-end` (`.end-preview` lines incl. red auto clock-out line, `endPreview()`); timesheet `.ts-rules` (start · close · lunch); `tr.ts-adj-row` collapsible: closed = `button.ts-adj-toggle` + `.ts-adj-sum`
  "N adjustments · −x h · 1 missed punch (Thu): paid to 11:59 PM unless edited [Fix punch] · 2 late (Mon, Fri)"; missed = flagged auto_closed entry by clock-in date (not clock_out_rounded); reviewed auto = 'out' note; `a.adj-fix` → #/entries?employee_id&from&to; `.open` = `td.ts-adj-day` lines `.adj-in|late|missed|out|lunch|pay` (late "Late in 8:35 AM → paid 8:40 AM") (AM/PM, nbsp, titles)
  + week net. Late/missed = --out. Global `.ts-adj-all` → localStorage `pc.ts.payRulesOpen`. Punch list `.ts-paid` for in + out (`.late`) + Edit/Delete (no-print, `opt.reload`). Edit modal has `.entry-delete` "Delete entry…".
- Start rule: START_KEYS (5, no penalty), startRuleError (E+G<O on first changed of E/G/O), startPreview (`.start-preview`, late "8:31–8:40 → late: paid from 8:40"), startRuleText ("…, 8:31–8:40 from 8:40"). Switch off → inputs disabled; an error unlocks them (UX-1). No `start_rule_enabled` → group hidden. Exports: one card `.export-xlsx` → timesheet.xlsx; `.xlsx-cols` lists `Worked|Regular, Overtime`, Holiday, PTO, Vacation, Total; note Total = … + PTO + Vacation.
- PTO: `ptoSection(emp)` in the employee edit modal (`.pto-use`/`.pto-add`; 409 PTO_WARNINGS → `.pto-save-anyway` confirm:true; INVALID_PTO → `#pto-err-<field>`); list "PTO left" `.pto-neg`.
- Vacation: `vacationSection(emp,{onSetHireDate})` under PTO (own classes `.vac-section/.vac-head/.vac-balance/.vac-list`, styles shared via :is()); `.vac-year`/`.vac-next` lines; `.vac-nohire` + `.vac-set-hire`;
  `.vac-use` form = `.seg.vac-length` radios (1 / 0.5), `.vac-adjust` = signed `#vac-days`; 409 VACATION_WARNINGS → `.vac-save-anyway`; INVALID_VACATION → `#vac-err-<field>`. List "Vacation left" `vacationLeft()` "7.5 d"/—.
- Timesheets: summary Regular [Overtime] Holiday PTO Vacation "Paid total" (`paid_total`); week grid + rows `ts-adj-row`, `ts-hol-row`, `ts-pto-row`, `ts-vac-row` (tail 6 OT on / 5 off; <1180 week cells 4px padding).
  Print: `js/print-summary.js` + `print.css`. "Print summary" → body.print-summary, `.ts-print-summary-box` (`@page summary` landscape, Excel numbers, all employees,
  refetch without employee_id); "Print detail" → body.print-detail (no summary table; employees flow, new page only when full; `.ts-emp-lead` = name + week 1
  kept together, `.ts-week` unsplit; 8.5pt; NO signatures; `.ts-rules` full-width `p` under `.ts-header`). Mock: 5 pages (pay rules open)/3 (closed) for 9. Class cleared on afterprint/next click/hashchange.
- Tests: `node admin/test/smoke.mjs [outDir]` (harness `smoke-lib.mjs`, fixed clock Thu 2026-12-03 15:00 — never real `new Date()`; parts smoke-holidays/order/pay(+adj)/start/scale/pto/vacation/print; mock entries come oldest first on purpose).
  Mock `mock-api.mjs` (298 lines; + `mock-pto.mjs`, `mock-start.mjs`, `mock-vacation.mjs` (year math, seeds Garcia 7.5 d, Johnson −1 d + next year, Smith/Wilson no hire date); Garcia 11-26 auto out → paid to 11:59 PM, 6.53 h; Davis/Brown late 8:35/8:40). demo/build.mjs copies all 4. smoke-print `linkPages(pdf)`: link marks → PDF page (week tables not split).
- `node admin/test/e2e-real.mjs [outDir]` (real server ~4 min; `e2e-lib.mjs`, `e2e-pto.mjs`, `e2e-vacation.mjs` (Chen: half day 4 h on ptoDay); xlsx header + PTO via server/test/helpers/xlsx.js). QA: `e2e/qa2-ui`, `qa3-pto`, `qa4-start`.
