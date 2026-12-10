# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Session 3 (`claude/eager-goodall-huw0s5`, 12-10): PTO bank
- Started from GitHub default branch zealous-ptolemy (stale, 12-01) → built PTO there (contract, backend, admin-ui, QA round 3). User caught it at release time; merged practical-knuth (2a+2b: OT switch, pay rules, Excel export, exe/desktop/Setup) into this branch.
- PTO payroll.csv column moved to an Excel `PTO` column. Version 0.1.1 (user has Setup 0.1.0).
- Lesson (again): FIRST thing each session, `git fetch` and compare all `origin/claude/*` branches; don't trust the GitHub default branch until the user changes it.
- Fresh containers need `npm ci`; installer build needs `apt-get install -y nsis` (makensis) and `NODE_USE_ENV_PROXY=1` for the WinSW download. GitHub releases are blocked for this session type: hand the user the Setup .exe + notes.

## To resume
1. Read `memory/STATUS.md` only.
2. P4: user installs PunchClock-Setup-0.1.1.exe on the Windows PC; collect what they see (setup log in C:\ProgramData\PunchClock\logs, app log in %APPDATA%\PunchClock\logs).
3. Demo republish (now includes PTO if mock updated): `node demo/build.mjs <out>`, publish_files to slug 35ed189b-9937-4015-a7ff-99269a552925.
