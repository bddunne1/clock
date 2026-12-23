# STATUS (read first; keep ≤40 lines)

Updated: 2026-12-23 · Session 5 (branch claude/great-knuth-797255): 0.1.4 start rule; 0.1.5 print preview + summary/detail; 0.1.6 vacation bank + compact detail print; 0.1.7 late band → 8:40; 0.1.8 Print… prints the previewed layout; 0.1.9 clock-outs after closing paid as punched; 0.1.10 newest-first lists + Friday lunch > 7 h; 0.1.11 kiosk hides hours today

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend · kiosk-ui · admin-ui · deploy
- [x] UI v2 "Night shift" redesign (docs/DESIGN.md, shared/tokens.css)
- [x] P2 Integrate: backlog fixes + real-server e2e (kiosk, admin)
- [x] P3 QA: round 1 (8 bugs) + round 2 (10 bugs) all fixed; tests are regression guards
- [x] P3.5 Leftovers: kiosk announcement 3 lines; company_name ≤ 80
- [x] P3.6 Holidays: calendar, paid hours for active staff (not in OT), payroll CSV Holiday Hours, kiosk line
- [x] P3.7 Overtime switch: setting ot_enabled (default OFF); off = no OT in timesheets/print, payroll CSV (column removed), exports/holidays/settings text
- [x] P3.8 Pay rules (last clock-out 4:50–5:00→4:50, after→5:00, Fri 2:20/2:30; lunch ≥30 min on days >6 h, not Fri; settings) + Excel timesheet export; all CSV exports and N-min rounding removed
- [x] P3.9 Packaging (branch practical-knuth): server exe `PunchClockServer.exe` (Node SEA, `npm run build:exe`, `test:exe`), Electron app `PunchClock.exe` (desktop/, `build:desktop`, `test:desktop`), one-file `PunchClock-Setup-<v>.exe` (NSIS, `npm run installer`, needs makensis). Edge kiosk removed. App logs %APPDATA%\PunchClock\logs.
- [x] P3.10 PTO bank (hours; admin add/use; warnings + Save anyway; PTO in timesheets + Excel PTO column; not in OT; QA round 3). Built on stale zealous-ptolemy, then merged practical-knuth 12-10.
- [x] 2026-12-15 Timesheet "Pay rules" row: collapsible (per week + remembered show-all), AM/PM, missed-punch warning, punched→paid; docs/PAY-RULES.md (plain-language guide)
- [x] 2026-12-15 Kiosk repeat-read buffer (same badge ignored 10 s after a successful punch; kiosk/js/repeat-guard.js). In Setup 0.1.3.
- [x] P3.11–12 Start-of-day rule (0.1.4; API.md "Start-of-day rule"; user doc https://claude.ai/artifact/PvVVahNijxU2TkD5eV9kEX) · desktop print preview + Print summary/detail (0.1.5).
- [x] P3.13 Vacation bank (days; hire-date anniversary refill, no carryover; full/half day = 8/4 h; paid, not OT; Excel/summary column) + detail print without signatures, continuous flow. QA5 clean. 0.1.6. 0.1.7 (12-18): late band 8:31–8:40 → paid from 8:40 (was +10 min); late_penalty_minutes removed. 0.1.8: preview Print… printed whole page (printToPDF fires afterprint → class cleared); desktop restores body class. 0.1.9: last clock-out ≥ closing paid as punched (auto 23:59 too; flagged, red "Fix punch"); delete also on Timesheets punches + Edit box.
- [ ] P4 User on Windows PC: install, RFID Notepad test, kiosk autostart, WinSW Ctrl+C shutdown, backup to USB/OneDrive, restore drill

## Now
Latest Setup: 0.1.3 (12-15, user had 0.1.2). Setup 0.1.11 built 12-23 (kiosk no hours line; includes 0.1.4–0.1.10) sent as zip with RELEASE-NOTES-0.1.11.txt. Offered OneDrive drop-folder auto-update (unanswered). Overnight close = Windows session-end (likely Update restart); offered installer autologon/no-auto-restart options, no answer. Always check every branch's package.json version before bumping. User publishes the GitHub release (blocked for this session). Next: user installs over 0.1.0, enters starting PTO balances; user should change GitHub default branch off zealous-ptolemy. Then P4.
Walk the user through P4 with PunchClock-Setup.exe (build: `npm run build:exe && npm run build:desktop && npm run installer`; unsigned → SmartScreen/Smart App Control). First try: user ran exe inside zip → nothing. Payroll: totals typed into Paychex from the Excel timesheet (Exports page). Backups → Kiosk user's OneDrive folder (decided).

## Backlog
- Demo artifact predates 0.1.4+; rebuild/republish if the user wants it current.
- Orchestrator-owned leftovers (user to OK): root package.json description says "payroll CSV export"; admin/CLAUDE.md Rules line mentions CSV endpoints; server/test/CLAUDE.md mentions CSV.
- Badge: new reader sends 8 digits + Enter (12-07); current settings handle it. Retune interKeyMs only if scans land in PIN box.

## Tests
`npm test` (435) · `npm run test:ui` (mock UI) · `npm run test:real` (real-server e2e + `npm run e2e` QA suites, ~6 min) · `npm run test:all` = all. `test:exe` · `test:desktop` (xvfb).

## Open questions for user
- May override QA round 2 product calls in DECISIONS.md (PIN fallback for fast typists, 200-char announcement, last-write-wins, whole-hour OT threshold).

## Where things are
Branch: `claude/eager-goodall-huw0s5` (has everything incl. PTO; GitHub default branch is still stale zealous-ptolemy — user to change). Spec `docs/SPEC.md` · API `docs/API.md` ("Reporting semantics", "QA round 2 rules") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
Demo artifact: https://claude.ai/artifact/7fDyzyRu9VE7B8nHpU92mz · rebuild `node demo/build.mjs <out>` (mock API), publish the out dir.
