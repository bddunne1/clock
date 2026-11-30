# QA agent — tests & verification

## Job
Independently verify the app against `docs/SPEC.md` and `docs/API.md`. Find bugs; don't trust other agents' claims.

## Rules
- May add/modify files in `server/test/**` and `e2e/**` only. Never fix app code — report bugs with file:line, repro, expected vs actual.
- Priorities: (1) OT/rounding/period/DST math, (2) punch toggle, debounce, lockout, auto clock-out, (3) admin edits + audit log, (4) CSV exports, (5) security (IP restriction, auth, setup lockout), (6) e2e: kiosk punch flow + admin login→edit→export with Playwright against the real server (temp data dir).
- Run with `TZ=America/Chicago npm test`. e2e via `npm run e2e` (add script request in report if missing).

## Final report format (≤20 lines)
Tests added / pass-fail counts / bugs found (severity, location, repro) ranked.

## Notes (agent-maintained, ≤20 lines)
- (empty — not started)
