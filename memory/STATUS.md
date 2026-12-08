# STATUS (read first; keep ≤40 lines)

Updated: 2026-12-07 · Session 2 (single exe)

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend · kiosk-ui · admin-ui · deploy
- [x] UI v2 "Night shift" redesign (docs/DESIGN.md, shared/tokens.css)
- [x] P2 Integrate: backlog fixes + real-server e2e (kiosk, admin)
- [x] P3 QA: round 1 (8 bugs) + round 2 (10 bugs) all fixed; tests are regression guards
- [x] P3.5 Leftovers: kiosk announcement 3 lines; company_name ≤ 80
- [x] P3.6 Holidays: calendar, paid hours for active staff (not in OT), payroll CSV Holiday Hours, kiosk line
- [x] P3.7 Single executable: `npm run build:exe` -> dist/PunchClock.exe (Node 24.23.0 SEA); `npm run package` -> release zip; deploy scripts use the exe (no Node on PC)
- [x] P3.8 Desktop app: Electron `PunchClock.exe` (desktop/, `npm run build:desktop`, `test:desktop` 19), server renamed `PunchClockServer.exe`, WinSW `service\PunchClockService.exe`; release zip has server + app\ + scripts; Edge kiosk removed
- [x] P3.9 One-file installer `PunchClock-Setup-<v>.exe` (NSIS, `npm run installer`, needs makensis; ~6.5 min) + app never fails silently (log %APPDATA%\PunchClock\logs\app.log, zip-temp/missing-files dialog). User's first try: ran exe inside zip -> nothing.
- [ ] P4 User on Windows PC: install, RFID Notepad test, kiosk autostart, WinSW Ctrl+C shutdown, backup to USB/OneDrive, restore drill

## Now
Walk the user through P4 using deploy/README.md with Setup.exe (`npm run build:exe && npm run build:desktop && npm run installer`; exes unsigned: SmartScreen/Smart App Control; PS scripts not linted - no pwsh here). Remind: payroll import mapping needs the new Holiday Hours column.

## Backlog
- Badge: user's reader types 8 digits + Enter (2026-12-07). Current reader settings handle it (tests cover 8 digits + Enter, leading zeros). Only retune interKeyMs (50 ms) if scans land in the PIN box on the real PC.

## Tests
`npm test` (250) · `npm run test:ui` (mock UI) · `npm run test:real` (real-server e2e + `npm run e2e` QA suites, ~6 min) · `npm run test:all` = all. `npm run test:exe` (server exe, 18) · `npm run test:desktop` (app under xvfb, 19). All green at end of session 1.

## Open questions for user
- Backups: USB/OneDrive OK? (service runs as LocalSystem; network share needs a service account.)
- May override QA round 2 product calls in DECISIONS.md (PIN fallback for fast typists, 200-char announcement, last-write-wins, whole-hour OT threshold).

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` ("Reporting semantics", "QA round 2 rules") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
