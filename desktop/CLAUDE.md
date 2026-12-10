# Desktop agent — `desktop/` (standalone Windows app)

## Job
A real desktop app "PunchClock" (Electron) so staff never see a browser. It is a window shell only:
the server keeps running as the Windows service (`PunchClockServer.exe`, see `build/README.md`) and
the app loads `http://127.0.0.1:<port>/` (kiosk) and `/admin/` (manager). No server code in the app,
no node:sqlite, no Node integration in pages. Decision: memory/DECISIONS.md (2026-12-07 lines).

## Behaviour (contract)
- Port: `--port=<n>` arg, else `<install>\service\install-settings.json` `Port` (path via `--settings=<file>` or `..\service\install-settings.json` relative to the app folder), else 8080.
- Splash (local HTML in the app, uses shared design tokens look: dark ink, teal) "Starting PunchClock…" while polling `GET /api/health` (up to 180 s, then a friendly error with Retry). Then load the kiosk.
- Kiosk window: fullscreen kiosk mode (`kiosk: true`), no menu bar, no devtools (unless `--dev`), single-instance lock (second launch focuses it), autoplay allowed without gesture (`autoplay-policy=no-user-gesture-required`), zoom keys/pinch disabled, context menu off, all permission requests denied, navigation limited to the server origin (anything else ignored), `window.open` denied. Renderer crash/unresponsive → reload. Page load failure → back to splash/health wait. `--windowed` flag for testing/non-kiosk PCs.
- Manager window: Ctrl+Shift+M from the kiosk opens `/admin/` in a separate normal, maximized window (title "PunchClock Manager", same origin rules, file downloads (Excel timesheet .xlsx) allowed with a Save dialog). Closing it returns to the kiosk.
- Exit: Ctrl+Shift+Q asks "Close PunchClock?" (Yes/No). Alt+F4 on the kiosk window is blocked (Electron `before-input-event`/close guard) so staff can't close it by accident; Windows sign-out/shutdown still closes cleanly.
- App ID / name "PunchClock", icon `desktop/assets/icon.ico` (+png), version = root package.json version.

## Build
- `npm run build:desktop` (`desktop/build.mjs`): packages win-x64 (default) and `--target linux-x64` (for tests) to `dist/desktop/PunchClock-<platform>/` with `PunchClock.exe`. Pin Electron exact version; verify downloads (SHASUMS256). Set exe icon/version resources without Wine (e.g. `resedit`). devDependencies only.
- Test: `npm run test:desktop` — Playwright `_electron` against the linux build under `xvfb-run`, with a real server (`node server/src/main.js` on a temp data dir/port).

