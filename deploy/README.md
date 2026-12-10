# PunchClock: install guide for Windows

This guide sets up PunchClock on the front-office PC (the "kiosk PC"). Follow the steps in order.
It takes about 15 minutes. You need the Windows administrator password.

> **Install with `PunchClock-Setup-<version>.exe`.** Do not open files from inside the zip; always use Setup or Extract All.

PunchClock has two parts; Setup installs both:

- **PunchClock** (the app): the full-screen time clock staff see. It is its own program, not a web browser.
  Managers open the manager pages from it with **Ctrl+Shift+M**.
- **PunchClock server**: runs quietly in the background as a Windows service and keeps the data. It starts with
  Windows; nobody needs to open it.

Nothing else (no Node.js, no browser setup) has to be installed, and no internet connection is needed:
Setup contains everything.

**Quick reference**

| What | Where / how |
|---|---|
| Time clock (on the kiosk PC) | The **PunchClock** app: opens by itself when the kiosk user signs in; also Start menu > **PunchClock** |
| Manager pages (on the kiosk PC) | In the PunchClock app press **Ctrl+Shift+M** (or click the small gear) |
| Manager pages (from another office PC) | A web browser at `http://KIOSK-PC-NAME:8080/admin/` |
| Close the PunchClock app | **Ctrl+Shift+Q**, then **Yes** |
| Program | `C:\Program Files\PunchClock` (app in `app\PunchClock.exe`, server `PunchClockServer.exe`) |
| Data (database, backups, logs) | `C:\ProgramData\PunchClock` (Administrators only) |
| Scripts | `C:\Program Files\PunchClock\deploy\windows\` |
| Install / update | Run `PunchClock-Setup-<version>.exe` (same file for both) |
| Uninstall | Settings > Apps > Installed apps > **PunchClock** > Uninstall |

---

## 1. Before you start

- A Windows 10 or Windows 11 PC (64-bit) that stays on during work hours.
- A Windows account with administrator rights (to install).
- A second, **standard** Windows account for the kiosk screen, for example `Kiosk`
  (Settings > Accounts > Other users > Add account). Staff never need the admin account.
- The RFID badge reader plugged into a USB port.
- The PunchClock installer: one file named like `PunchClock-Setup-0.1.0.exe` (about 125 MB).
  (There is also a `.zip` for manual installs by technical staff: see [Appendix A](#appendix-a-manual-install-from-the-zip).
  You do not need it.)

## 2. Get the Setup file onto the kiosk PC

1. Copy `PunchClock-Setup-0.1.0.exe` to the kiosk PC, for example to the Desktop or the Downloads folder
   (USB stick, e-mail or download all work).
2. Sign in with the account you will use for the install (it needs the administrator password; see step 5 for which
   account to use if you want PunchClock to start automatically for the kiosk user right away).

## 3. Install with Setup

1. Double-click **`PunchClock-Setup-0.1.0.exe`**. Click **Yes** when Windows asks for permission
   (type the administrator password if asked).
   - If a blue **"Windows protected your PC"** box appears: click **More info** > **Run anyway**.
     This is expected: PunchClock is not digitally signed (signing certificates are costly), so Windows
     SmartScreen does not know it yet.
   - If Windows says **"This app has been blocked"** or **"Smart App Control blocked an app"**: Windows 11 Smart App
     Control only allows signed apps. See [Troubleshooting](#11-troubleshooting) ("Smart App Control") before going on.
2. **Welcome** page: click **Next**.
3. Setup installs PunchClock (a minute or two; the box shows each step). It:
   - checks the program files (fingerprints and a short test run of the server and the app),
   - copies everything to `C:\Program Files\PunchClock`,
   - creates the data folder `C:\ProgramData\PunchClock`,
   - sets up the PunchClock server as a Windows service that starts with Windows and restarts itself if it stops,
   - allows other office PCs to open the manager pages (port 8080, private networks only),
   - adds **PunchClock** to the Start menu for all users and to Settings > Apps (for uninstalling).
   When it says **"PunchClock is ready"**, click **Next**.
4. **Finish** page:
   - **Open PunchClock now** (ticked): opens the time clock when you click Finish. Then continue with section 4.
   - **Start PunchClock automatically when *NAME* signs in** (not ticked): tick it only if *NAME* is the kiosk
     Windows user (see step 5). It also keeps the PC awake (no sleep, screen-off or screensaver).
   - Click **Finish**.

If Setup shows an error, read the message: it says what went wrong, and the full log is in
`C:\ProgramData\PunchClock\logs\setup-<date>-<time>.log`. Fix the problem and run Setup again: running it again
is always safe (it repairs or updates PunchClock and never deletes data). See [Troubleshooting](#11-troubleshooting).

## 4. Create the first manager (admin) account

This works **only on the kiosk PC itself** and only the first time.

1. Open Start menu > **PunchClock**. The time clock opens full screen.
2. Press **Ctrl+Shift+M** (or click the small gear). The **PunchClock Manager** window opens.
3. Choose a username and a password (at least 8 characters). Write them down somewhere safe.
4. In the manager pages: open **Settings** (company name, week start day, pay period, backup folder)
   and **Employees** (add staff, scan their badges, set PINs).
5. Close the manager window (the X at the top right) to get back to the time clock.
   Close the PunchClock app with **Ctrl+Shift+Q** > **Yes**.

Every time the manager window opens, you sign in again; closing it signs you out.

## 5. Make the time clock start automatically

**Shortcut through Setup:** if you ran Setup while signed in **as the kiosk user** (typing the administrator
password when Windows asked) and ticked **"Start PunchClock automatically when *Kiosk* signs in"** on the Finish
page, this step is already done: go on with item 4 below. Otherwise:

1. Sign out of the admin account and sign in as the **kiosk** user (for example `Kiosk`).
2. Open File Explorer and go to `C:\Program Files\PunchClock\deploy\windows`.
3. Double-click **`kiosk-autostart.cmd`** (no administrator permission needed).
   It creates a **PunchClock** shortcut that runs at sign-in and one on the desktop,
   and turns off sleep, screen-off and the screensaver for this PC.
4. Sign out and sign in again as the kiosk user: PunchClock opens full screen.
   Right after a restart it may show **"Starting PunchClock..."** for up to a minute while the server starts.

What staff see: only the full-screen PunchClock time clock (no browser, no address bar). **Alt+F4** does not close it.

- **Close the app** (for maintenance): press **Ctrl+Shift+Q** and click **Yes**. Reopen it with the **PunchClock**
  desktop icon or from the Start menu.
- **Manager on the front-desk PC**: press **Ctrl+Shift+M** in the app (or click the gear). Close the manager window when done.
- **Sign in automatically** after a restart (optional): press Windows key + R, type `netplwiz`, press Enter,
  untick "Users must enter a user name and password", click OK and enter the kiosk user's password.
  (If the box is missing on Windows 11: Settings > Accounts > Sign-in options > turn off
  "For improved security, only allow Windows Hello sign-in", then try again.)
- Set **Windows Update active hours** to your office hours (Settings > Windows Update > Advanced options)
  so the PC does not restart during the work day.

**Managers on other office PCs** do not install anything: open a web browser (Edge, Chrome) at
`http://KIOSK-PC-NAME:8080/admin/` (the name is on the kiosk PC in Settings > System > About). Bookmark it.

