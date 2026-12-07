# PunchClock: install guide for Windows

This guide sets up PunchClock on the front-office PC (the "kiosk PC"). Follow the steps in order.
It takes about 15 minutes. You need the Windows administrator password.

PunchClock has two parts, both in the release folder:

- **PunchClock** (the app): the full-screen time clock staff see. It is its own program, not a web browser.
  Managers open the manager pages from it with **Ctrl+Shift+M**.
- **PunchClock server**: runs quietly in the background as a Windows service and keeps the data. It starts with
  Windows; nobody needs to open it.

Nothing else (no Node.js, no browser setup) has to be installed. An internet connection is needed once, to
download the small Windows service helper (WinSW), unless the release folder already contains
`deploy\windows\bin\WinSW.NET461.exe`.

**Quick reference**

| What | Where / how |
|---|---|
| Time clock (on the kiosk PC) | The **PunchClock** app: opens by itself when the kiosk user signs in; also Start menu > **PunchClock** |
| Manager pages (on the kiosk PC) | In the PunchClock app press **Ctrl+Shift+M** (or click the small gear) |
| Manager pages (from another office PC) | A web browser at `http://KIOSK-PC-NAME:8080/admin/` |
| Close the PunchClock app | **Ctrl+Shift+Q**, then **Yes** |
| Program | `C:\Program Files\PunchClock` (app in `app\PunchClock.exe`, server `PunchClockServer.exe`) |
| Data (database, backups, logs) | `C:\ProgramData\PunchClock` (Administrators only) |
| Scripts | `C:\Program Files\PunchClock\deploy\windows\` (and `deploy\windows\` in the release folder) |

---

## 1. Before you start

- A Windows 10 or Windows 11 PC (64-bit) that stays on during work hours.
- A Windows account with administrator rights (to install).
- A second, **standard** Windows account for the kiosk screen, for example `Kiosk`
  (Settings > Accounts > Other users > Add account). Staff never need the admin account.
- The RFID badge reader plugged into a USB port.
- The PunchClock release: a file named like `PunchClock-0.1.0-win-x64.zip` (about 180 MB). It contains
  `PunchClockServer.exe`, an `app` folder (the PunchClock app), `SHA256SUMS.txt`, this `README.md` and the
  `deploy\windows` scripts.

## 2. Unpack the files

1. Copy the PunchClock `.zip` file to the kiosk PC, for example to the Desktop.
2. Right-click the `.zip` file > **Properties**. If there is an **Unblock** box at the bottom, tick it and click **OK**.
   (This stops Windows from warning about every file.)
3. Right-click the `.zip` file > **Extract All...** > choose `C:\PunchClock-setup` > **Extract**.
   You now have `C:\PunchClock-setup\PunchClock-0.1.0-win-x64\` with `PunchClockServer.exe`, an `app` folder and a
   `deploy` folder in it. Keep them together: the scripts look for them there.

## 3. Install

1. Open `C:\PunchClock-setup\PunchClock-0.1.0-win-x64\deploy\windows` (the folder that contains `install.cmd`).
2. Double-click **`install.cmd`**. Click **Yes** when Windows asks for permission.
   - If a blue **"Windows protected your PC"** box appears: click **More info** > **Run anyway**.
     This is expected: PunchClock is not digitally signed (signing certificates are costly), so Windows
     SmartScreen does not know it yet. The installer checks every program file against `SHA256SUMS.txt` first.
3. Wait (a minute or two). The installer:
   - checks the program files (fingerprints and a short test run of the server and the app),
   - copies everything to `C:\Program Files\PunchClock`,
   - creates the data folder `C:\ProgramData\PunchClock`,
   - sets up the PunchClock server as a Windows service that starts with Windows and restarts itself if it stops,
   - allows other office PCs to open the manager pages (port 8080, private networks only),
   - adds **PunchClock** to the Start menu for all users.
4. When you see **"PunchClock is installed and running."** press any key to close the window.

If it shows **ERROR**, read the message: it says what to do. See [Troubleshooting](#11-troubleshooting).
Running `install.cmd` again is safe; it repairs the installation and never deletes data.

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

1. Unpack the new release `.zip` to a **new** folder (see step 2, including **Unblock**), for example `C:\PunchClock-new`.
2. Open its `deploy\windows` folder and double-click **`update.cmd`**. Click **Yes**
   (and **More info** > **Run anyway** if SmartScreen asks).
3. The updater checks the new files, closes the PunchClock app, stops the server, saves the database to
   `safety-backups`, keeps the old program folder in `C:\Program Files\PunchClock-previous`, puts the new
   server, app and scripts in place and starts the server again.
4. If the new version does not start, it asks **"Roll back to the previous version?"**: type `Y` to go back
   to the old version and the database from before the update.
5. Open the PunchClock app again on the kiosk: sign the kiosk user out and in, or use the **PunchClock** desktop icon.

Do the update outside work hours: the kiosk cannot take punches for the few minutes it takes.

**Updating from an older version** (one that opened the time clock in Microsoft Edge, or used Node.js):
use `update.cmd` the same way. It switches to the new layout, replaces the old **PunchClock Kiosk** (Edge)
shortcuts with **PunchClock** app shortcuts, and once the new version runs it deletes the old program files
(a copy stays in `PunchClock-previous`, so rollback still works). If the time clock does not open at sign-in
afterwards, run `kiosk-autostart.cmd` again as the kiosk user (step 5). Node.js is no longer needed; you may
remove it in Settings > Apps if nothing else uses it.

## 11. Troubleshooting

| Problem | What to do |
|---|---|
| App shows **"Can't reach the time clock server"** (or keeps showing "Starting PunchClock...") | The server is not running. Wait a minute after a restart and click **Retry**. Still failing: check the service (next row). |
| Is the server running? | Windows key + R > `services.msc` > find **PunchClock** > Status should be **Running**. If not: right-click > **Start** (or **Restart**). You can also open `http://localhost:8080/api/health` in a browser on the kiosk PC: it should show `"ok":true`. |
| Service will not start | Look at the newest files in `C:\ProgramData\PunchClock\logs` (as administrator): `PunchClockService.err.log`, `PunchClockService.out.log`, `PunchClockService.wrapper.log` (older versions wrote `PunchClock.*.log`). Send them to support. Running `install.cmd` again often fixes it. |
| Manager pages do not open from another PC | Use the kiosk PC's name: `http://KIOSK-PC-NAME:8080/admin/` (name is in Settings > System > About). The kiosk PC's network must be **Private**: Settings > Network & Internet > (Wi-Fi or Ethernet) > your network > **Private network**. On a company domain network, ask IT, or reinstall with `install.ps1 -FirewallProfile Private,Domain`. |
| Badge scan does nothing on the time clock | Do the Notepad test (step 6). Make sure the PunchClock app is in front (click it once). Check the badge is added to an employee in the manager pages. |
| Time clock does not open at sign-in | Run `kiosk-autostart.cmd` again **while signed in as the kiosk user**. Test with the **PunchClock** desktop icon. |
| No sound on punch | Check the PC volume and speakers. The app plays sound without needing a click. |
| "Port 8080 is already used" | Another program uses that port. Close it, or install with another port: open "Windows PowerShell (Admin)" in `deploy\windows` and run `.\install.ps1 -Port 8081` (then use `:8081` in the manager address on other PCs; the app finds the new port by itself). |
| "Windows protected your PC" when running a `.cmd`, `PunchClockServer.exe` or `PunchClock.exe` | Expected (the programs are not signed): click **More info** > **Run anyway**. Unblocking the `.zip` before extracting (step 2) avoids most of these. |
| "Windows could not start ...PunchClockServer.exe", "The PunchClock app did not start", "This app has been blocked" or an antivirus alert | Windows 11 **Smart App Control** or an antivirus program blocked an unsigned PunchClock program. For an antivirus: allow (exclude) the folder `C:\Program Files\PunchClock`. Smart App Control (Windows Security > App & browser control > Smart App Control) only allows signed apps; it must be turned **off** to run PunchClock (both the server and the app), and Windows cannot turn it back on without a reset, so decide with your IT person. Then run `install.cmd` again. |
| "... is damaged or was changed" / "The app folder is incomplete" | A file does not match `SHA256SUMS.txt`: the download or copy was incomplete. Copy/extract the whole release again. |
| "PunchClockServer.exe was not found" / "The PunchClock app folder was not found" | Run the scripts from the extracted release folder, where `PunchClockServer.exe` and the `app` folder sit next to the `deploy` folder (do not move the `deploy\windows` folder elsewhere). |
| "A file may be in use" during install/update | Close the PunchClock app on every signed-in account (Ctrl+Shift+Q), or restart the PC, then run the script again. |
| "running scripts is disabled on this system" | Use the `.cmd` files instead of the `.ps1` files. If your company blocks scripts by policy, ask IT. |
| WinSW "security check" error | The service helper download did not match its expected fingerprint. Try again later; do not change the script unless you are technical (see comments in `common.ps1`). |
| Forgot the admin password | See [step 9](#9-forgot-the-admin-password). |
| Every install/update/restore writes a log | `C:\ProgramData\PunchClock\logs\install-*.log`, `update-*.log`, `restore-*.log`. Uninstall logs go to `%TEMP%`. |

## 12. Uninstall

Double-click `C:\Program Files\PunchClock\deploy\windows\uninstall.cmd` and type `YES`.
This closes the PunchClock app and removes the service, firewall rule, PunchClock shortcuts (Start menu, desktop,
sign-in) and program files. **Your data is kept** in `C:\ProgramData\PunchClock`. To delete the data too (cannot
be undone): run `uninstall.ps1 -RemoveData` from "Windows PowerShell (Admin)".

---

### For technical staff

- Scripts (`deploy\windows`): `install.ps1 [-Port 8080] [-InstallDir ...] [-DataDir ...] [-FirewallProfile Private[,Domain]] [-NoFirewall] [-ExePath ...] [-AppDir ...]`,
  `update.ps1 [-ExePath ...] [-AppDir ...] [-NoRollbackPrompt]`, `restore.ps1 [-BackupFile path] [-BackupDir path] [-Yes]`, `uninstall.ps1 [-RemoveData] [-Yes]`,
  `reset-admin.ps1 [-Username name]` (runs `PunchClockServer.exe reset-admin <user> <pass>` with `PUNCHCLOCK_DATA_DIR` from the install settings),
  `kiosk-autostart.ps1 [-DisableSleep] [-AllUsers] [-Remove] [-Port n]` (shortcuts to `app\PunchClock.exe`; removes old "PunchClock Kiosk" Edge shortcuts).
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
  Offline install: put `WinSW.NET461.exe` in `deploy\windows\bin\` (or build the release with `--winsw`).
- App (`app\PunchClock.exe`): `[--port=N] [--settings=FILE] [--windowed] [--dev] [--health-timeout=S] [--user-data-dir=DIR] [--version]`.
  Without options it reads the port from `..\service\install-settings.json` (else 8080), waits for `/api/health` (180 s) and opens the
  kiosk full screen. Per-user app data: `%APPDATA%\PunchClock`. Ctrl+Shift+M = manager window, Ctrl+Shift+Q = quit (asks), Alt+F4 blocked.
  `--windowed` is handy on a normal desktop PC.
- `PunchClockServer.exe` commands: `--version`, `--help`, `reset-admin <user> <pass>`, `db quick-check|backup-dir|admins <file>` (read-only;
  used by restore/reset-admin). Without `PUNCHCLOCK_DATA_DIR` it uses `<exe folder>\data`, so do not double-click it.
- Update from older layouts: Node.js-based (`server`, `node_modules`, ...) and the first single-exe layout (`PunchClock.exe` as the server,
  wrapper `service\PunchClock.exe`). `update.ps1` re-registers the service with the new wrapper and removes the old files after a healthy
  start; rollback mirrors `PunchClock-previous` back and re-registers the old wrapper.
- **Building the release** (any Windows, macOS or Linux machine with Node.js 22.13+ and internet for the first build), from the source folder:

  ```sh
  npm ci                              # once: build tools
  npm run build:exe                   # dist/PunchClockServer.exe + dist/SHA256SUMS.txt (unsigned)
  npm run build:desktop               # dist/desktop/PunchClock-win32-x64/ (PunchClock.exe + Electron files, unsigned)
  node deploy/package-release.mjs     # dist/PunchClock-<version>-win-x64.zip (+ the same as a folder)
  ```

  `package-release.mjs` options: `--server <file>`, `--app <dir>`, `--out <dir>`, `--winsw <WinSW.NET461.exe>` (bundle the service helper for
  offline installs; must match the pinned SHA256). It keeps CRLF line endings in the scripts and removes older release folders/zips in
  the output folder. Details: `build/README.md`, `desktop/CLAUDE.md`.
- Stronger lockdown than the app's full-screen mode (no Ctrl+Alt+Del menu, no other apps): Windows "Assigned Access" (kiosk) settings, configured by IT.