## Rules
- Only edit `desktop/**`, root `package.json` scripts/devDependencies, `package-lock.json`, `.gitignore`. Never edit server/, kiosk/, admin/, shared/, deploy/, docs/, build/.
- CommonJS or ESM main process, small files (<300 lines). `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; no preload unless needed.

## Final report format (≤15 lines)
Done / files touched / test results / Electron version / output sizes / open issues.

## Notes (agent-maintained, ≤20 lines)
- Electron 45.6.1 pinned in `build.mjs` (`ELECTRON_VERSION` + per-target SHA-256 from SHASUMS256.txt); zips cached in `desktop/.cache/` (gitignored). Upgrade = bump version + both hashes.
- Build: unzip → drop default_app.asar + locales but en-US/es/es-419 → `resources/app.asar` (desktop/app/* + icon.png + generated package.json) → rename PunchClock(.exe) → win: resedit icon + version strings (unsigned) → fuses (RunAsNode off, NODE_OPTIONS off, OnlyLoadAppFromAsar on; inspect off on win, on for linux for Playwright). Output: win ~311 MB folder (exe 240 MB), linux ~267 MB.
- App (`app/`): `main.cjs` (log, fatal handlers, wrong-place check, single-instance, quit confirm), `config.cjs` (port: --port > --settings > ..\service\ or .\service\install-settings.json > 8080; `settingsFile`), `log.cjs`, `startup.cjs` (pure: zip-temp/missing-files detection, server installed?, error texts, fatal handler), `health.cjs`, `guards.cjs`, `downloads.cjs` (pure Save dialog options: name kept, filter by ext, xlsx first; fallback timesheet.xlsx), `windows.cjs` (kiosk + manager), `splash.*` (texts come from main via state; Retry = `#retry-<n>`).
- Log: `<userData>\logs\app.log` = %APPDATA%\PunchClock\logs\app.log (follows --user-data-dir); rotates ~1 MB, keeps .1/.2. Logs version, exe, args, port source, health waits, window shown/closed, load failures, renderer/child-process crashes, second launches, quit. Error page + dialogs show the path.
- Never silent: startup order = log → whenReady → wrong-place check → single-instance lock → kiosk. uncaughtException (any time) and failures/rejections before the kiosk is visible → `showErrorBox` + log path + exit(1); later unhandled rejections are only logged. Windows show after 5 s even if ready-to-show never fires. `before-quit` must set `state.allowClose` (else app.quit/Playwright close hangs).
- Wrong place: exe under a temp dir (%TEMP%/%TMP%/TMPDIR/os.tmpdir/LOCALAPPDATA\Temp, or any `\AppData\Local\Temp\`/`\Windows\Temp\` for 8.3 names) with a folder above it named `*.zip` (Explorer Temp1_x.zip), `7zO<hex>`, `Rar$..` → "PunchClock needs to be installed first" dialog [OK | Open Downloads folder (selects the zip if found)]. Missing Electron files/app.asar next to the exe → same dialog [OK | Open folder]. `--version` skips all checks (deploy uses it).
- LIMIT: if Explorer extracts only PunchClock.exe, Electron dies before our JS (ffmpeg.dll missing → Windows' own loader error; icudtl.dat missing → crash, possibly silent). Smart App Control/SmartScreen can also block the unsigned exe with only a toast. Not fixable in-app; the installer (PunchClock-Setup.exe) is the real fix.
- Server error page: installed = `..\service\install-settings.json` or `..\service\PunchClockService.exe` (also `.\service\`) or an existing --settings file → "Can’t reach the time clock server" (+ service hint); else "The PunchClock server is not installed on this PC. Run PunchClock-Setup.exe" (a bare PunchClockServer.exe next to app\ = release folder, counts as not installed). Retry kept.
- Second launch: the running app re-shows/creates its kiosk window on `second-instance` (even if hidden). If the first instance's main process is hung, the second still exits (no ack API).
- Kiosk/manager: gear link + Ctrl+Shift+M open manager (in-memory partition `punchclock-manager`, cleared on close; admin Logout → closes). Load failure/renderer gone → splash + health wait; unresponsive 10 s → crash+reload.
- CLI: `PunchClock.exe [--port=N] [--settings=FILE] [--windowed] [--dev] [--health-timeout=S] [--user-data-dir=DIR] [--version]`.
- Tests: `npm run test:desktop` (24 checks, ~45 s; download check clicks the real admin Export button (blob: URL, same-origin check passes) and asserts .xlsx name + `PK`; Run B checks manager at 2560x1440 has no horizontal scroll with admin CSS zoom; `test/desktop.e2e.cjs` + `test/startup.e2e.cjs`: zip/missing-file runs use `cp -al` copies in `dist/desktop/.e2e-temp-<pid>` with TMPDIR pointed there, spawn the exe and read its log while the dialog is up). Playwright CDP keys don't fire before-input-event → `sendInputEvent`; renderer crash simulated by emitting `render-process-gone`. Unit (`npm test`): `test/config|startup|log|downloads.test.cjs`. Don't `pkill -f PunchClock` from a shell whose own command line contains that word.
- Not verified on real Windows: dialogs/Explorer zip launch, Alt+F4 block, sign-out/shutdown close, Save dialog, exe icon, SmartScreen.