## 6. Test the RFID badge reader (Notepad test)

Most badge readers act like a keyboard: they "type" the badge number.

1. Close the PunchClock app (Ctrl+Shift+Q) or do this as the admin user. Open **Notepad**.
2. Click inside Notepad and scan a badge.
3. Write down what you see:
   - Does a number appear? (If nothing happens, try another USB port, or the reader needs a driver/setup.)
   - Does the cursor jump to a **new line** after the number? (= the reader sends Enter. Either way works.)
   - Does the number have **leading zeros** (for example `0012345678`)? Is it the same every time you scan the same badge?
4. Scan two different badges and check the numbers are different.
5. Send these results to whoever set up PunchClock. Then, in the manager pages, add the badge to an
   employee with **Scan badge now**, and try clocking in on the time clock.

## 7. Backups (where your data is saved)

- PunchClock copies its database **every night** (default 02:00) and keeps the last 30 copies.
- Default folder: `C:\ProgramData\PunchClock\backups`. **Change it** in Manager > Settings > Backup folder
  to somewhere that survives a broken PC: a USB drive (for example `E:\PunchClock backups`) or a OneDrive folder
  (for example `C:\Users\Kiosk\OneDrive\PunchClock backups`). Use **Run backup now** to test it.
- Network folders (`\\server\share`): the PunchClock service runs as the Windows "Local System" account,
  which usually cannot write to a network share on a small office network. Use a USB drive or OneDrive folder,
  or ask your IT person to let the PC's account write to the share.
