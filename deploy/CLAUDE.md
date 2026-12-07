# Deploy agent — `deploy/` (Windows install)

## Job
Make the app installable and self-running on a Windows 10/11 PC per `docs/SPEC.md` §Runtime layout. Target user is non-technical office staff following a README.

## Deliverables
- App ships as one `PunchClock.exe` (Node SEA, built by `npm run build:exe`, see `build/README.md`); no Node.js on the PC. Release zip: `npm run package` -> `dist/PunchClock-<v>-win-x64.zip`.
- `deploy/windows/install.ps1`: copies exe + scripts to `C:\Program Files\PunchClock`, data dir `C:\ProgramData\PunchClock`, WinSW service running `PunchClock.exe serve` with `PUNCHCLOCK_DATA_DIR`/`PORT`, auto-start + restart on failure, firewall 8080 Private only.
- `kiosk-autostart.ps1` / `kiosk-launch.ps1`: Edge `--kiosk` startup shortcut for the kiosk user.
- `update.ps1` (stop, back up DB, swap exe, start, health, rollback), `restore.ps1`, `reset-admin.ps1` (exe `db ...` / `reset-admin` subcommands), `uninstall.ps1`.
- `deploy/README.md`: install, updating, backups, restore, RFID Notepad test, troubleshooting.
- Only edit `deploy/**`. Scripts idempotent, admin elevation check, PS 5.1, ASCII, CRLF. Lint with `pwsh` if available.
- Health check `GET /api/health`.

## Final report format (≤15 lines)
Done / what was validated vs not (no Windows here) / open issues.

## Notes (agent-maintained, ≤20 lines)
- 2026-12-07 switched to single exe `PunchClock.exe` (Node SEA; DECISIONS last line). Deliverables list above is outdated (still says Node/npm ci); orchestrator to refresh it.
- Files: `windows/{install,update,restore,uninstall,kiosk-autostart,kiosk-launch,reset-admin}.ps1`, `common.ps1` (helpers + constants, dot-sourced), `PunchClock.xml` (WinSW template `@EXE@ @APP_DIR@ @DATA_DIR@ @PORT@`, args `serve`), `.cmd` launchers, `README.md`, `package-release.mjs`, `.gitattributes` (CRLF cmd/ps1/xml).
- Release: `node deploy/package-release.mjs [--exe --out --winsw]` -> `dist/PunchClock-<v>-win-x64.zip` + same folder: top dir with PunchClock.exe, SHA256SUMS.txt (exe only), README.md, deploy/windows/** (CRLF enforced, ASCII checked, bin/ only via --winsw hash-checked). Hand-written zip (deflate, no zip64), verified with unzip -t + python zipfile. Needs root package.json `"package"` script (orchestrator).
- Scripts find exe: `-ExePath`, else `..\..\PunchClock.exe`, else `..\..\dist\PunchClock.exe`. Assert-ExeChecksum vs SHA256SUMS.txt next to exe (warn if absent), Get-PCExeVersion (`--version`) before touching anything.
- Installed: `<install>\PunchClock.exe`, `SHA256SUMS.txt` (written by Copy-ProgramFiles), `deploy\windows\` (scripts; kiosk shortcut path unchanged), `service\` (WinSW renamed `PunchClock.exe` = wrapper, xml, install-settings.json). Two PunchClock.exe processes is expected (wrapper + app); renaming the wrapper would change WinSW log names, not done.
- Exe calls go through Invoke-PCExe (ProcessStartInfo, CommandLineToArgvW quoting, UTF-8 stdout/stderr redirect, PUNCHCLOCK_DATA_DIR env). Invoke-PCDb = `db quick-check|backup-dir|admins` (restore, reset-admin); reset-admin.ps1 runs `reset-admin <user> <pass>`.
- Scripts must stay PS 5.1-compatible and ASCII-only. No pwsh here now (running a downloaded pwsh was refused); 2026-12-07 changes only reviewed + bracket/quote balance script. Lint with `[Parser]::ParseFile` when pwsh exists.
- WinSW v2.12.0 `WinSW.NET461.exe`, SHA256 `B5066B7B...FC4F` pinned in common.ps1. Empty/FILL -> prints hash and stops. Offline: `windows\bin\WinSW.NET461.exe`.
- Service: LocalSystem, Automatic, restart on failure (WinSW onfailure + sc.exe failure), logs `<data>\logs`, NODE_ENV=production, stop = Ctrl+C (20 s). Data dir ACL SYSTEM + Administrators (exe unpacks web files to `<data>\app\`).
- install.ps1: exe check -> stop svc (+ before-install DB backup) -> Copy-ProgramFiles -> data dir -> re-register service -> firewall/start/health -> Remove-LegacyAppFiles if old Node files exist.
- update.ps1: exe check -> stop + before-update backup -> robocopy /MIR whole install dir to `PunchClock-previous` (incl. service\, node_modules for legacy) -> Copy-ProgramFiles + Get-WinSW + Write-ServiceConfig -> start/health -> remove legacy (server kiosk admin shared node_modules package*.json). Rollback = /MIR previous back + DB restore.
- restore.ps1 lists *.db/*.sqlite in backup_dir (exe `db backup-dir`), `<data>\backups`, safety-backups; checks header + `db quick-check` (ok|3).
- Kiosk: shortcut runs kiosk-launch.ps1 -> waits /api/health (180 s) -> Edge kiosk flags (unchanged).
- Not validated on real Windows (P4). Open: Smart App Control blocks unsigned exe (README explains); network-share backups need a non-LocalSystem account.
