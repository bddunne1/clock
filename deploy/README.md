# PunchClock: install guide for Windows

This guide sets up PunchClock on the front-office PC (the "kiosk"). Follow the steps in order.
It takes about 20 minutes. You need the Windows administrator password and an internet connection.

**Quick reference**

| What | Where |
|---|---|
| Kiosk screen (on the kiosk PC) | `http://localhost:8080/` |
| Admin pages (on the kiosk PC) | `http://localhost:8080/admin/` |
| Admin pages (from another office PC) | `http://KIOSK-PC-NAME:8080/admin/` |
| Program files | `C:\Program Files\PunchClock` |
| Data (database, backups, logs) | `C:\ProgramData\PunchClock` (Administrators only) |
| Scripts | `deploy\windows\` in the PunchClock folder |

---

## 1. Before you start

- A Windows 10 or Windows 11 PC that stays on during work hours.
- A Windows account with administrator rights (to install).
- A second, **standard** Windows account for the kiosk screen, for example `Kiosk`
  (Settings > Accounts > Other users > Add account). Staff never need the admin account.
- The RFID badge reader plugged into a USB port.
- The PunchClock folder (usually a `.zip` file).

## 2. Unpack the files

1. Copy the PunchClock `.zip` file to the kiosk PC, for example to the Desktop.
2. Right-click the `.zip` file > **Properties**. If there is an **Unblock** box at the bottom, tick it and click **OK**.
   (This stops Windows from warning about every script.)
3. Right-click the `.zip` file > **Extract All...** > choose `C:\PunchClock-setup` > **Extract**.

## 3. Install

1. Open `C:\PunchClock-setup\...\deploy\windows` (the folder that contains `install.cmd`).
2. Double-click **`install.cmd`**. Click **Yes** when Windows asks for permission.
   - If a blue "Windows protected your PC" box appears: click **More info** > **Run anyway**.
3. Wait. The installer:
   - installs Node.js (the engine PunchClock runs on) if it is missing or too old,
   - copies PunchClock to `C:\Program Files\PunchClock`,
   - creates the data folder `C:\ProgramData\PunchClock`,
   - sets PunchClock up as a Windows service that starts with Windows and restarts itself if it stops,
   - allows other office PCs to open the admin pages (port 8080, private networks only).
4. When you see **"PunchClock is installed and running."** press any key to close the window.

If it shows **ERROR**, read the message: it says what to do. See [Troubleshooting](#11-troubleshooting).
Running `install.cmd` again is safe; it repairs the installation and never deletes data.

## 4. Create the first admin account

This works **only on the kiosk PC itself** and only the first time.

1. Open Microsoft Edge and go to `http://localhost:8080/admin/`.
2. Choose a username and a password (at least 8 characters). Write them down somewhere safe.
3. In the admin pages: open **Settings** (company name, week start day, pay period, backup folder)
   and **Employees** (add staff, scan their badges, set PINs).

## 5. Make the kiosk screen start automatically

1. Sign out of the admin account and sign in as the **kiosk** user (for example `Kiosk`).
2. Open File Explorer and go to `C:\Program Files\PunchClock\deploy\windows`.
3. Double-click **`kiosk-autostart.cmd`** (no administrator permission needed).
   It creates a **PunchClock Kiosk** shortcut that runs at sign-in and one on the desktop,
   and turns off sleep, screen-off and the screensaver for this PC.
4. Sign out and sign in again as the kiosk user: the time clock opens full screen.

- **Close the kiosk screen** (for maintenance): press **Alt+F4**. Reopen it with the **PunchClock Kiosk** desktop icon.
- **Sign in automatically** after a restart (optional): press Windows key + R, type `netplwiz`, press Enter,
  untick "Users must enter a user name and password", click OK and enter the kiosk user's password.
  (If the box is missing on Windows 11: Settings > Accounts > Sign-in options > turn off
  "For improved security, only allow Windows Hello sign-in", then try again.)
- Set **Windows Update active hours** to your office hours (Settings > Windows Update > Advanced options)
  so the PC does not restart during the work day.

## 6. Test the RFID badge reader (Notepad test)

Most badge readers act like a keyboard: they "type" the badge number.

1. Open **Notepad**.
2. Click inside Notepad and scan a badge.
3. Write down what you see:
   - Does a number appear? (If nothing happens, try another USB port, or the reader needs a driver/setup.)
   - Does the cursor jump to a **new line** after the number? (= the reader sends Enter. Either way works.)
   - Does the number have **leading zeros** (for example `0012345678`)? Is it the same every time you scan the same badge?
4. Scan two different badges and check the numbers are different.
5. Send these results to whoever set up PunchClock. Then, in the admin pages, add the badge to an
   employee with **Scan badge now**, and try clocking in on the kiosk screen.

## 7. Backups (where your data is saved)

- PunchClock copies its database **every night** (default 02:00) and keeps the last 30 copies.
- Default folder: `C:\ProgramData\PunchClock\backups`. **Change it** in Admin > Settings > Backup folder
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
4. Type `YES` to confirm. PunchClock stops, the backup is put in place, and PunchClock starts again.

## 9. Forgot the admin password

This works **only on the kiosk PC**, signed in with the Windows administrator account. Staff punches keep working while you do it.

1. Open `C:\Program Files\PunchClock\deploy\windows` and double-click **`reset-admin.cmd`**. Click **Yes**.
2. It lists the existing admin accounts. Type the admin **username** and press Enter.
   (If you type a name that does not exist, it asks first, then creates a new admin with that name.)
3. Type the **new password** twice (at least 8 characters). Nothing appears on screen while you type; that is normal.
4. When you see **"Done."**, open `http://localhost:8080/admin/` and sign in with the new password.
   That admin is signed out on every other PC, and the reset is recorded in the audit log.

