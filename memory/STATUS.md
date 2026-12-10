# STATUS (read first; keep ≤40 lines)

Updated: 2026-12-10 · Session 2 (PTO)

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend · kiosk-ui · admin-ui · deploy
- [x] UI v2 "Night shift" redesign (docs/DESIGN.md, shared/tokens.css)
- [x] P2 Integrate: backlog fixes + real-server e2e (kiosk, admin)
- [x] P3 QA: round 1 (8 bugs) + round 2 (10 bugs) all fixed; tests are regression guards
- [x] P3.5 Leftovers: kiosk announcement 3 lines; company_name ≤ 80
- [x] P3.6 Holidays: calendar, paid hours for active staff (not in OT), payroll CSV Holiday Hours, kiosk line
- [x] P3.7 PTO bank (hours, admin-entered add/use, warnings + Save anyway, timesheet + payroll PTO Hours, not in OT); QA round 3: 1 UI bug fixed
- [ ] P4 User on Windows PC: install, RFID Notepad test, kiosk autostart, WinSW Ctrl+C shutdown, backup to USB/OneDrive, restore drill

## Now
Walk the user through P4 using deploy/README.md. Ask for the RFID Notepad output first. Remind: payroll import mapping needs the new Holiday Hours AND PTO Hours columns. Enter starting PTO balances via "Add / remove hours".

## Backlog
- Badge timing (50ms/100ms/4 chars) + leading zeros: tune after user's Notepad test.

## Tests
`npm test` (270) · `npm run test:ui` (mock UI) · `npm run test:real` (real-server e2e + `npm run e2e` QA suites, ~6 min) · `npm run test:all` = all. All green at end of session 2.

## Open questions for user
- RFID reader output in Notepad (number + Enter? leading zeros?).
- Backups: USB/OneDrive OK? (service runs as LocalSystem; network share needs a service account.)
- May override QA round 2 product calls in DECISIONS.md (PIN fallback for fast typists, 200-char announcement, last-write-wins, whole-hour OT threshold).

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` ("Reporting semantics", "QA round 2 rules") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
