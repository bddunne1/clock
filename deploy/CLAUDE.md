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
- (empty — not started)
