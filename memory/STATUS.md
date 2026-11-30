# STATUS (read first; keep ≤40 lines)

Updated: 2026-11-30 · Session 1 (UI v2 done)

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend (85 tests) · kiosk-ui · admin-ui · deploy (untested on Windows)
- [ ] P2 Integrate + backlog fixes (below)
- [ ] P3 QA agent pass (unit/API/e2e against real server) → bug-fix loop
- [ ] P4 User review on Windows PC (RFID test, install), polish

## Now
P2 step 1 DONE (backend 103 tests, deploy reset-admin + shared/ copy). Step 2 running: kiosk-ui + admin-ui real-server e2e (kiosk/test/e2e-real.cjs, admin/test/e2e-real.mjs).

## P2 backlog
- After step 2: wire root `test:real` script (orchestrator).
- Badge timing (50ms/100ms/4 chars) + leading zeros: wait for user's Notepad test.

## Open questions for user
- RFID reader output in Notepad (number + Enter? leading zeros?).
- Backups to network share needed? (service runs as LocalSystem → USB/OneDrive recommended.)

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` (incl. "Reporting semantics") · DB `docs/SCHEMA.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
