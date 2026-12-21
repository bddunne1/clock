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
- Rounds 1–4 fixed; qa-*/qa2-*/qa3-*/qa4-* tests are regression guards (0 todo left). UX-1 (round 4) fixed.
- Files: `qa-{hours,punch,admin,security,backup,edge}`, `qa2-{fixes,gaps}`, `qa3-pto` (PTO), `qa4-start` (start-of-day rule),
  `qa5-vacation` (year math: anniversary eve/day, Feb 29 hire, future/no/changed hire date, no carryover, next_year;
  validation incl. 1 use day/date; all 7 warnings + order + confirm; PATCH change-only; delete; audit),
  `qa5-vacation-pay` (timesheet vacation_hours/vacation/paid_total, OT on never counts it, pay rules never touch it,
  inclusion, DST, xlsx Vacation column/total/style, kiosk has no vacation), `qa5-migrate` (001–004 DB + data → 005 via HTTP).
- e2e: `e2e/qa-xss`, `qa2-ui`, `qa3-pto`, `qa4-start`, `qa5-vacation`, `qa5-print` (.e2e.mjs; shared `qa5-lib.mjs`:
  startReal/login/check/pdfText via poppler pdftotext+pdfinfo). Arg = screenshot dir; KNOWN lines = open issues, exit 0.
  qa5-* not yet in root `npm run e2e` (orchestrator to add) — run directly with TZ=America/Chicago.
- qa5-print: 15 employees × 2 weeks; injects tiny text markers (name / week start+end / total) and maps them to PDF
  pages; checks no split week, no orphan name, pages < employees, no forced breaks, no signature; summary 1 landscape page.
  Results 12-16: 4 pages (pay rules collapsed), 8 (open), 12 (open + punches) for 15 employees.
- 2026-12-16 round 5: no bugs found in vacation or compact print; real 0.1.5 code (worktree 74d542c) DB upgraded fine.
- 2026-12-21 weekday safety: qa4-start e2e seeds the latest Mon–Thu ≥3 days back (Fri = 2:30 close + 7 h lunch rule broke
  it every Monday); `QA_TODAY=YYYY-MM-DD` (≤ real today) fakes today — all 7 weekdays pass. Other e2e/qa* tests checked:
  qa3-pto (8–12, no rule touched), qa5-* (Sun–Sat weeks, Fri handled), qa-xss (raw entry.hours) are weekday-safe.
- Gotchas: settings rows are JSON (`JSON.stringify(v)`) when building old DBs by hand; helper admin sessions expire after
  12 h of fake time (log in again after big setTime jumps); `p.goto` to the same hash does not re-render — `p.reload()`;
  addInitScript print stubs reset on reload. Active employees are always listed on timesheets.
- Not covered yet: Windows-only behaviour (service, NTFS, UNC backup_dir), real RFID timing, touch-only kiosk use,
  start rule with E/O inside a DST gap, Electron preview of the detail print (tested in Chromium page.pdf only).