- Extra **safety backups** are made automatically before every update and every restore, in
  `C:\ProgramData\PunchClock\safety-backups`.
- The data folder can only be opened by administrators (it contains the security key and the database).

## 8. Restore a backup

Use this if data was deleted by mistake or the database is damaged. **Punches made after the backup was taken will be lost**
(PunchClock saves the current database first, so you can undo a restore the same way).

1. Sign in with the administrator account.
2. Open `C:\Program Files\PunchClock\deploy\windows` and double-click **`restore.cmd`**. Click **Yes**.
3. A numbered list of backups appears (newest first). Type the number of the one you want and press Enter.
   - Backup on a USB drive that is not listed? Open "Windows PowerShell (Admin)" and run:
     `& "C:\Program Files\PunchClock\deploy\windows\restore.ps1" -BackupFile "E:\PunchClock backups\FILE.db"`
4. Type `YES` to confirm. The server stops, the backup is put in place, and the server starts again.
   The PunchClock app shows "Starting PunchClock..." meanwhile and comes back by itself.

## 9. Forgot the admin password

This works **only on the kiosk PC**, signed in with the Windows administrator account. Staff punches keep working while you do it.

1. Open `C:\Program Files\PunchClock\deploy\windows` and double-click **`reset-admin.cmd`**. Click **Yes**.
2. It lists the existing admin accounts. Type the admin **username** and press Enter.
   (If you type a name that does not exist, it asks first, then creates a new admin with that name.)
3. Type the **new password** twice (at least 8 characters). Nothing appears on screen while you type; that is normal.
4. When you see **"Done."**, press **Ctrl+Shift+M** in the PunchClock app (or open `http://KIOSK-PC-NAME:8080/admin/`
   from another PC) and sign in with the new password.
   That admin is signed out on every other PC, and the reset is recorded in the audit log.

Manual way (technical staff): open **Windows PowerShell as administrator** and run

```powershell
$env:PUNCHCLOCK_DATA_DIR = 'C:\ProgramData\PunchClock'
& "C:\Program Files\PunchClock\PunchClockServer.exe" reset-admin USERNAME NEWPASSWORD
```

(Use your own data folder if PunchClock was installed with `-DataDir`. Avoid this way for passwords that contain
spaces or quotes; `reset-admin.cmd` handles those.)

## 10. Update to a new version

1. Copy the new `PunchClock-Setup-<new version>.exe` to the kiosk PC and double-click it (signed in with the
   administrator account; **More info** > **Run anyway** if SmartScreen asks).
2. The Welcome page says **"PunchClock is already installed ... Setup will update it"**. Click **Next**.
3. Setup checks the new files, closes the PunchClock app, stops the server, saves the database to
   `C:\ProgramData\PunchClock\safety-backups`, keeps the old program folder in `C:\Program Files\PunchClock-previous`,
   puts the new server, app and scripts in place and starts the server again. Your data and settings are kept.
4. If the new version does not start, Setup **puts the previous version back by itself** (program files and the
   database from before the update) and tells you so. Send the log it names to whoever supports PunchClock.
5. On the Finish page leave **Open PunchClock now** ticked, or sign the kiosk user out and in again.

