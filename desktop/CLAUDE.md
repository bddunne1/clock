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
- Manager window: Ctrl+Shift+M from the kiosk opens `/admin/` in a separate normal, maximized window (title "PunchClock Manager", same origin rules, file downloads (payroll CSV) allowed with a Save dialog). Closing it returns to the kiosk.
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
- Build: unzip (`unzip`, else `tar -xf`) → drop default_app.asar + all locales but en-US/es/es-419 → `resources/app.asar` (desktop/app/* + icon.png + generated package.json {productName PunchClock, version = root}) → rename to PunchClock(.exe) → win: resedit icon (9 sizes) + version strings (Authenticode sig stripped: unsigned) → fuses (RunAsNode off, NODE_OPTIONS off, OnlyLoadAppFromAsar on; Node inspect off on win, on for linux because Playwright needs it). `version.txt` in output.
- Output: win folder ~311 MB (PunchClock.exe itself 240 MB), ~146 MB zipped; linux ~267 MB.
- App (`app/`): `main.cjs` (flags, single-instance, quit confirm), `config.cjs` (port: --port > --settings > ..\service\ or .\service\install-settings.json > 8080; BOM ok), `health.cjs`, `guards.cjs` (session: deny permissions, webRequest cancels non-server http/ws, downloads only for manager; webContents: same-origin nav, deny window.open/webview, zoom keys, devtools keys), `windows.cjs` (kiosk + manager), `splash.html/css/js` (state via query + executeJavaScript; Retry sets `#retry-<n>`, main watches did-navigate-in-page).
- Kiosk: gear link (/admin/) and Ctrl+Shift+M open the manager window (child of kiosk). Manager uses in-memory partition `punchclock-manager`, cleared on close (every visit needs login); admin Logout navigates to "/" → manager closes. Load failure/renderer gone → splash + health wait → kiosk; unresponsive 10 s → crash+reload.
- CLI: `PunchClock.exe [--port=N] [--settings=FILE] [--windowed] [--dev] [--health-timeout=S] [--user-data-dir=DIR] [--version]` (`--version` prints to stdout; GUI exe, so redirect to see it in cmd). userData = %APPDATA%\PunchClock.
- Tests: `npm run test:desktop` (19 checks, ~25 s; builds linux then xvfb-run 1920x1080). Playwright's CDP keyboard does NOT fire before-input-event → tests send keys with `webContents.sendInputEvent`; a cancelled navigation leaves Playwright waiting → test reloads after; real renderer crash trips a Playwright assert → test emits `render-process-gone`. Fullscreen geometry not checkable (no WM in xvfb). Unit: `desktop/test/config.test.cjs` (in `npm test`). Icon: `node desktop/tools/make-icon.mjs` regenerates png/ico from `assets/icon.svg`.
- Not verified on real Windows: Alt+F4 block, sign-out/shutdown close, Save dialog, exe icon in Explorer, SmartScreen (unsigned).
