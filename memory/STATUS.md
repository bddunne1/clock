# STATUS (read first; keep ≤40 lines)

Updated: 2026-11-30 · Session 1 (P3 round 1 done)

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend · kiosk-ui · admin-ui · deploy
- [x] UI v2 "Night shift" redesign (docs/DESIGN.md, shared/tokens.css)
- [x] P2 Integrate: backlog fixes + real-server e2e for kiosk (14 checks) and admin (~45 checks)
- [ ] P3 QA agent pass (independent, unanchored) → bug-fix loop
- [ ] P4 User review on Windows PC (RFID test, install, WinSW Ctrl+C shutdown), polish

## Now
P3 round 1 DONE (8 bugs fixed). Round 2: QA found 10 more (server/test/qa2-*, e2e/qa2-ui); fixes running: backend (R2-1,3,4,6,7,8,9 + new rules) and admin-ui (R2-2,5,10 + settings counter). Product calls in DECISIONS.md (user may override). Next: re-run test:all; then P4 or a final QA pass.

## Tests
`npm test` (176 server/kiosk/qa) · `npm run test:ui` (mock Playwright) · `npm run test:real` (real server e2e + qa-xss, ~5 min) · `npm run test:all` = all three. All green at end of session 1.

## Backlog / known minor
- Dashboard "Open in time entries" link uses a 365-day range (entries view needs dates).
- Kiosk notices server death only on next punch or 60 s poll (per spec).
- Badge timing (50ms/100ms/4 chars) + leading zeros: wait for user's Notepad test.

## Open questions for user
- RFID reader output in Notepad (number + Enter? leading zeros?).
- Backups to network share needed? (service runs as LocalSystem → USB/OneDrive recommended.)

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` (incl. "Reporting semantics") · DB `docs/SCHEMA.md` · design `docs/DESIGN.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