Manual way (technical staff): open **Windows PowerShell as administrator** and run

```powershell
cd "C:\Program Files\PunchClock"
$env:PUNCHCLOCK_DATA_DIR = 'C:\ProgramData\PunchClock'
npm run reset-admin -- USERNAME NEWPASSWORD
```

(Use your own data folder if PunchClock was installed with `-DataDir`. Avoid this way for passwords that contain
spaces or quotes; `reset-admin.cmd` handles those.)

## 10. Update to a new version

1. Unpack the new version to a **new** folder (see step 2), for example `C:\PunchClock-new`.
2. Open its `deploy\windows` folder and double-click **`update.cmd`**. Click **Yes**.
3. The updater stops PunchClock, saves the database to `safety-backups`, keeps the old program in
   `C:\Program Files\PunchClock-previous`, installs the new files and starts PunchClock again.
4. If the new version does not start, it asks **"Roll back to the previous version?"**: type `Y` to go back
   to the old version and the database from before the update.

Do the update outside work hours: the kiosk cannot take punches for the minute or two it takes.

## 11. Troubleshooting

| Problem | What to do |
|---|---|
| Kiosk shows "Hmm... can't reach this page" | Wait a minute after a restart, then press **F5**. Still failing: check the service (next row). |
| Is PunchClock running? | Open `http://localhost:8080/api/health` in Edge on the kiosk PC. It should show `"ok":true`. If not: Windows key + R > `services.msc` > find **PunchClock** > right-click > **Start** (or **Restart**). |
| Service will not start | Look at the newest files in `C:\ProgramData\PunchClock\logs` (as administrator): `PunchClock.err.log`, `PunchClock.out.log`, `PunchClock.wrapper.log`. Send them to support. Running `install.cmd` again often fixes it. |
| Admin pages do not open from another PC | Use the kiosk PC's name: `http://KIOSK-PC-NAME:8080/admin/` (name is in Settings > System > About). The kiosk PC's network must be **Private**: Settings > Network & Internet > (Wi-Fi or Ethernet) > your network > **Private network**. On a company domain network, ask IT, or reinstall with `install.ps1 -FirewallProfile Private,Domain`. |
| Badge scan does nothing on the kiosk | Do the Notepad test (step 6). Make sure the kiosk window is in front (click it once). Check the badge is added to an employee in the admin pages. |
| Kiosk does not open at sign-in | Run `kiosk-autostart.cmd` again **while signed in as the kiosk user**. Test with the desktop icon. |
| No sound on punch | Check the PC volume and speakers. The kiosk launcher already allows sound without a click. |
| "Port 8080 is already used" | Another program uses that port. Close it, or install with another port: open "Windows PowerShell (Admin)" in `deploy\windows` and run `.\install.ps1 -Port 8081` (then use `:8081` in all addresses and run `kiosk-autostart.cmd` again). |
| "Node.js ... cannot be installed automatically" | Install Node.js **LTS** from https://nodejs.org (Windows Installer, 64-bit), then run `install.cmd` again. |
| "running scripts is disabled on this system" | Use the `.cmd` files instead of the `.ps1` files. If your company blocks scripts by policy, ask IT. |
| WinSW "security check" error | The service helper download did not match its expected fingerprint. Try again later; do not change the script unless you are technical (see comments in `common.ps1`). |
| Forgot the admin password | See [step 9](#9-forgot-the-admin-password). |
| Every install/update/restore writes a log | `C:\ProgramData\PunchClock\logs\install-*.log`, `update-*.log`, `restore-*.log`. Uninstall logs go to `%TEMP%`. |

## 12. Uninstall

Double-click `C:\Program Files\PunchClock\deploy\windows\uninstall.cmd` and type `YES`.
This removes the service, firewall rule, kiosk shortcuts and program files. **Your data is kept** in
`C:\ProgramData\PunchClock`. To delete the data too (cannot be undone): run
`uninstall.ps1 -RemoveData` from "Windows PowerShell (Admin)". Node.js stays installed (remove it in Settings > Apps if wanted).

---

### For technical staff

- Scripts (`deploy\windows`): `install.ps1 [-Port 8080] [-InstallDir ...] [-DataDir ...] [-FirewallProfile Private[,Domain]] [-NoFirewall]`,
  `update.ps1`, `restore.ps1 [-BackupFile path] [-BackupDir path] [-Yes]`, `uninstall.ps1 [-RemoveData] [-Yes]`,
  `reset-admin.ps1 [-Username name]` (runs `node server\src\cli\reset-admin.js <user> <pass>` with `PUNCHCLOCK_DATA_DIR` from the install settings),
  `kiosk-autostart.ps1 [-DisableSleep] [-AllUsers] [-Remove] [-Port n]`, `kiosk-launch.ps1` (run by the shortcut).
  Each `.cmd` runs the matching `.ps1` with `-ExecutionPolicy Bypass` (and asks for elevation where needed).
- Service: WinSW v2.12.0 (`WinSW.NET461.exe`, SHA256 pinned in `common.ps1`) at `C:\Program Files\PunchClock\service\PunchClock.exe`,
  config `PunchClock.xml` (generated from `deploy\windows\PunchClock.xml`), install choices in `service\install-settings.json`.
  Runs `node server\src\index.js` as LocalSystem with `PUNCHCLOCK_DATA_DIR=C:\ProgramData\PunchClock`, `PORT=8080`. Offline install:
  put `WinSW.NET461.exe` in `deploy\windows\bin\`.
- Requires Node.js 22.13+ (or 24 LTS and newer) for the built-in `node:sqlite`.
- Stronger lockdown than Edge kiosk mode (no Alt+F4, no Ctrl+Alt+Del menu): Windows "Assigned Access" (kiosk) settings, configured by IT.
