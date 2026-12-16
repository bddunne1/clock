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
- Rounds 1–3 fixed; qa-*/qa2-*/qa3-* tests are regression guards (0 todo left).
- Files: `server/test/qa-{hours,punch,admin,security,backup,edge}.test.js`, `qa2-fixes.test.js`, `qa2-gaps.test.js`,
  `qa3-pto.test.js` (PTO), `qa4-start.test.js` (start-of-day rule: every band boundary incl. seconds/ms via kiosk
  hours_today + timesheet + xlsx, first-entry-only, overnight spill, all weekdays + DST, end-of-day/lunch interplay,
  caps keep kind, open entries, edits/deletes changing the first entry, settings validation/cross-check/audit, W/P = 0).
- e2e: `e2e/qa-xss`, `qa2-ui`, `qa3-pto`, `qa4-start` (.e2e.mjs). Arg = screenshot dir; KNOWN lines = open issues, exit 0.
  Root `npm run e2e` does not include qa4-start yet (backend owns package.json) — run it directly.
  Gotcha: `p.goto` to the same hash does not re-render the admin view; call `p.reload()`.
- 2026-12-16: `npm test` 353 pass / 0 fail; `npm run test:real` passes; qa4-start e2e passes (1 KNOWN).
- Open (round 4): UX-1 Settings: invalid start values typed, then switch turned off + Save → error shown under a
  disabled, greyed input (admin/js/views/settings.js submit runs startRuleError on disabled fields; server also
  cross-checks while off). e2e KNOWN UX-1.
- Contract notes r4: numeric strings ("10") accepted for the minute keys (same as other int settings); lunch threshold
  uses paid time after rule 0 (7:00–14:00 → 6 h paid, no lunch); 8:30:59 → 8:30:00 and late m + P drop the seconds.
- Gotcha: helper admin sessions expire after 12 h of fake time; log in again after big setTime jumps.
- Not covered yet: Windows-only behaviour (service, NTFS, UNC backup_dir), real RFID timing, touch-only kiosk use,
  start rule with E/O inside a DST gap (e.g. 02:30 on spring-forward day).