Do the update outside work hours: the kiosk cannot take punches for the few minutes it takes.
(Manual update from the zip with `update.cmd`: see [Appendix A](#appendix-a-manual-install-from-the-zip).)

**Updating from an older version** (one that opened the time clock in Microsoft Edge, or used Node.js):
run the new Setup the same way (or `update.cmd` from the zip). It switches to the new layout, replaces the old **PunchClock Kiosk** (Edge)
shortcuts with **PunchClock** app shortcuts, and once the new version runs it deletes the old program files
(a copy stays in `PunchClock-previous`, so rollback still works). If the time clock does not open at sign-in
afterwards, run `kiosk-autostart.cmd` again as the kiosk user (step 5). Node.js is no longer needed; you may
remove it in Settings > Apps if nothing else uses it.

## 11. Troubleshooting

| Problem | What to do |
|---|---|
| App shows **"Can't reach the time clock server"** (or keeps showing "Starting PunchClock...") | The server is not running. Wait a minute after a restart and click **Retry**. Still failing: check the service (next row). |
| Is the server running? | Windows key + R > `services.msc` > find **PunchClock** > Status should be **Running**. If not: right-click > **Start** (or **Restart**). You can also open `http://localhost:8080/api/health` in a browser on the kiosk PC: it should show `"ok":true`. |
| Service will not start | Look at the newest files in `C:\ProgramData\PunchClock\logs` (as administrator): `PunchClockService.err.log`, `PunchClockService.out.log`, `PunchClockService.wrapper.log` (older versions wrote `PunchClock.*.log`). Send them to support. Running Setup again often fixes it. |
| Manager pages do not open from another PC | Use the kiosk PC's name: `http://KIOSK-PC-NAME:8080/admin/` (name is in Settings > System > About). The kiosk PC's network must be **Private**: Settings > Network & Internet > (Wi-Fi or Ethernet) > your network > **Private network**. On a company domain network, ask IT, or reinstall with `install.ps1 -FirewallProfile Private,Domain`. |
| Badge scan does nothing on the time clock | Do the Notepad test (step 6). Make sure the PunchClock app is in front (click it once). Check the badge is added to an employee in the manager pages. |
| Time clock does not open at sign-in | Run `kiosk-autostart.cmd` again **while signed in as the kiosk user**. Test with the **PunchClock** desktop icon. |
| No sound on punch | Check the PC volume and speakers. The app plays sound without needing a click. |
| "Port 8080 is already used" | Another program uses that port. Close it, or install with another port from the zip (Appendix A): open "Windows PowerShell (Admin)" in the extracted `deploy\windows` and run `.\install.ps1 -Port 8081` (then use `:8081` in the manager address on other PCs; the app finds the new port by itself; later Setup updates keep it). |
| Double-clicked `PunchClock.exe` (or `install.cmd`) inside the zip and **nothing happened** | Windows runs a file from inside a zip without the files next to it. Use `PunchClock-Setup-<version>.exe` instead (or, for the zip: right-click > **Extract All**, then use the extracted folder; [Appendix A](#appendix-a-manual-install-from-the-zip)). |
| Setup says it failed | Read the message and the last **ERROR** line in the Setup window. Full log: `C:\ProgramData\PunchClock\logs\setup-*.log` (newest). Fix the problem, then run Setup again (safe). If an **update** failed, Setup already put the previous version back. |
| "Windows protected your PC" when running Setup, a `.cmd`, `PunchClockServer.exe` or `PunchClock.exe` | Expected (the programs are not signed): click **More info** > **Run anyway**. For the zip: unblocking it before extracting (Appendix A) avoids most of these. |
| "Windows could not start ...PunchClockServer.exe", "The PunchClock app did not start", "This app has been blocked" or an antivirus alert | Windows 11 **Smart App Control** or an antivirus program blocked an unsigned PunchClock program. For an antivirus: allow (exclude) the folder `C:\Program Files\PunchClock`. Smart App Control (Windows Security > App & browser control > Smart App Control) only allows signed apps; it must be turned **off** to run PunchClock (Setup, the server and the app), and Windows cannot turn it back on without a reset, so decide with your IT person. Then run Setup again. |
| "... is damaged or was changed" / "The app folder is incomplete" | A file does not match `SHA256SUMS.txt`: the download or copy was incomplete. Copy/extract the whole release again. |
| "PunchClockServer.exe was not found" / "The PunchClock app folder was not found" | Use Setup. Or run the scripts from the extracted release folder, where `PunchClockServer.exe` and the `app` folder sit next to the `deploy` folder (do not move the `deploy\windows` folder elsewhere). |
| "A file may be in use" during install/update | Close the PunchClock app on every signed-in account (Ctrl+Shift+Q), or restart the PC, then run the script again. |
| "running scripts is disabled on this system" | Use the `.cmd` files instead of the `.ps1` files. If your company blocks scripts by policy, ask IT. |
| WinSW "security check" error | The service helper (included in Setup and the zip) did not match its expected fingerprint: the file is damaged. Download the release again; do not change the script unless you are technical (see comments in `common.ps1`). |
| Forgot the admin password | See [step 9](#9-forgot-the-admin-password). |
| Every install/update/restore writes a log | `C:\ProgramData\PunchClock\logs\setup-*.log` (Setup: everything), `install-*.log`, `update-*.log`, `restore-*.log`. Uninstall logs go to `%TEMP%`. |

## 12. Uninstall

Settings > Apps > Installed apps (Windows 10: Apps & features) > **PunchClock** > **Uninstall**, then click **Yes**.
This closes the PunchClock app and removes the service, firewall rule, PunchClock shortcuts (Start menu, desktop,
sign-in) and program files. **Your data is kept** in `C:\ProgramData\PunchClock` unless you tick
**"Also delete all time clock data"** (cannot be undone; you are asked again).

Without Setup (installed from the zip): double-click `C:\Program Files\PunchClock\deploy\windows\uninstall.cmd` and
type `YES`. To delete the data too, run `uninstall.ps1 -RemoveData` from "Windows PowerShell (Admin)".

---

## Appendix A: Manual install from the zip

For technical staff, or if Setup cannot be used. The zip `PunchClock-0.1.0-win-x64.zip` holds the same files as Setup.
**Do not open files from inside the zip; always use Setup or Extract All.** (`README.txt` in the zip says the same.)

1. Copy the `.zip` to the kiosk PC. Right-click it > **Properties**. If there is an **Unblock** box at the bottom,
   tick it and click **OK** (this stops Windows from warning about every file).
2. Right-click the `.zip` > **Extract All...** > choose `C:\PunchClock-setup` > **Extract**. You now have
   `C:\PunchClock-setup\PunchClock-0.1.0-win-x64\` with `PunchClockServer.exe`, an `app` folder and a `deploy` folder.
   Keep them together: the scripts look for them there.
3. **Install:** open its `deploy\windows` folder and double-click **`install.cmd`**, click **Yes** (and **More info** >
   **Run anyway** if SmartScreen asks). It does the same as Setup (section 3). When you see
   **"PunchClock is installed and running."** press any key. Then continue with section 4.
4. **Update:** extract the new zip to a **new** folder (for example `C:\PunchClock-new`), open its `deploy\windows`
   folder and double-click **`update.cmd`**. If the new version does not start, it asks
   **"Roll back to the previous version?"**: type `Y` to go back to the old version and the database from before the update.

Running `install.cmd` again is safe; it repairs the installation and never deletes data.

---

### For technical staff

- Scripts (`deploy\windows`): `install.ps1 [-Port 8080] [-InstallDir ...] [-DataDir ...] [-FirewallProfile Private[,Domain]] [-NoFirewall] [-ExePath ...] [-AppDir ...]`,
  `update.ps1 [-ExePath ...] [-AppDir ...] [-NoRollbackPrompt | -AutoRollback]` (exit 3 = failed and rolled back), `restore.ps1 [-BackupFile path] [-BackupDir path] [-Yes]`, `uninstall.ps1 [-RemoveData] [-Yes]`,
  `reset-admin.ps1 [-Username name]` (runs `PunchClockServer.exe reset-admin <user> <pass>` with `PUNCHCLOCK_DATA_DIR` from the install settings),
  `kiosk-autostart.ps1 [-DisableSleep] [-AllUsers | -ForSignedInUser] [-Remove] [-Port n]` (shortcuts to `app\PunchClock.exe`; removes old "PunchClock Kiosk" Edge shortcuts;
  `-ForSignedInUser` = admin run for the user signed in on the screen, used by Setup's Finish page).
- Setup (`PunchClock-Setup-<v>.exe`, NSIS, `deploy\installer\PunchClock.nsi`): unpacks the release to a temp folder and runs
  `deploy\installer\setup.ps1` with 64-bit Windows PowerShell; that runs `install.ps1` (port 8080, firewall Private), or
  `update.ps1 -AutoRollback` when the service and `service\install-settings.json` exist. Log `<data>\logs\setup-*.log`.
  Silent: `PunchClock-Setup-<v>.exe /S` (exit code 0 = OK). Registers `Uninstall PunchClock.exe` in Apps & features
  (HKLM 64-bit `...\Uninstall\PunchClock`); the uninstaller runs `uninstall.ps1 -Yes [-RemoveData]` (silent: `/S`, keeps data).
  Each `.cmd` runs the matching `.ps1` with `-ExecutionPolicy Bypass` (and asks for elevation where needed).
- Release layout: `PunchClockServer.exe`, `app\` (Electron app, `PunchClock.exe`), `SHA256SUMS.txt` (server + every file under `app/`),
  `README.md`, `deploy\windows\`. The scripts find `..\..\PunchClockServer.exe` and `..\..\app` (release), else `..\..\dist\PunchClockServer.exe`
  and `..\..\dist\desktop\PunchClock-win32-x64` (source checkout), or `-ExePath` / `-AppDir`. Listed files must match `SHA256SUMS.txt`.
- Installed layout (`C:\Program Files\PunchClock`): `PunchClockServer.exe`, `app\`, `SHA256SUMS.txt`, `deploy\windows\` (maintenance scripts),
  `service\` (`PunchClockService.exe` = WinSW, `PunchClockService.xml`, `install-settings.json`). Start menu shortcut
  `C:\ProgramData\Microsoft\Windows\Start Menu\Programs\PunchClock.lnk`.
- Service: WinSW v2.12.0 (`WinSW.NET461.exe`, SHA256 pinned in `common.ps1`) renamed to `service\PunchClockService.exe`,
  config generated from `deploy\windows\PunchClockService.xml`. Service name **PunchClock**. It runs `PunchClockServer.exe serve` as
  LocalSystem with `PUNCHCLOCK_DATA_DIR=C:\ProgramData\PunchClock`, `PORT=8080`; stop = Ctrl+C (clean database close).
  Logs `<data>\logs\PunchClockService.{out,err,wrapper}.log`. On first start the server unpacks its web files to `<data>\app\<version>-<hash>\`.
  Setup and the zip include it (`deploy\windows\bin\WinSW.NET461.exe`); without it the scripts download it.
- App (`app\PunchClock.exe`): `[--port=N] [--settings=FILE] [--windowed] [--dev] [--health-timeout=S] [--user-data-dir=DIR] [--version]`.
  Without options it reads the port from `..\service\install-settings.json` (else 8080), waits for `/api/health` (180 s) and opens the
  kiosk full screen. Per-user app data: `%APPDATA%\PunchClock`. Ctrl+Shift+M = manager window, Ctrl+Shift+Q = quit (asks), Alt+F4 blocked.
  `--windowed` is handy on a normal desktop PC.
- `PunchClockServer.exe` commands: `--version`, `--help`, `reset-admin <user> <pass>`, `db quick-check|backup-dir|admins <file>` (read-only;
  used by restore/reset-admin). Without `PUNCHCLOCK_DATA_DIR` it uses `<exe folder>\data`, so do not double-click it.
- Update from older layouts: Node.js-based (`server`, `node_modules`, ...) and the first single-exe layout (`PunchClock.exe` as the server,
  wrapper `service\PunchClock.exe`). `update.ps1` re-registers the service with the new wrapper and removes the old files after a healthy
  start; rollback mirrors `PunchClock-previous` back and re-registers the old wrapper.
- **Building the release** (any Windows, macOS or Linux machine with Node.js 22.13+ and internet for the first build;
  Setup also needs NSIS 3: `apt-get install nsis` / `makensis` on PATH), from the source folder:

  ```sh
  npm ci                              # once: build tools
  npm run build:exe                   # dist/PunchClockServer.exe + dist/SHA256SUMS.txt (unsigned)
  npm run build:desktop               # dist/desktop/PunchClock-win32-x64/ (PunchClock.exe + Electron files, unsigned)
  node deploy/build-installer.mjs     # dist/PunchClock-Setup-<version>.exe (main artifact; ~6 min LZMA)
  node deploy/package-release.mjs     # dist/PunchClock-<version>-win-x64.zip (+ the same as a folder; manual installs)
  ```

  `build-installer.mjs` downloads WinSW once into `deploy/windows/bin/` (git-ignored; checked against the SHA256 pinned in
  `common.ps1`; behind a proxy set `NODE_USE_ENV_PROXY=1` or pass `--winsw <file>`), stages the release in `dist/installer-stage/`
  and runs `makensis -WX`. Options: `--server`, `--app`, `--out`, `--winsw`, `--makensis <path>`, `--keep-stage`.

  `package-release.mjs` options: `--server <file>`, `--app <dir>`, `--out <dir>`, `--winsw <WinSW.NET461.exe>` (bundle the service helper for
  offline installs; must match the pinned SHA256; by default the `deploy/windows/bin/` copy is bundled when present). It keeps CRLF line endings in the scripts and removes older release folders/zips in
  the output folder. Details: `build/README.md`, `desktop/CLAUDE.md`.
- Stronger lockdown than the app's full-screen mode (no Ctrl+Alt+Del menu, no other apps): Windows "Assigned Access" (kiosk) settings, configured by IT.
