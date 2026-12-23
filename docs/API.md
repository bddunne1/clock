# HTTP API Contract — orchestrator-owned

JSON in/out. Errors: `{ "error": "CODE", "message": "human text" }` with matching HTTP status. Times = UTC ISO strings; dates = `YYYY-MM-DD` (local). Hours = decimal numbers rounded to 2 places. Flags (`active`, `has_pin`, `clocked_in`, `auto_closed`, `flagged`) are JSON booleans. Validation errors may include `field`; 409/429 rate errors include `retry_after` (s).

## Kiosk (no login; IP-restricted to `kiosk_allowed_ips`, else 403 `FORBIDDEN_IP`)
- `GET /api/kiosk/status` → `{ company_name, announcement, server_time, confirm_seconds }`
- `POST /api/kiosk/punch` `{ method: "badge"|"pin", value: string }`
  - 200 → `{ action: "IN"|"OUT", time, entry_id, employee: { id, first_name, last_name }, message|null, announcement|null, hours_today }` (since 2026-12-23 the kiosk screen does not show `hours_today`; user: employees don't need to see it. The field stays in the response.)
  - 404 `UNKNOWN_BADGE` | 401 `WRONG_PIN` | 403 `INACTIVE` | 409 `TOO_SOON` (`retry_after`) | 429 `LOCKED_OUT` (`retry_after` seconds) | 400 `BAD_REQUEST`

## Setup (localhost only, only while no admins exist)
- `GET /api/setup/status` → `{ needs_setup: bool }`
- `POST /api/setup` `{ username, password }` (password ≥ 8) → 201 + logs in (sets cookie). 409 `ALREADY_SETUP`.

## Admin auth (cookie `pc_session`, httpOnly, SameSite=Strict)
- `POST /api/admin/login` `{ username, password }` → `{ admin: { id, username } }` | 401 `BAD_LOGIN` | 429 `RATE_LIMITED`
- `POST /api/admin/logout` → 204
- `GET /api/admin/me` → `{ admin }` | 401 `UNAUTHENTICATED` (all `/api/admin/*` return this when not logged in)

## Dashboard
- `GET /api/admin/dashboard` → `{ clocked_in: [{ employee_id, name, clock_in, entry_id }], flagged_count, last_backup, server_time }`

## Employees
Employee object: `{ id, employee_code, first_name, last_name, badge_id, has_pin, active, message, clocked_in, created_at, updated_at }`
- `GET /api/admin/employees?active=1|0|all&q=` → `{ employees: [...] }` (sorted last, first)
- `POST /api/admin/employees` `{ first_name, last_name, employee_code?, badge_id?, pin?, message?, active? }` → 201 `{ employee }`
- `GET /api/admin/employees/:id` → `{ employee }`
- `PATCH /api/admin/employees/:id` any of the above fields; `pin: null` removes PIN, `badge_id: null` removes badge → `{ employee }`
- Errors: 409 `DUPLICATE_BADGE` | `DUPLICATE_PIN` | `DUPLICATE_CODE`; 400 `INVALID_PIN` (must be 4–6 digits). No DELETE (deactivate via `active:false`).

## Time entries
Entry object: `{ id, employee_id, employee_name, clock_in, clock_out|null, in_source, out_source, auto_closed, flagged, flag_reason, hours|null }`
- `GET /api/admin/entries?from=YYYY-MM-DD&to=YYYY-MM-DD&employee_id=&flagged=1` → `{ entries }` (to inclusive; by clock_in local date; excludes deleted)
- `POST /api/admin/entries` `{ employee_id, clock_in, clock_out|null, reason }` → 201 `{ entry }`
- `PATCH /api/admin/entries/:id` `{ clock_in?, clock_out?, reason }` → `{ entry }` (editing clears flag unless `keep_flag:true`)
- `DELETE /api/admin/entries/:id` `{ reason }` → 204 (soft delete)
- `POST /api/admin/entries/:id/resolve` `{ reason? }` → `{ entry }` (clears flag)
- Errors: 400 `REASON_REQUIRED` | `INVALID_RANGE` (out ≤ in) | 409 `OVERLAP` (overlaps another entry for same employee) | `ALREADY_OPEN`. Times in the future → `INVALID_RANGE`.

## Pay periods & reports
- `GET /api/admin/periods?count=8` → `{ periods: [{ start, end, label, current }] }` (newest first; end inclusive)
- `GET /api/admin/reports/timesheet?start=YYYY-MM-DD&end=YYYY-MM-DD&employee_id=` → 
  `{ start, end, rounding_minutes, ot_threshold, employees: [{ employee_id, employee_code, name, weeks: [{ week_start, regular, overtime, total, days: [{ date, hours }] }], regular, overtime, total, entries: [entry...] , open_entries: n, flagged_entries: n }] }`
- `GET /api/admin/export/payroll.csv?start&end` → CSV columns: `Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Overtime Hours,Total Hours`
- `GET /api/admin/export/punches.csv?start&end&employee_id=` → `Employee Code,Last Name,First Name,Date,Clock In,Clock Out,Hours,In Source,Out Source,Auto Closed,Flagged` (local times `YYYY-MM-DD HH:mm`)

## Settings / audit / admins / backup
- `GET /api/admin/settings` → `{ settings: {key: value...} }`; `PATCH /api/admin/settings` partial → `{ settings }` (400 `INVALID_SETTING` with `field`)
- `GET /api/admin/audit?limit=50&offset=0&entity=&entity_id=` → `{ items: [...], total }`
- `GET /api/admin/admins` → `{ admins: [{ id, username, created_at, last_login_at }] }`; `POST /api/admin/admins` `{ username, password }`; `PATCH /api/admin/admins/:id` `{ password }`; `DELETE /api/admin/admins/:id` (409 `CANNOT_DELETE_SELF` | `LAST_ADMIN`; POST 409 `DUPLICATE_USERNAME`)
- `POST /api/admin/backup/run` → `{ last_backup }` (500 `BACKUP_FAILED` also carries `last_backup`); `GET /api/admin/backup/status` → `{ last_backup, backup_dir, next_run }`

## Health
- `GET /api/health` → `{ ok: true, version }` (no auth)

## Reporting semantics (agreed P1)
- `entry.hours`, `hours_today`, punches.csv use the rounding setting (punches.csv shows rounded in/out times). Raw times are never changed.
- Timesheets exclude open entries from totals (counted in `open_entries`) and clip hours to the requested range.
- Changing `week_start_day` without an anchor moves the anchor back to the nearest matching weekday; an explicit mismatched anchor → 400 `INVALID_SETTING`.
- Deactivating an employee (`active:false`) clears their PIN and badge (audited) so they can be reused; a pin/badge_id sent in the same request is ignored. Setting pin/badge_id on an inactive employee (without re-activating in the same request) → 409 `EMPLOYEE_INACTIVE` (PATCH only; POST with `active:false` may include credentials, which tests use to exercise the kiosk `INACTIVE` path).
- `GET /api/admin/entries?flagged=1` with no from/to returns all flagged entries, newest first; ranged queries are oldest first.
- Timesheet `flagged_entries`/`open_entries` count entries by clock-in local date within the range (same rule as `entries`).
- Entry times must parse and fall in years 2000–2100 (else 400 `INVALID_RANGE`).
- punches.csv `Date` = local date of the (rounded) clock-in.
- Changing `auto_clockout_time` never closes entries retroactively: it applies from the next occurrence of the new time.
- Static guard: 404 for any path containing `:` or `~`, and for `/test/*`, `/admin/test/*`, any `CLAUDE.md`, and `/shared/*` other than `fonts/` and `*.css`.

## QA round 2 rules (agreed)
- Kiosk: an unknown badge value of 4–6 digits is retried as a PIN (WRONG_PIN on failure, counts toward lockout); a match is recorded with source `pin`. 127.0.0.1/::1 are always allowed.
- Settings: `announcement` ≤ 200 chars; `company_name` trimmed, 1–80 chars. Numeric settings must be JSON numbers or digit-only strings, within their documented range (`rounding_minutes` ∈ {0,5,6,15}, `ot_weekly_threshold_hours` whole number 1–168, etc.). `backup_dir` must be "" or an absolute, existing, writable directory outside the app folders → else 400 `INVALID_SETTING`.
- Entry times must be full ISO-8601 with a date and time (e.g. `2026-11-30T14:00:00.000Z` or with an offset); anything else → 400.
- Auto clock-out: when the cutoff setting changes, an open entry whose new cutoff is still ahead uses the new time; if the new time has already passed for that entry, it closes at the earlier of its old cutoff or the new time's next occurrence. Never retroactive; a cutoff already due before the change still applies; always within 24 h of clock-in. On DST days, the cutoff is the first wall-clock occurrence after clock-in.
- Admin login: success clears that IP's failure count.

## Holidays (added 2026-12-01)
- `GET /api/admin/holidays?year=YYYY` (omit for all) → `{ holidays: [{ id, date, name, hours }] }` sorted by date.
- `POST /api/admin/holidays` `{ date, name, hours? (default 8) }` → 201 `{ holiday }`; `PATCH /api/admin/holidays/:id` (same fields) → `{ holiday }`; `DELETE /api/admin/holidays/:id` → 204. All audited (entity `holiday`). Errors: 409 `DUPLICATE_HOLIDAY`, 400 `INVALID_HOLIDAY` with `field`.
- **Eligibility:** an employee gets a holiday's hours if their `created_at` local date ≤ the holiday date AND they were active that day (`active` now, or `deactivated_at` local date > holiday date).
- **Holiday hours are paid but never count toward the weekly OT threshold.** Hours actually worked on a holiday count normally (no premium).
- Timesheet additions: top-level `holidays: [{date, name, hours}]` in range; per employee `holiday` (period total); per week `holiday`; per day `holiday_hours` and `holiday_name` (null if none). Existing `regular`/`overtime`/`total` stay **worked** hours; new per-employee `paid_total = regular + overtime + holiday`.
- payroll.csv columns become: `Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Overtime Hours,Holiday Hours,Total Hours` where Total Hours = Regular + Overtime + Holiday. punches.csv unchanged.
- `GET /api/kiosk/status` adds `holiday: { name } | null` for today's local date.
- Employee object adds `deactivated_at`.
- Details (agreed): per-day `holiday_hours` is 0 when unpaid; `holiday_name` non-null only when that employee is paid. Timesheet and payroll.csv include inactive employees owed holiday pay in range. Holiday `hours` accepts a number or numeric string; dates 2000–2100; `?year=` 4 digits else 400 `BAD_REQUEST`; optional `reason` goes to the audit row.

## Overtime on/off (added 2026-12-02)
- New setting `ot_enabled` (boolean, **default `false`**). PATCH accepts JSON `true`/`false` only; anything else → 400 `INVALID_SETTING` (`field: "ot_enabled"`). `ot_weekly_threshold_hours` is kept and validated as before, and used only when `ot_enabled` is true. Changes are audited like any setting.
- Reports use the setting **at request time** (any period, past or present, is recomputed).
- Timesheet adds top-level `ot_enabled`. When false: `ot_threshold: null`; every week and employee has `regular = total` (worked hours) and `overtime: 0`; `paid_total = regular + holiday`. Field shape is unchanged.
- payroll.csv when `ot_enabled` is false: `Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Holiday Hours,Total Hours` (no Overtime column; Total = Regular + Holiday). When true: unchanged (with Overtime Hours).
- Admin UI when off: no overtime anywhere (timesheets columns/labels/meta/print, exports text and column list, holidays help text, settings hints). Settings shows a "Calculate overtime" switch; the threshold field shows only when it is on (its value is kept). Dashboard and kiosk never show overtime.

## Pay rules + Excel timesheet (added 2026-12-02; supersedes rounding and all CSV exports)
**Settings** (replace `rounding_minutes`, which is removed: not returned, PATCH with it → 400 `INVALID_SETTING`):
- `close_time` "17:00" (every day except Friday) · `close_time_friday` "14:30" — HH:MM.
- `close_grace_minutes` 10 (whole 0–120; 0 = no early rounding).
- `lunch_minutes` 30 (whole 0–120; 0 = lunch rule off) · `lunch_after_hours` 6 (whole 0–24) · `lunch_after_hours_friday` 7 (whole 0–24; added 2026-12-21; 24 = never on Fridays in practice).

**Rules** (reports, Excel export and kiosk `hours_today` only; stored punches are never changed). Per employee per local day (entries grouped by clock-in local date; only closed entries whose clock-out is on that same date are rounded):
1. *End of day* — the day's **last** clock-out, with close = `close_time_friday` on Fridays else `close_time`: if it is in [close − grace, close) it becomes close − grace (4:50 / 2:20), but never earlier than that entry's (paid) clock-in. Clock-outs before close − grace, and at or after close, are paid as punched (changed 2026-12-18 by user: was ≥ close → close; now 5:20 → 5:20, an entry started after closing is paid as punched, and Fridays the same with 2:20/2:30).
2. *Lunch* — after rule 1, if the day's worked time is **more than** the threshold (`lunch_after_hours_friday` on Fridays, else `lunch_after_hours`; until 2026-12-21 Fridays had no lunch rule — changed by user so long Fridays such as staying late or a paid party get the lunch deducted), break = sum of gaps between that day's consecutive entries; if break < `lunch_minutes`, deduct (`lunch_minutes` − break) from the day.
- Weekly OT (when on), holiday hours and totals all use the paid (after-rules) hours. Open entries are not rounded.

**Timesheet response changes:** remove `rounding_minutes`; add `rules: { close_time, close_time_friday, close_grace_minutes, lunch_minutes, lunch_after_hours, lunch_after_hours_friday }` (the last added 2026-12-21). Per day: `hours` = paid hours after rules; add `punched_hours` (before rules), `lunch_deducted_minutes` (int, 0 if none), `clock_out_rounded: { entry_id, from, to } | null` (ISO times). Each entry in `entries` adds `paid_clock_out` (ISO; equals `clock_out` unless rounded; null if open). Week/employee totals use paid hours.

**Exports:** `GET /api/admin/export/payroll.csv` and `/punches.csv` are **removed** (404). The only export is
`GET /api/admin/export/timesheet.xlsx?start=YYYY-MM-DD&end=YYYY-MM-DD` (admin session; 400 `BAD_REQUEST` on bad dates) → `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="timesheet-<start>-to-<end>.xlsx"`. Generated without new npm dependencies. One sheet "Timesheet":
- Row 1 company name (bold, large); row 2 `Pay period: <Mon D> – <Mon D, YYYY>`; row 3 blank; row 4 header: `Employee`, one column per date in range (`Sun 11/29`; a holiday date adds its name on a second line), then `Worked`, `Holiday`, `Total` — or, when `ot_enabled`, `Regular`, `Overtime`, `Holiday`, `Total`.
- One row per timesheet employee (`Last, First`, sorted like the timesheet): paid hours per day (blank when 0), then the totals; `Total` = worked (or regular + overtime) + holiday. Last row `Total` sums every numeric column.
- Hours are numeric cells with format `0.00`; header and total rows bold with borders; header row and first column frozen; landscape, fit to one page wide.
- Clarifications (agreed 2026-12-02): a day that still has an open entry skips rule 1 (the gap before the open entry still counts as break). Lunch deduction is whole minutes, taken from the clock-in date first (an overnight shift's remainder from the next date; `lunch_deducted_minutes` reported on the date it came from); overnight shifts over the threshold get the rule too. `entry.hours` everywhere is punched (raw) hours; paid hours exist only in the timesheet and xlsx. Auto-closed 23:59 entries are treated like any last clock-out: since 2026-12-18 (user) they are paid up to the auto clock-out (e.g. 23:59), not to closing time; they stay flagged so a manager can fix them. xlsx Total row = SUM formulas with cached values; all text is inline strings, so text starting with "=" is never a formula.

## PTO bank (added 2026-12-10; merged onto Overtime switch + Pay rules/Excel)
PTO entry object: `{ id, employee_id, kind: 'add'|'use', date, hours, note|null, created_by_username|null, created_at, updated_at }`. Balances are numbers rounded to 2 decimals.
- Employee object gains `pto_balance` (list and detail).
- `GET /api/admin/employees/:id/pto` → `{ balance, entries }` sorted date desc, then id desc. 404 `NOT_FOUND` for unknown employee.
- `POST /api/admin/employees/:id/pto` `{ kind, date, hours, note?, confirm?, reason? }` → 201 `{ pto_entry, balance, warnings }`. Allowed for inactive employees too.
- `PATCH /api/admin/pto/:id` `{ date?, hours?, note?, confirm?, reason? }` (kind cannot change → 400 `INVALID_PTO` field `kind`) → `{ pto_entry, balance, warnings }`.
- `DELETE /api/admin/pto/:id` → 204 (no warnings check). All three audited: entity `pto`, actions `pto.create|pto.update|pto.delete`, before/after JSON, optional `reason`.
- Validation → 400 `INVALID_PTO` with `field`: `kind` ∈ add|use; `date` real YYYY-MM-DD in 2000–2100; `hours` number or numeric string, multiple of 0.25, use 0.25–24, add nonzero within −2000..2000; `note` ≤200 chars after trim (empty → null); combined `use` hours for one employee on one date ≤ 24.
- **Warnings (warn, then allow):** computed for the row as it would be saved. If any apply and `confirm` is not `true` → 409 `PTO_WARNINGS` `{ error, warnings }` and nothing is saved; resend with `confirm:true` to save (response repeats `warnings`). Each warning `{ code, message }`:
  - `NEGATIVE_BALANCE`: the change lowers the balance and the resulting balance < 0.
  - `HOLIDAY` (use only): the employee is paid a holiday on that date (holiday eligibility rule).
  - `WORKED` (use only): the employee has a non-deleted time entry whose clock-in local date is that date.
  - `SAME_DAY` (use only): the employee already has another `use` row on that date.
- **PTO hours are paid but never count toward the weekly OT threshold** (same as holidays). Only `kind='use'` rows are paid; `add` rows only change the balance.
- Timesheet additions: per day `pto_hours` (sum of use rows that date, 0 if none); per week `pto`; per employee `pto` (period total); `paid_total = regular + overtime + holiday + pto`. Employees (including inactive) with PTO use in range are included.
- **Excel timesheet** (`timesheet.xlsx`, see Pay rules): header gains `PTO` between `Holiday` and `Total` (`Worked, Holiday, PTO, Total`, or with `ot_enabled` `Regular, Overtime, Holiday, PTO, Total`); per-employee PTO = period `pto`; `Total` = worked (or regular + overtime) + holiday + PTO; the Total row sums it like every numeric column. Day cells stay paid **worked** hours (unchanged, blank when 0); the PTO totals cell is 0, not blank, when there is none. Employees (incl. inactive) with PTO use in range get a row. CSV exports stay removed. Kiosk unchanged (balances are admin-only).
- PTO and pay rules: closing-time rounding and lunch deduction apply only to punched hours; PTO hours are never changed by them. With `ot_enabled` false, `overtime` is 0 so `paid_total = regular + holiday + pto`.
- Details (agreed): PATCH with the row's own `kind` is accepted. On PATCH, HOLIDAY/WORKED/SAME_DAY are checked only when `date` changes or `hours` increases; NEGATIVE_BALANCE and the 24 h/day limit always apply. A PATCH that changes nothing (empty, or all values equal to current) → 200, `warnings: []`, no write, no audit row, `updated_at` unchanged. Warning order: NEGATIVE_BALANCE, HOLIDAY, WORKED, SAME_DAY. Over-24 h/day reports field `hours`. DELETE takes `reason` from body or `?reason=`.

## Start-of-day rule (added 2026-12-16; extends Pay rules)
**Settings** (all audited like any setting; key-value rows, no migration — defaults fill in when missing):
- `start_rule_enabled` true — JSON `true`/`false` only.
- `early_start_time` "08:00" (E) · `open_time` "08:30" (O) — HH:MM.
- `early_start_grace_minutes` 10 (G) · `late_window_minutes` 10 (W) — whole 0–120. (`late_penalty_minutes` removed 2026-12-18: not returned; PATCH with it → 400 `INVALID_SETTING`; a stored row from 0.1.4–0.1.6 is ignored/dropped.)
- Cross-check on the settings as they would be saved: E + G < O, else 400 `INVALID_SETTING` with `field` = the first of `early_start_time`, `early_start_grace_minutes`, `open_time` present in the PATCH body.

**Rule 0 — first clock-in** (applied before rules 1 and 2; reports, Excel export and kiosk `hours_today` only; stored punches never change). When enabled, per employee per local day (entries grouped by clock-in local date), take the day's **first** entry (earliest clock-in), open or closed. Let m = its local clock-in time truncated to the whole minute (8:30:59 counts as 8:30). Paid clock-in:
- m < E → E (before 8:00 → 8:00; rounded up only, never back).
- E ≤ m ≤ E + G → unchanged (actual clock-in, seconds kept; 8:07 pays from 8:07). Changed 2026-12-16 by user: no rounding back to 8:00.
- E + G < m ≤ O → O (8:11–8:30 → 8:30).
- O < m ≤ O + W → O + W (late, rounded to the end of the window: 8:31 → 8:40, 8:35 → 8:40, 8:40:59 → 8:40). Changed 2026-12-18 by user (was m + P). W = 0 → no late band (those clock-ins are paid as punched, seconds kept, no `clock_in_rounded`).
- When the paid clock-in is capped at the clock-out (below), `kind` stays the band's kind.
- m > O + W → unchanged (actual clock-in, seconds kept).
- Paid clock-in is never later than that entry's clock-out (the entry then counts 0). Same rule every day of the week. Other entries that day are unchanged.
- Rule 1 then rounds the last clock-out "never earlier than that entry's **paid** clock-in". Lunch gaps (rule 2) still use punched times (rule 0 only moves the first clock-in, so gaps are unaffected). Open entries still count 0 hours (as before); they only get `paid_clock_in` for display.

**Timesheet response:** `rules` gains the start-of-day keys above (five since 2026-12-18). Per day add `clock_in_rounded: { entry_id, from, to, kind } | null` (ISO times; null when disabled, no entries, or paid = punched to the millisecond); `kind` ∈ `early` (m < E), `open` (→ O), `late` (O < m ≤ O + W → O + W, the end of the late window). There is no `grace` kind: the E..E + G band is paid as punched. Each entry adds `paid_clock_in` (ISO; equals `clock_in` unless rounded). `hours`/totals/xlsx/kiosk `hours_today` use the paid times.

## Vacation bank (added 2026-12-16; separate from PTO)
User decisions: separate from PTO; taken in full (8 h) or half (4 h) days, always 8 h a day; paid; each employee has a yearly allowance in days that refills to the full amount on each anniversary of their hire date (no carryover). Schema: SCHEMA.md "Migration 005_vacation".
- **Employee object** gains `hire_date` (YYYY-MM-DD | null), `vacation_days_per_year` (number) and `vacation_balance` (days in the current vacation year as of today's local date; null when no hire_date or today is before it). POST/PATCH `/api/admin/employees` accept `hire_date` (real date 1950–2100 or null) and `vacation_days_per_year` (0–60, multiple of 0.5; number or numeric string) → else 400 with the existing employee validation error and `field`. Audited like other employee fields.
- Vacation entry object: `{ id, employee_id, kind: 'use'|'adjust', date, days, hours, note|null, created_by_username|null, created_at, updated_at }` (`hours` = days × 8 for use, 0 for adjust).
- Year object: `{ start, end, allowance_days, used_days, adjust_days, balance_days }` (dates YYYY-MM-DD inclusive; numbers to 1 decimal).
- `GET /api/admin/employees/:id/vacation` → `{ year, next_year, entries }`: `year` = the vacation year containing today (null without hire_date or before it); `next_year` = the following year, only when a row is dated in it, else null; `entries` sorted date desc, id desc. 404 `NOT_FOUND` unknown employee.
- `POST /api/admin/employees/:id/vacation` `{ kind, date, days, note?, confirm?, reason? }` → 201 `{ vacation_entry, year, warnings }` (`year` = the vacation year of the row's date, or null). `PATCH /api/admin/vacation/:id` `{ date?, days?, note?, confirm?, reason? }` (kind cannot change → 400 field `kind`; same kind accepted) → `{ vacation_entry, year, warnings }`. `DELETE /api/admin/vacation/:id` → 204 (reason from body or `?reason=`). Allowed for inactive employees. Audited: entity `vacation`, actions `vacation.create|update|delete`, before/after JSON, optional reason.
- Validation → 400 `INVALID_VACATION` with `field`: `kind` ∈ use|adjust; `date` real YYYY-MM-DD 2000–2100; `days`: use ∈ {0.5, 1}, adjust nonzero multiple of 0.5 within −60..60; `note` ≤ 200 after trim; combined `use` days for one employee on one date ≤ 1 (field `days`).
- **Warnings (warn, then allow)**, computed for the row as it would be saved; any present and `confirm` !== true → 409 `VACATION_WARNINGS { error, warnings }`, nothing saved. Each `{ code, message }`, in this order: `NO_HIRE_DATE` (employee has no hire date: balance can't be tracked), `BEFORE_HIRE` (date before hire_date), `OVER_ALLOWANCE` (the change lowers that year's balance and it ends < 0), `HOLIDAY` (use; paid holiday that date), `WORKED` (use; a non-deleted time entry with clock-in that local date), `SAME_DAY` (use; another vacation use row that date), `PTO_SAME_DAY` (use; a PTO use row that date). On PATCH, NO_HIRE_DATE/BEFORE_HIRE/HOLIDAY/WORKED/SAME_DAY/PTO_SAME_DAY only when `date` changes or `days` increases (a note-only edit never warns about them); OVER_ALLOWANCE is judged on the vacation year of the row's new date. An unchanged PATCH → 200, `warnings: []`, no write, no audit.
- Details (agreed): `days` accepts numeric strings (like PTO hours); `hire_date: ""` = null; employee field errors are the existing 400 `BAD_REQUEST` + `field`; unknown vacation id → 404 `NOT_FOUND`; `vacation_balance` is not written to audit rows.
- **Paid, never OT:** only `use` rows are paid, at days × 8 h. Timesheet per day `vacation_hours`, per week `vacation`, per employee `vacation`; `paid_total = regular + overtime + holiday + pto + vacation`. Employees (incl. inactive) with vacation use in range are included. Pay rules never change vacation hours.
- **Excel timesheet** and admin **Print summary**: `Vacation` column right after `PTO` (0, not blank, when none); `Total` includes it; Total row sums it. Kiosk unchanged (balances admin-only).
