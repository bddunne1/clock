# STATUS (read first; keep ≤40 lines)

Updated: 2026-11-30 · end of Session 1 (P2 done)

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend · kiosk-ui · admin-ui · deploy
- [x] UI v2 "Night shift" redesign (docs/DESIGN.md, shared/tokens.css)
- [x] P2 Integrate: backlog fixes + real-server e2e for kiosk (14 checks) and admin (~45 checks)
- [ ] P3 QA agent pass (independent, unanchored) → bug-fix loop
- [ ] P4 User review on Windows PC (RFID test, install, WinSW Ctrl+C shutdown), polish

## Now
P3: QA found 8 bugs (all backend; tests marked todo BUG-1..8 in server/test/qa-*). Fixing: backend (all 8), admin-ui (inactive creds UI), deploy (stop shipping dev files). Then re-run `npm run test:all`, consider a 2nd QA pass.

## Tests
`npm test` (103 server + 11 kiosk unit) · `npm run test:ui` (mock Playwright) · `npm run test:real` (real server e2e, ~2 min) · `npm run test:all` = all three. All green at end of session 1.

## Backlog / known minor
- Dashboard "Open in time entries" link uses a 365-day range (entries view needs dates).
- Kiosk notices server death only on next punch or 60 s poll (per spec).
- Badge timing (50ms/100ms/4 chars) + leading zeros: wait for user's Notepad test.

## Open questions for user
- RFID reader output in Notepad (number + Enter? leading zeros?).
- Backups to network share needed? (service runs as LocalSystem → USB/OneDrive recommended.)

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` (incl. "Reporting semantics") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
