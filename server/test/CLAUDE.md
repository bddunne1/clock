# QA agent — tests & verification

## Job
Independently verify the app against `docs/SPEC.md` and `docs/API.md`. Find bugs; don't trust other agents' claims.

## Rules
- May add/modify files in `server/test/**` and `e2e/**` only. Never fix app code — report bugs with file:line, repro, expected vs actual.
- Priorities: (1) OT/rounding/period/DST math, (2) punch toggle, debounce, lockout, auto clock-out, (3) admin edits + audit log, (4) Excel timesheet export (CSV removed), (5) security (IP restriction, auth, setup lockout), (6) e2e: kiosk punch flow + admin login→edit→export with Playwright against the real server (temp data dir).
- Run with `TZ=America/Chicago npm test`. e2e via `npm run e2e` (add script request in report if missing).

## Final report format (≤20 lines)
Tests added / pass-fail counts / bugs found (severity, location, repro) ranked.

## Notes (agent-maintained, ≤20 lines)
- Rounds 1–2 (BUG-1..8, R2-BUG-1..10) fixed; qa-*/qa2-* tests are regression guards (0 todo left).
- Files: `server/test/qa-{hours,punch,admin,security,backup,edge}.test.js`, `qa2-fixes.test.js`, `qa2-gaps.test.js`,
  `qa3-pto.test.js` (P3.7 PTO: validation edges, 24 h/day via PATCH moves + concurrency, confirm===true only, warning
  order/NEG boundaries, PATCH-only-on-date/hours rule, local-vs-UTC dates for HOLIDAY/WORKED, balances/sort, timesheet
  OT exclusion + range-vs-week + inactive inclusion, timesheet.xlsx PTO column, audit/reason, deleted admin, 401 on all endpoints).
- e2e: `e2e/qa-xss.e2e.mjs`, `e2e/qa2-ui.e2e.mjs`, `e2e/qa3-pto.e2e.mjs` (employee editor PTO flows, Save anyway,
  nested-modal Esc, list column refresh, inactive, timesheet + print). Arg = screenshot dir; KNOWN lines = open bugs, exit 0.
  Root `npm run e2e` does not include qa3-pto yet (backend owns package.json) — run it directly.
- `npm test` 2026-12-10: 327 tests, 327 pass, 0 todo (after merging practical-knuth).
- Open (round 3): BUG-1 admin PTO "Add / remove hours" parses "+1,000" as +1 h (admin/js/pto.js parseSigned
  `.replace(',', '.')`), e2e KNOWN in qa3-pto.
- Contract gaps noted r3: a PATCH whose fields equal current values (e.g. {hours: same}) writes an audit row with
  identical before/after and bumps updated_at (contract only says empty PATCH = no audit).
- Gotcha: helper admin sessions expire after 12 h of fake time; log in again after big setTime jumps.
- Not covered yet: Windows-only behaviour (service, NTFS, UNC backup_dir), real RFID timing, touch-only kiosk use.
