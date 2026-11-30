# STATUS (read first; keep ≤40 lines)

Updated: 2026-11-30 · end of Session 1 (P3 done)

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend · kiosk-ui · admin-ui · deploy
- [x] UI v2 "Night shift" redesign (docs/DESIGN.md, shared/tokens.css)
- [x] P2 Integrate: backlog fixes + real-server e2e (kiosk, admin)
- [x] P3 QA: round 1 (8 bugs) + round 2 (10 bugs) all fixed; tests are regression guards
- [ ] P3.5 Tiny leftovers (below), can run in parallel
- [ ] P4 User on Windows PC: install, RFID Notepad test, kiosk autostart, WinSW Ctrl+C shutdown, backup to USB/OneDrive, restore drill

## Now
Do P3.5 leftovers (kiosk-ui + backend, small), then walk the user through P4 using deploy/README.md. Ask user for reader output first.

## P3.5 leftovers
- kiosk-ui: announcement strip shows up to 3 lines (decision; admin preview uses 3). Keep tests green.
- backend: company_name max length → 80 (admin input already caps at 80); test it.
- Badge timing (50ms/100ms/4 chars) + leading zeros: tune after user's Notepad test.

## Tests
`npm test` (234) · `npm run test:ui` (mock UI) · `npm run test:real` (real-server e2e + `npm run e2e` QA suites, ~6 min) · `npm run test:all` = all. All green at end of session 1.

## Open questions for user
- RFID reader output in Notepad (number + Enter? leading zeros?).
- Backups: USB/OneDrive OK? (service runs as LocalSystem; network share needs a service account.)
- May override QA round 2 product calls in DECISIONS.md (PIN fallback for fast typists, 200-char announcement, last-write-wins, whole-hour OT threshold).

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` ("Reporting semantics", "QA round 2 rules") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
