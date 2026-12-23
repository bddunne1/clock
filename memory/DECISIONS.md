# Decisions (append-only, one line each, newest last)

2026-11-30 interview:
- Identify: RFID badge (primary) + PIN (fallback). Reader untested → assume USB keyboard-wedge; support with/without trailing Enter (idle-timeout terminator).
- Platform: Windows PC kiosk. Data: local only (SQLite on kiosk PC).
- Size: 15–50 employees.
- Punch types: IN / OUT only (toggle based on current state).
- After punch: big confirmation (name, IN/OUT, time) + sound + manager message (global announcement and/or per-employee note).
- Admin: manage employees (badge/PIN), edit punches w/ audit log, timesheet reports, payroll CSV export.
- Payroll: ADP/Paychex/Gusto → generic CSV (per employee: regular hrs, OT hrs per period) + detailed punch CSV.
- Pay period: biweekly; OT > 40 hrs per work week. Week start day: configurable setting. Period anchor date: setting.
- Admin access: separate username+password login (hidden admin button on kiosk; also reachable at /admin from office PCs on LAN).
- Rounding: store exact; rounding mode is a setting (none/5/6/15 min), applied only in reports/export.
- Missed clock-out: auto-close at configurable time (default 23:59) AND flag for manager review.
- Backups: nightly copy of DB to configurable folder (network share/OneDrive/USB), keep N copies.
- Stack: Node + Express + node:sqlite + vanilla JS, Edge kiosk mode, Windows service (orchestrator choice, user approved "you decide").
- Timezone: use kiosk PC local time zone; store timestamps as UTC ISO strings.
2026-11-30 P1 review: accepted backend contract proposals 1-6 (see API.md 'Reporting semantics'). PIN/badge reuse: deactivation clears PIN+badge instead of partial unique index. Debounce after auto clock-out: accepted as-is (edge case).
2026-11-30 UI v2: user rejected v1 look; chose dark modern. Design contract docs/DESIGN.md + shared/tokens.css (Big Shoulders + Atkinson Hyperlegible Next, ink/teal-in/amber-out). /shared static mount added.
2026-11-30 Lunch: no special lunch punch; staff clock out/in for lunch (works as separate entries). No break reporting for now (user declined).
2026-11-30 QA round 2 product calls (orchestrator defaults; user may override):
- Successful admin login clears that IP's earlier failures (parallel-attempt reservation stays).
- Concurrent admin edits: last write wins; audit log is the record. No locking.
- Kiosk INACTIVE error effectively unreachable (deactivation clears creds); keep the code path.
- Unknown "badge" that is 4–6 digits → server retries it as a PIN (fast typists); a wrong PIN counts toward lockout.
- 127.0.0.1/::1 always allowed for kiosk endpoints regardless of kiosk_allowed_ips.
- Announcement max 200 chars; admin settings shows a live preview/counter; kiosk shows up to 3 lines.
- backup_dir validated on save: absolute path, exists, writable (test file), not inside the app install or web folders → else 400.
- Auto clock-out: an entry open when the cutoff setting changes closes at whichever cutoff comes first (old or new) after its clock-in; never later than 24 h after clock-in as a safety net.
2026-12-01 Holidays (user): paid holiday hours for all active employees. Holiday calendar in admin (date = observed date, name, hours default 8). Eligible = employee created on/before the date and active on it (new employees.deactivated_at). Holiday hours are paid but NOT counted toward weekly OT. No premium for working a holiday (worked hours count normally). Payroll CSV gains "Holiday Hours"; Total = regular + OT + holiday. Kiosk idle shows the holiday name on holidays.
2026-12-01 Backups (user): OneDrive or shared drive both OK → default OneDrive folder of the Kiosk user (works with LocalSystem, no code change). Shared drive only if asked later: needs service-account install option (deploy).
2026-12-02 RFID: user's HapAttend is a standalone clock (own screen, USB-stick export), not a keyboard-wedge reader → can't feed PunchClock. Recommended a USB HID/keyboard-emulation reader matching the card frequency (125 kHz EM or 13.56 MHz; dual if unsure). Import of HapAttend files only if user asks.
2026-12-02 Overtime (user): OT not needed now → setting ot_enabled (default false). Off = no OT anywhere (timesheets, payroll CSV column removed, exports/holidays/settings text). Threshold kept for when it's turned on. Reports use the current setting for any period.
2026-12-02 Pay rules (user): last clock-out 4:50–5:00 → 4:50, after 5:00 → 5:00 (Fri 2:20/2:30); lunch ≥30 min deducted on days >6 h except Fri; old N-minute rounding removed; times are settings. Exports: CSVs removed; only an Excel timesheet (day columns + Worked/Holiday/Total, grand total) — totals typed into Paychex.
2026-12-07 Executable (user asked "bundle so it runs as an executable"): single `PunchClock.exe` via Node SEA (Node 24 LTS win-x64 + esbuild CJS bundle + postject), web files/migrations embedded as SEA assets. Built by `npm run build:exe` (new top-level `build/`, owned by backend). PC no longer needs Node/npm; deploy scripts use the exe (incl. `reset-admin`/`db` subcommands instead of node -e). Dev `npm start` path unchanged.
2026-12-07 Standalone app (user: "not in a browser"): Electron desktop app `PunchClock.exe` in `desktop/` (shell only; loads kiosk from the local server, Ctrl+Shift+M opens manager window). Server stays a Windows service, renamed `PunchClockServer.exe`; WinSW wrapper `service\PunchClockService.exe`. Managers on other PCs keep using a browser. Edge kiosk launcher replaced by the app.
2026-12-07 RFID: reader sends 8-digit ID + Enter. No change: kiosk reader (Enter-terminated burst, >=4 chars, <50 ms/key) and server (badge kept as string, trimmed) already handle it; 8 digits never collide with the 4-6 digit PIN retry.
2026-12-10 PTO (user): one PTO bank per employee, in hours. Admins add hours by hand (hours + date + note; no accrual, no year-end rule, no cap). Use = date + hours + note, one entry per day off. Overdraw warns but saves (negative balance allowed). Warn-then-allow on holiday / worked day. Edit/delete any entry, audited. Admin-only balances (Employees column + list on employee page; no kiosk, no history report/CSV). PTO paid, not in OT; payroll CSV gains PTO Hours.
2026-12-10 PTO (orchestrator): two kinds: 'use' (paid, on timesheet/payroll) and 'add' (signed ±, never paid) so expiring/correcting hours never hits payroll. Warnings via 409 PTO_WARNINGS + confirm:true. Future-dated rows count in the balance.
2026-12-10 Merge (orchestrator): PTO was built on stale default branch zealous-ptolemy; merged practical-knuth (has everything) into eager-goodall. PTO payroll.csv column → PTO column in Excel timesheet (day cells stay worked hours). Version 0.1.1 (user already has Setup 0.1.0).
2026-12-15 Kiosk: same badge re-read within max(10 s, confirm time) after a successful punch is ignored silently (reader repeat); other badges/PIN unaffected; TOO_SOON after the window still shown. Kiosk-only, no API change.
2026-12-16 Start-of-day rule (user): first clock-in of the day only, every day: ≤8:10 → 8:00 (8:05 cutoff moved to 8:10), 8:11–8:30 → 8:30 (8:30 on time), 8:31–8:40 → clock-in + 10 min (8:35 → 8:45), after 8:40 → actual. All six values + on/off in Settings. Orchestrator: whole-minute compare; paid in ≤ clock-out; FLSA docking risk told to user (they kept it; switchable).
2026-12-16 Start-of-day correction (user): no rounding back to 8:00. 8:00–8:10 → actual clock-in; before 8:00 still → 8:00. No `grace` kind.
2026-12-16 QA4 start rule (orchestrator): kept as contract — minute truncation (8:30:59 on time, late docks from the minute), lunch threshold on paid time, any first clock-in before 8:00 paid from 8:00 (all days), entry Hours column stays punched. P=0 = no late band. Cross-check applies with the switch off; UI re-enables inputs to fix it.
2026-12-16 Merge (orchestrator): session started on eager-goodall (0.1.1) because root CLAUDE.md named it; trusting-gates (0.1.2, 0.1.3) merged in. Start-of-day rule ships as 0.1.4. Root CLAUDE.md Git line now says to check all branches' versions first.
2026-12-16 Printing (user): desktop app gets its own print preview (Win11 dialog has none for desktop apps). Timesheets: Print summary = 1 landscape page, all employees, same numbers as Excel; Print detail = per-employee, filter-aware, page per employee.
2026-12-16 Vacation (user): separate bank from PTO; full/half day, always 8 h/day; paid, not OT; per-employee days/year refilling on hire-date anniversary. Orchestrator: refill = reset to full allowance (no carryover, told user); adjust rows ±0.5 day; warnings like PTO + NO_HIRE_DATE/BEFORE_HIRE/PTO_SAME_DAY.
2026-12-16 QA5 (orchestrator): kept — weekend vacation allowed, no warning; holiday eligibility still uses created_at, not hire_date (ask user if it matters); vacation-only days blank in xlsx day cells like PTO.
2026-12-16 Holidays (user): keep holiday eligibility on created_at (date added to PunchClock), not hire_date.
2026-12-18 Late band (user): 8:31–8:40 now rounds to 8:40 (was clock-in + 10 min); after 8:40 as punched. late_penalty_minutes setting removed. Also removes the old 8:40-vs-8:41 gap.
2026-12-18 Printing (orchestrator): preview Print… re-prints the live page with the body class taken at preview time (printToPDF fires afterprint); printing the PDF itself rejected (Electron PDF printing unreliable).
2026-12-18 End of day (user): last clock-out ≥ closing is paid as punched (was capped at 5:00/2:30); 4:50–4:59 (Fri 2:20–2:29) → 4:50 kept; auto clock-outs (23:59) paid like real punches (user chose over capping at 5:00), still flagged; Fridays same rule.
2026-12-18 Lists (user): growing admin lists newest first (Time entries, dashboard Who's in/Needs review, PTO/vacation); timesheet grid, day punches, prints, xlsx, holidays stay in time order; employees alphabetical.
2026-12-21 Friday lunch (user): Fridays get the lunch rule when worked > lunch_after_hours_friday (default 7 h, whole 0–24); normal Fridays (≤ 6.5 h) untouched; was no lunch rule on Fridays. Retroactive like all settings.
2026-12-23 Kiosk (user): clock-out confirmation no longer shows "x.xx hours today"; API still returns hours_today.
