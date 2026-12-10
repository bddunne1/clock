# HTTP API Contract — orchestrator-owned

JSON in/out. Errors: `{ "error": "CODE", "message": "human text" }` with matching HTTP status. Times = UTC ISO strings; dates = `YYYY-MM-DD` (local). Hours = decimal numbers rounded to 2 places. Flags (`active`, `has_pin`, `clocked_in`, `auto_closed`, `flagged`) are JSON booleans. Validation errors may include `field`; 409/429 rate errors include `retry_after` (s).

## Kiosk (no login; IP-restricted to `kiosk_allowed_ips`, else 403 `FORBIDDEN_IP`)
- `GET /api/kiosk/status` → `{ company_name, announcement, server_time, confirm_seconds }`
- `POST /api/kiosk/punch` `{ method: "badge"|"pin", value: string }`
  - 200 → `{ action: "IN"|"OUT", time, entry_id, employee: { id, first_name, last_name }, message|null, announcement|null, hours_today }`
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

## PTO bank (added 2026-12-10)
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
- payroll.csv columns become: `Employee Code,Last Name,First Name,Period Start,Period End,Regular Hours,Overtime Hours,Holiday Hours,PTO Hours,Total Hours`, Total = Regular + Overtime + Holiday + PTO. Inactive employees with PTO use in range are included. punches.csv and kiosk unchanged (balances are admin-only).
- Details (agreed): PATCH with the row's own `kind` is accepted. On PATCH, HOLIDAY/WORKED/SAME_DAY are checked only when `date` changes or `hours` increases; NEGATIVE_BALANCE and the 24 h/day limit always apply. A PATCH that changes nothing (empty, or all values equal to current) → 200, `warnings: []`, no write, no audit row, `updated_at` unchanged. Warning order: NEGATIVE_BALANCE, HOLIDAY, WORKED, SAME_DAY. Over-24 h/day reports field `hours`. DELETE takes `reason` from body or `?reason=`.
