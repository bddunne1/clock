# Deploy agent — `deploy/` (Windows install)

## Job
Make the app installable and self-running on a Windows 10/11 PC per `docs/SPEC.md` §Runtime layout. Target user is non-technical office staff following a README.

## Deliverables
- Release = server `PunchClockServer.exe` (Node SEA, `npm run build:exe`, see `build/README.md`) + desktop app folder (Electron, `npm run build:desktop`, see `desktop/CLAUDE.md`); no Node.js/browser setup on the PC. `npm run package` -> `dist/PunchClock-<v>-win-x64.zip` + folder.
- `deploy/windows/install.ps1`: copies server, `app\` and scripts to `C:\Program Files\PunchClock`, data dir `C:\ProgramData\PunchClock`, WinSW service (`service\PunchClockService.exe`) running `PunchClockServer.exe serve` with `PUNCHCLOCK_DATA_DIR`/`PORT`, auto-start + restart on failure, firewall 8080 Private only, all-users Start menu shortcut "PunchClock".
- `kiosk-autostart.ps1`: Startup + desktop shortcut "PunchClock" -> `<install>\app\PunchClock.exe` for the kiosk user (+ optional no-sleep).
- `update.ps1` (migrates older layouts, stop, back up DB, swap files, re-register service, start, health, rollback), `restore.ps1`, `reset-admin.ps1` (server `db ...` / `reset-admin` subcommands), `uninstall.ps1`.
- `deploy/README.md`: install, app usage (Ctrl+Shift+M / Ctrl+Shift+Q), updating, backups, restore, RFID Notepad test, troubleshooting.
- Only edit `deploy/**`. Scripts idempotent, admin elevation check, PS 5.1, ASCII, CRLF. Lint with `pwsh` if available.
- Health check `GET /api/health`.

## Final report format (≤15 lines)
Done / what was validated vs not (no Windows here) / open issues.

## Notes (agent-maintained, ≤20 lines)
- 2026-12-07 (2) standalone app: server renamed `PunchClockServer.exe`, Electron app in `app\`, WinSW wrapper `service\PunchClockService.exe` (+ `.xml`; logs `<data>\logs\PunchClockService.{out,err,wrapper}.log`). Edge kiosk + `kiosk-launch.ps1` removed. Service name still `PunchClock`.
- Files: `windows/{install,update,restore,uninstall,kiosk-autostart,reset-admin}.ps1`, `common.ps1` (constants + helpers, dot-sourced), `PunchClockService.xml` (WinSW template `@EXE@ @APP_DIR@ @DATA_DIR@ @PORT@`), `.cmd` launchers, `README.md`, `package-release.mjs`, `.gitattributes` (CRLF cmd/ps1/xml).
- Release: `node deploy/package-release.mjs [--server --app --out --winsw]` -> folder + zip `PunchClock-<v>-win-x64/`: PunchClockServer.exe, app/** (from dist/desktop/PunchClock-win32-x64), SHA256SUMS.txt (server + every app/ file), README.md, deploy/windows/**. Fails clearly if either build is missing; removes old `PunchClock-*-win-x64[.zip]` in out dir. Zip written per file to an fd (deflate 6, no zip64, 32-bit size/offset checks): 0.1.0 = 177 MiB, 45 entries, ~16 s. Verified unzip -t, python zipfile + all hashes, sha256sum -c.
- Scripts find server: `-ExePath`, `..\..\PunchClockServer.exe`, `..\..\dist\PunchClockServer.exe`; app: `-AppDir`, `..\..\app`, `<exe dir>\app`, `..\..\dist\desktop\PunchClock-win32-x64`. Assert-ExeChecksum (SUMS next to exe) + Assert-AppChecksums ("app/" lines of SUMS in app's parent; warn if none) + `--version` runs (app failure = warning only, e.g. Smart App Control).
- Installed: `PunchClockServer.exe`, `app\`, `SHA256SUMS.txt` (server + verified app lines, re-checked after copy), `deploy\windows\`, `service\` (wrapper, xml, install-settings.json - the app reads Port from `..\service\install-settings.json`). Start menu `CommonPrograms\PunchClock.lnk`.
- Stop-PCApp kills every `PunchClock.exe` whose path is under `<install>\app\` (any user, CIM) before copy/rollback/uninstall; scripts tell which users must reopen the app.
- Service: Register-PCService (Find-WrapperExe: new wrapper, else legacy `service\PunchClock.exe` with its xml) + sc.exe failure actions; Remove-PCService tries all wrappers then sc delete. install AND update always re-register.
- update.ps1: checks -> Stop-PCApp + stop svc + before-update DB backup -> /MIR install -> PunchClock-previous -> Remove-PCService -> Copy-ProgramFiles + Get-WinSW + config + Register -> health -> Remove-LegacyAppFiles (Node items, root PunchClock.exe = old server, service\PunchClock.exe/.xml) -> Start menu + Update-KioskShortcuts (each "PunchClock Kiosk.lnk" in common/any profile Startup/Desktop/OneDrive Desktop replaced by "PunchClock.lnk"). Rollback: Remove svc, /MIR previous back, Register old wrapper, drop Start menu link if no app, DB restore.
- kiosk-autostart: Startup + desktop "PunchClock.lnk" (target app exe, workdir app\, icon exe,0; `--port=N` only with -Port), removes old Edge links + `%LOCALAPPDATA%\PunchClock\EdgeKiosk`; -AllUsers/-Remove/-DisableSleep kept.
- Exe calls via Invoke-PCExe (ProcessStartInfo, CommandLineToArgvW quoting, UTF-8 redirect, optional timeout). WinSW v2.12.0 `WinSW.NET461.exe` SHA256 `B5066B7B...FC4F` pinned; offline `windows\bin\`.
- No pwsh here: 2026-12-07 changes checked only by review + python balance/undefined-var/function cross-ref script. Lint with `[Parser]::ParseFile` when pwsh exists.
- Not validated on real Windows (P4): WinSW log names, Electron `--version` via redirected stdout, Stop-PCApp across sessions, shortcut migration, SmartScreen/Smart App Control on both exes. Open: network-share backups need a non-LocalSystem account.
