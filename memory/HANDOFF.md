# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Sessions 2a + 2b ran in parallel on different branches — merged 2026-12-08
- 2a (`claude/wizardly-brown-v6rmvm`, 12-02): demo artifact (`demo/`), OneDrive backups decision, overtime switch, pay rules, Excel timesheet export (CSV removed).
- 2b (`claude/practical-knuth-mlv252`, 12-07/08): server exe (Node SEA, `build/`), Electron desktop app (`desktop/`, agent `desktop`), deploy switched to exes, one-file NSIS Setup.exe. 2b started from the 12-01 branch so its first Setup shipped the old CSV export; user noticed → merged 2a into 2b.
- Lesson: before packaging/releasing, `git fetch` and check all `origin/claude/*` branches for newer work.
- Fresh containers need `npm ci`; installer build needs `apt-get install -y nsis` (makensis) and `NODE_USE_ENV_PROXY=1` for the WinSW download.

## To resume
1. Read `memory/STATUS.md` only.
2. P4: user installs PunchClock-Setup.exe on the Windows PC; collect what they see (setup log in C:\ProgramData\PunchClock\logs, app log in %APPDATA%\PunchClock\logs).
3. Demo republish: rebuild `node demo/build.mjs <out>`, publish_files to slug 35ed189b-9937-4015-a7ff-99269a552925.
