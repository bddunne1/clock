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
- Round 1 (BUG-1..8) all fixed; qa-* tests are regression guards. Round 2 done 2026-11-30.
- Files: `server/test/qa-{hours,punch,admin,security,backup,edge}.test.js`, `qa2-fixes.test.js` (limiter, PIN window, static
  guard, EMPLOYEE_INACTIVE, auto clock-out stamp/restart/DST, year bounds), `qa2-gaps.test.js` (every settings key,
  backup_dir, multi-admin races, periods); e2e `e2e/qa-xss.e2e.mjs`, `e2e/qa2-ui.e2e.mjs` (1366×768 long text, kiosk
  keyboard + rapid scans, admin keyboard/focus; arg = screenshot dir; KNOWN lines = open bugs, exit 0).
- `npm test`: 226 tests, 219 pass, 7 todo, 0 fail. No `npm run e2e` script (root package.json is backend-owned).
- Open bugs (`{ todo: 'R2-BUG-n' }` / e2e KNOWN; remove todo when fixed):
  1 auto clock-out change to an already-passed time skips that night for open entries (qa2-fixes) · 2 admin modal no focus
  trap (e2e) · 3 backup_dir inside kiosk/admin static root → DB downloadable (qa2-gaps) · 4 relative backup_dir → cwd ·
  5 admin long names: tables/select/modal title overflow (e2e) · 6 lenient date parse "1"→2001 · 7 limiter keeps
  future timestamps after clock set back · 8 DST fall-back ambiguous cutoff · 9 sloppy numeric settings · 10 login not focused (e2e).
- Verified OK r2: login slots released on success / expire after errors, PIN 59.999 s/60 s/30 s edges, all shipped
  static files served, query ':'/'~' fine, inactive creds 409 rules, cutoff changed twice/restart/after-change/DST gap,
  settings bad values + atomic patch, IP formats, two-admin races (overlap, open, PIN, mutual delete), periods around anchor,
  rapid scans (0 and 150 ms gap), held key, Esc closes modal + focus return, focus rings, kiosk ellipsis truncation.
- Gotcha: helper admin sessions expire after 12 h of fake time; log in again after big setTime jumps.
- Not covered yet: Windows-only behaviour (service, NTFS, UNC backup_dir), real RFID timing, touch-only kiosk use.
