# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Session 5 (`claude/great-knuth-797255`, 12-16): start-of-day pay rule → 0.1.4
- Started on a branch cut from eager-goodall (0.1.1) because root CLAUDE.md named it; user caught it. Merged trusting-gates-cy2ta8 (0.1.2 Pay rules row + PAY-RULES.md, 0.1.3 kiosk repeat-read buffer). Root CLAUDE.md Git line now says: fetch + compare every branch's version first, update the line at session end.
- Start-of-day rule (API.md "Start-of-day rule"): first clock-in only, every day. <8:00→8:00, 8:00–8:10 as punched (user: never round back), 8:11–8:30→8:30, 8:31–8:40→+10 min, later as punched. 6 settings + switch, admin preview, Pay rules row lines (late amber). QA round 4 (no logic bugs; UX-1 fixed).
- User doc (Claude Doc): https://claude.ai/artifact/PvVVahNijxU2TkD5eV9kEX. Repo guide: docs/PAY-RULES.md (Rule 0).
- User warned twice: docking may violate FLSA; past timesheets recalc on install.
- Build: `apt-get install -y nsis`, `NODE_USE_ENV_PROXY=1`, `npm run build:exe && npm run build:desktop && npm run installer` (~5 min). qa4 e2e needs TZ=America/Chicago (set in npm script).

- Then (same session): desktop print preview (desktop/app/print*.cjs, preview.*; Win11 dialog shows no preview for desktop apps) + Timesheets Print summary/Print detail (admin/js/print-summary.js, admin/print.css). Setup 0.1.5 zip sent. Not yet tried on a real Windows PC.
- Dropped from STATUS backlog for space: optional validation close_time ≥ grace (00:00 close zeroes days).

- Then: detail print without signatures, continuous flow (0b36bbb); vacation bank (API.md "Vacation bank", migration 005; server/src/lib/vacation.js, admin/js/vacation.js). QA5 clean. Setup 0.1.6 zip sent.
- Holiday eligibility stays on created_at (user, 12-16). Holiday row of dashes prints for employees not paid that holiday (cosmetic).

- 12-18: late band now rounds to 8:40 (user); setting late_penalty_minutes removed (OBSOLETE_KEYS). User doc updated. Setup 0.1.7 zip sent.
- App closed overnight: log said "windows session-end" → likely Windows Update restart; app only autostarts at sign-in. Offered installer checkboxes (autologon, no auto-restart); unanswered.

- 12-18: Print summary/detail printed the same (whole page) via preview Print…; fixed in desktop/app/print.cjs printAsPreviewed. Setup 0.1.8 zip sent. Not tried on real Windows.

- 12-18: end of day: ≥ closing paid as punched, 4:50–4:59 → 4:50 kept, Fri same; user chose auto clock-outs paid to 23:59 (flagged). Delete punches: Time entries, Timesheets punch list, Edit box. Setup 0.1.9 zip sent.

- 12-21: admin lists newest first; Friday lunch rule when worked > lunch_after_hours_friday (7 h; user, after a Christmas party Friday paid without lunch). qa4 e2e fixed for Mondays. Setup 0.1.10 zip sent. Open offers: installer autologon/no-restart; OneDrive auto-update.

- 12-23: kiosk clock-out no longer shows "x.xx hours today" (API still returns it). Setup 0.1.11 zip sent.

## To resume
1. Read `memory/STATUS.md`; `git fetch` and compare all `origin/claude/*` package.json versions.
2. User installs Setup 0.1.11, enters hire dates + vacation days/year, records vacation already taken; check print preview and Print summary/detail. Then P4.
3. Open: demo kiosk hours_today (demo/demo-mock.js) ignores the start rule; GitHub default branch still stale.
