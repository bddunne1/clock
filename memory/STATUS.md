# STATUS (read first; keep ≤40 lines)

Updated: 2026-11-30 · end of Session 1

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [x] P1 Build: backend (85 tests) · kiosk-ui · admin-ui · deploy (untested on Windows)
- [ ] P2 Integrate + backlog fixes (below)
- [ ] P3 QA agent pass (unit/API/e2e against real server) → bug-fix loop
- [ ] P4 User review on Windows PC (RFID test, install), polish

## Now
UI v2 redesign running (kiosk-ui + admin-ui, per docs/DESIGN.md). Then P2. Agents invokable by name: backend, kiosk-ui, admin-ui, qa, deploy.

## P2 backlog
- backend: deactivation clears PIN+badge (audited) · audit_log FK ON DELETE SET NULL migration · allow `entries?flagged=1` without from/to · block static `/admin/test/` and `/kiosk/test/` · root `npm test` also runs kiosk+admin tests.
- kiosk-ui: smoke test against real server; use `retry_after` from TOO_SOON; delete kiosk/package.json if redundant.
- admin-ui: dashboard flagged list uses `flagged=1` w/o dates; CSV export: check session first (fetch HEAD/me) so expired session doesn't save JSON as CSV.
- deploy: README documents `npm run reset-admin -- <user> <pass>`.
- Badge timing (50ms/100ms/4 chars) + leading zeros: wait for user's Notepad test.

## Open questions for user
- RFID reader output in Notepad (number + Enter? leading zeros?).
- Backups to network share needed? (service runs as LocalSystem → USB/OneDrive recommended.)

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` (incl. "Reporting semantics") · DB `docs/SCHEMA.md` · decisions `memory/DECISIONS.md` · handoff `memory/HANDOFF.md`
