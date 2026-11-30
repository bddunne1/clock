# STATUS (read first; keep ≤40 lines)

Updated: 2026-11-30 · Session 1

## Phase
- [x] P0 Interview + spec + memory/agent scaffolding
- [ ] P1 Build in parallel: backend · kiosk-ui · admin-ui · deploy
- [ ] P2 Integrate: serve UIs from backend, wire real API, fix contract drift
- [ ] P3 QA pass (unit/API/e2e) → bug-fix loop
- [ ] P4 User review on a Windows PC (RFID reader test, install), polish

## Now
P1 running (session 1): kiosk-ui DONE (committed). backend, admin-ui, deploy still running.

## P2 backlog
- TOO_SOON response: add `retry_after` so kiosk can say exactly how long to wait (contract change).
- Tune kiosk badge timing (50ms/100ms/4 chars) once user reports reader output.
- Remove kiosk/package.json if root package.json already sets type:module.

## Open questions for user
- RFID reader untested: user to scan a badge into Notepad and report the output (number + Enter? leading zeros?).

## Where things are
Spec `docs/SPEC.md` · API `docs/API.md` · DB `docs/SCHEMA.md` · decisions `memory/DECISIONS.md` · last handoff `memory/HANDOFF.md`
