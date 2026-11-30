# Deploy agent — `deploy/` (Windows install)

## Job
Make the app installable and self-running on a Windows 10/11 PC per `docs/SPEC.md` §Runtime layout. Target user is non-technical office staff following a README.

## Deliverables
- `deploy/windows/install.ps1`: checks/installs Node LTS (winget, fallback msg), copies app to `C:\Program Files\PunchClock`, `npm ci --omit=dev`, creates data dir `C:\ProgramData\PunchClock`, registers Windows service (bundle WinSW xml config; download WinSW exe at install time with SHA256 pin) running `node server\src\index.js` with `PUNCHCLOCK_DATA_DIR`, auto-start + restart on failure, opens firewall port 8080 for Private networks only (admin from LAN).
- `deploy/windows/kiosk-autostart.ps1`: creates a startup shortcut for the kiosk Windows user launching `msedge --kiosk http://localhost:8080/ --edge-kiosk-type=fullscreen --no-first-run`; optional: disable sleep/screensaver.
- `deploy/windows/uninstall.ps1`, `update.ps1` (stop service, back up DB, replace files, npm ci, start).
- `deploy/README.md`: step-by-step install, updating, where backups go, restoring a backup, testing the RFID reader in Notepad, troubleshooting.
- Only edit `deploy/**`. Scripts idempotent, require admin elevation check, clear messages. Lint PowerShell syntax if `pwsh` is available; otherwise review carefully.
- Assume app entry `node server/src/index.js`, env `PUNCHCLOCK_DATA_DIR`, `PORT`, health check `GET /api/health`.

## Final report format (≤15 lines)
Done / what was validated vs not (no Windows here) / open issues.

## Notes (agent-maintained, ≤20 lines)
- P1 done; P2 done (reset-admin helper, shared/ copy). Files: `windows/{install,update,restore,uninstall,kiosk-autostart,kiosk-launch,reset-admin}.ps1`, `common.ps1` (shared helpers + constants, dot-sourced), `PunchClock.xml` (WinSW template, `@NODE_EXE@ @APP_DIR@ @DATA_DIR@ @PORT@`), `.cmd` launchers (self-elevate; kiosk-autostart.cmd does not), `README.md`, `.gitattributes` (CRLF for cmd/ps1/xml).
- Scripts must stay PS 5.1-compatible and ASCII-only. Lint: pwsh 7.4.6 unpacked at /opt/pwsh (may vanish) via `[Parser]::ParseFile`; no PSScriptAnalyzer (gallery blocked).
- WinSW v2.12.0 `WinSW.NET461.exe`, SHA256 `B5066B7B...FC4F` pinned in common.ps1 (computed from 2 github.com downloads; WinSW publishes no checksums). Empty/FILL constant -> script prints hash and stops. Offline: `windows\bin\WinSW.NET461.exe`.
- Install state: `<install>\service\install-settings.json` {DataDir, Port, Firewall, FirewallProfile}; update/restore/kiosk-autostart read it.
- Service: LocalSystem, Automatic (not delayed), restart on failure (WinSW onfailure + sc.exe failure), logs `<data>\logs`, args `--disable-warning=ExperimentalWarning server\src\index.js`, NODE_ENV=production.
- Data dir ACL: SYSTEM + Administrators only (icacls). Safety backups (update/restore) in `<data>\safety-backups\{before-update,before-restore}-<ts>.db` (+ -wal/-shm). Restore deletes stale -wal/-shm.
- restore.ps1 lists *.db/*.sqlite in settings.backup_dir (read via node:sqlite), `<data>\backups`, safety-backups; checks header + PRAGMA quick_check + PunchClock tables.
- Kiosk: shortcut runs kiosk-launch.ps1 -> waits /api/health (180 s) -> Edge `--kiosk ... --edge-kiosk-type=fullscreen --no-first-run --user-data-dir=%LOCALAPPDATA%\PunchClock\EdgeKiosk --autoplay-policy=no-user-gesture-required`.
- update.ps1 keeps old files in `<ProgramFiles>\PunchClock-previous` and offers rollback (files + DB) if health fails.
- Copy-AppFiles (common.ps1, BUG-5) copies only the runtime manifest `$AppCopyDirs` (server\src, kiosk, admin, shared, deploy\windows) + package*.json, robocopy /XD `$DevDirNames` (test, screenshots, docs, ...) /XF CLAUDE.md .git*; then Remove-DevFiles deletes leftovers (top-level dev items, server\* except src, deploy\* except windows, nested test/screenshots/CLAUDE.md). Never deletes top-level node_modules, service\ or data. update.ps1 also cleans PunchClock-previous; rollback = Copy-AppFiles from it. Dry-run harness (stub robocopy under pwsh) gave 88 files incl. service/, app booted from it.
- reset-admin.ps1: lists admins (node:sqlite readOnly), username + masked password x2, runs CLI via ProcessStartInfo with CommandLineToArgvW quoting (PS 5.1 mangles `"` in native args); quoting round-trip tested with pwsh+node. README section 9.
- Not validated on real Windows yet (P4). Open: network-share backups need a non-LocalSystem service account (README explains).
