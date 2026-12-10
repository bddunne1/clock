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
- 2026-12-08 Setup exe: `node deploy/build-installer.mjs` (npm script `installer`, orchestrator adds to package.json) -> `dist/PunchClock-Setup-<v>.exe` (NSIS 3.09 `makensis -WX`, LZMA solid; 0.1.0 = 124 MiB, ~6.5 min). Main install path in README; zip = Appendix A (manual). Not run on Windows yet (no Wine).
- Files: `release-lib.mjs` (collectRelease/writeFolder/ensureWinSW/scriptBytes/readmeTxt; shared), `package-release.mjs` (zip only; auto-bundles cached WinSW), `build-installer.mjs`, `installer/PunchClock.nsi`, `installer/setup.ps1`, `.gitignore` (`windows/bin/`), `windows/*` scripts, README.md.
- WinSW: build downloads to `deploy/windows/bin/WinSW.NET461.exe` (git-ignored) and checks the pin parsed from common.ps1; always in Setup, in the zip when cached. Proxy: `NODE_USE_ENV_PROXY=1` or `--winsw`.
- Release content (zip and Setup payload): PunchClockServer.exe, app/**, SHA256SUMS.txt, README.md, README.txt (5 lines CRLF: use Setup or Extract All), deploy/windows/** (+bin/WinSW); Setup adds deploy/installer/setup.ps1.
- Setup flow: .onInit checks 64-bit (RunningX64), AtLeastWin10, admin, mutex; Welcome text says install vs update (settings file exists). Section: File /r to `$PLUGINSDIR\release`, nsExec::ExecToLog `$WINDIR\Sysnative\...\powershell.exe -NonInteractive -File setup.ps1 -InstallDir -LogPathFile`; non-zero -> MessageBox with `<data>\logs\setup-*.log`, Abort, finish page skipped. Success -> `Uninstall PunchClock.exe` + HKLM(64) Uninstall\PunchClock (DisplayIcon app exe, EstimatedSize, NoModify/NoRepair, QuietUninstallString).
- setup.ps1: transcript `setup-<ts>.log`; service+settings -> `update.ps1 -AutoRollback` (exit 3 = rolled back OK) else `install.ps1` (saved Port/DataDir/firewall reused if settings exist). Child scripts called with `&` (their `exit` sets LASTEXITCODE).
- Finish: "Open PunchClock now" = `explorer.exe <app exe>` (unelevated, desktop user). Autostart checkbox (label has WTS session user name, resized to 2 lines in show func) runs `kiosk-autostart.ps1 -ForSignedInUser -DisableSleep`: explorer.exe owner SID in this session; other user -> Startup/Desktop from HKU\<sid> User Shell Folders (unexpanded, %USERPROFILE% = ProfileList path), screensaver in HKU.
- Uninstaller: custom page (checkbox "Also delete all time clock data", confirm box), copies `deploy\windows\*.ps1` to `$PLUGINSDIR` and runs `uninstall.ps1 -Yes [-RemoveData]`; uninstall.ps1 removes the HKLM entry (Remove-PCUninstallEntry); install/update set DisplayVersion if entry exists (Update-PCUninstallEntry).
- Older notes: server `PunchClockServer.exe`, Electron app `app\`, WinSW `service\PunchClockService.exe` (+xml, logs `<data>\logs\PunchClockService.*.log`), service name `PunchClock`. Scripts find server/app via `-ExePath/-AppDir`, `..\..\`, `..\..\dist\...`; checksums via SHA256SUMS.txt; `--version` test runs (app failure = warning).
- update.ps1: backup DB -> PunchClock-previous -> re-register service -> health -> legacy cleanup -> shortcuts; rollback mirrors previous back + DB restore (prompt, `-AutoRollback`, or `-NoRollbackPrompt` = never).
- Stop-PCApp kills app processes under `<install>\app\` (any user). Exe calls via Invoke-PCExe. WinSW v2.12.0 SHA256 `B5066B7B...FC4F`.
- No pwsh here (downloading portable pwsh was denied): PS checked by review + python balance/function cross-ref only. Lint with `[Parser]::ParseFile` when pwsh exists.
- Not validated on Windows (P4): the whole Setup run (nsExec output, Sysnative PS, explorer launch, -ForSignedInUser, uninstaller), WinSW logs, Stop-PCApp across sessions, SmartScreen/Smart App Control on Setup + both exes. Open: network-share backups need a non-LocalSystem account; exes unsigned.
