# STATUS (read first; keep ≤40 lines)

Updated: 2026-12-02 · Session 2 (demo artifact, OneDrive backups, HapAttend → buy USB reader, overtime switch)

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
- [ ] P4 User on Windows PC: install, RFID Notepad test, kiosk autostart, WinSW Ctrl+C shutdown, backup to USB/OneDrive, restore drill

## Now
Walk the user through P4 using deploy/README.md. Ask for the RFID Notepad output first. Payroll: totals typed into Paychex from the Excel timesheet (Exports page). Backups → Kiosk user's OneDrive folder (decided).

## Backlog
- Orchestrator-owned leftovers (user to OK): root package.json description says "payroll CSV export"; admin/CLAUDE.md Rules line mentions CSV endpoints; server/test/CLAUDE.md mentions CSV.
- Optional: validate close_time ≥ grace (00:00 close would zero days).
- Badge timing (50ms/100ms/4 chars) + leading zeros: tune after user's Notepad test.

## Tests
`npm test` (270) · `npm run test:ui` (mock UI) · `npm run test:real` (real-server e2e + `npm run e2e` QA suites, ~6 min) · `npm run test:all` = all. All green 2026-12-02 after P3.8.

## Open questions for user
- RFID: HapAttend clock can't be used (standalone). User to buy USB keyboard-emulation reader (125 kHz vs 13.56 MHz per their cards), then Notepad test (number + Enter? leading zeros?).
- May override QA round 2 product calls in DECISIONS.md (PIN fallback for fast typists, 200-char announcement, last-write-wins, whole-hour OT threshold).

## Demo
Clickable demo artifact: https://claude.ai/artifact/7fDyzyRu9VE7B8nHpU92mz · rebuild `node demo/build.mjs <out>` (real kiosk+admin UI, fake in-browser API from admin/test/mock-api.mjs), publish the out dir.

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` ("Reporting semantics", "QA round 2 rules") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
