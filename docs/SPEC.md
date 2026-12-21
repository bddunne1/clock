# PunchClock Spec (v1)

## Runtime layout
- One Node process (`node server/src/index.js`, root `package.json` owned by backend). Listens `0.0.0.0:${PORT||8080}`.
- Serves `kiosk/` at `/` and `admin/` at `/admin/` as static files; JSON API under `/api`.
- Data dir: env `PUNCHCLOCK_DATA_DIR`, default `./data` (dev); Windows install uses `C:\ProgramData\PunchClock`. Holds `punchclock.db`, `secret.key`, `logs/`.
- Times stored as UTC ISO-8601 strings (`2026-11-30T14:02:11.000Z`). All day/week/period math uses the PC's local time zone.

## Kiosk (front PC, Edge `--kiosk http://localhost:8080/`)
- Idle screen: company name, big live clock + date, announcement banner, "Scan badge or enter PIN" prompt, on-screen numeric keypad (touch + mouse + physical keyboard).
- Badge: USB keyboard-wedge reader. Capture fast keystroke bursts globally (no focused field needed). End of scan = Enter OR 100 ms idle after ≥4 chars typed within the burst. Distinguish from human PIN typing by speed (<50 ms between keys).
- PIN: 4–6 digits on keypad, Enter/OK submits, Clear/backspace. Masked dots.
- Punch toggles IN/OUT based on whether employee has an open entry.
- Confirmation screen (default 4 s, setting): green "CLOCKED IN" / orange "CLOCKED OUT", first name, time, chime sound; employee's personal message and announcement if set. Errors: red, buzz sound, plain-English text (unknown badge, wrong PIN, inactive, too soon, locked out).
- Hidden admin button (small gear in corner) → `/admin/`.
- Must survive network/server restart: show "Reconnecting…" and retry; no punches buffered client-side (server is local).
- Large touch targets (≥64 px), high contrast, readable at 2 m.

## Admin (`/admin/`, browser on kiosk or any office PC)
- Login with username + password. First run (no admins): setup page creates first admin (localhost only).
- Dashboard: who's clocked in now, flagged entries needing review (auto-closed / missed punches), quick links.
- Employees: list/search, add/edit (first/last name, employee code = payroll ID, badge ID via "Scan badge now" capture field, set/reset PIN, active toggle, personal message). Deactivate instead of delete.
- Time entries: filter by employee + date range; add missing entry, edit in/out times, delete; every change requires a reason and is written to the audit log. Resolve flags.
- Timesheets: pick pay period (biweekly) → per employee per week: total, regular, OT; daily breakdown; printable view.
- Export: one Excel (.xlsx) timesheet per pay period: a row per employee, a column per day, worked/holiday/total, grand total row. Totals are typed into Paychex by hand (no CSV import).
- Settings: company name, announcement, week start day, pay-period anchor date, OT threshold (40), pay rules (start of day, closing times, grace, lunch), auto clock-out time, kiosk confirmation seconds, backup folder + time + copies to keep, kiosk allowed IPs.
- PTO bank (hours): Employees list shows each employee's PTO balance (negative in red). Employee page has a PTO section: balance, "Record PTO used" (date, hours, note) and "Add / remove hours" (date, ± hours, note; e.g. annual grant, starting balance, expired hours), and a list of entries with Edit/Delete. Warnings (negative balance, holiday, worked that day, PTO already that day) ask "Save anyway?". Timesheets show PTO hours per day/week/period; PTO is paid, not counted toward OT; the Excel timesheet has a PTO column (Total includes PTO).
- Vacation bank (days, separate from PTO): each employee has a hire date and vacation days per year; the allowance refills to the full amount on each hire-date anniversary (no carryover). Managers record vacation as a full day (8 h) or half day (4 h), or adjust a year's days (±0.5 steps). Paid, not in OT. Employees list shows days left; employee page has a Vacation section like PTO; timesheets, Excel and Print summary get a Vacation column. See API.md "Vacation bank".
- Audit log viewer. Admin users management (add/remove admins, change password).

## Business rules
- Work week starts on `week_start_day` (0=Sun…6=Sat). Pay period = 14 days starting at `pay_period_anchor` (must fall on week_start_day) ± multiples of 14.
- Pay rules (report/export only; raw times never altered): last clock-out of the day within 10 min before closing → closing − 10 min (4:50 PM; Fri 2:20 PM); at/after closing → paid as punched (since 2026-12-18; auto clock-outs too). Days over 6 h (Fridays: over 7 h, since 2026-12-21) get at least 30 min unpaid lunch (missing break time deducted). See API.md "Pay rules".
- Start-of-day rule (every day, first clock-in only; on by default; all times adjustable in Settings): before 8:00 → 8:00; 8:00–8:10 → actual clock-in (early start; never rounded back); 8:11–8:30 → 8:30 (open); 8:31–8:40 → late, rounded to 8:40 (8:35 → 8:40); after 8:40 → actual clock-in. See API.md "Start-of-day rule".
- Hours split across local midnight → attributed to each day; split across week boundary → each week.
- Weekly OT (only when the "Calculate overtime" setting is on; default off): regular = min(total, threshold); OT = total − regular. When off, regular = total and OT appears nowhere. Period totals = sum of its 2 weeks.
- Debounce: same employee cannot punch again within `min_punch_interval_seconds` (default 60) → `TOO_SOON`.
- PIN lockout: 5 failed PIN attempts from the kiosk within 60 s → 30 s lockout (`LOCKED_OUT`).
- Auto clock-out: at `auto_clockout_time` local (default 23:59), every open entry gets clock_out = that time, `auto_closed=1`, `flagged=1`, reason "Auto clock-out: missed punch". Also run at server start for any entry open past its day's cutoff.
- Backup: daily at `backup_time` (default 02:00) use SQLite online backup (`VACUUM INTO`) to `backup_dir/punchclock-YYYYMMDD-HHmm.db`; keep newest `backup_keep` (30). Also a manual "Back up now". Failures shown on admin dashboard.

## Security
- Kiosk endpoints accept requests only from `kiosk_allowed_ips` (default `127.0.0.1, ::1`).
- Admin: scrypt password hashes, httpOnly SameSite=Strict session cookie, 12 h expiry, login rate limit (5/min per IP).
- PINs stored as HMAC-SHA256(secret.key, pin) → unique lookup. Badge IDs stored plain (not secret). PIN must be unique across active employees.

## Out of scope v1
Breaks/lunch punches, job codes, photos, cloud sync, multi-site.
