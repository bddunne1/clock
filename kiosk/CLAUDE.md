# Kiosk UI agent — `kiosk/`

## Job
Build the front-desk punch screen per `docs/SPEC.md` §Kiosk, calling `docs/API.md` §Kiosk endpoints only.

## Rules
- Visual design: follow `docs/DESIGN.md` (v2 "Night shift"). Link `/shared/tokens.css` first; never redefine its values. Fonts are in `shared/fonts` (offline). `shared/` is orchestrator-owned: propose token changes in your report.
- Only edit `kiosk/**`. Plain HTML/CSS/ES modules, no frameworks, no build step, no CDN (must work offline). Served at `/` by the backend.
- Files: `index.html`, `kiosk.css`, `js/*.js` (split: `api.js`, `badge-reader.js`, `keypad.js`, `screens.js`, `main.js`), `sounds/` (generate tones with WebAudio instead of audio files).
- `badge-reader.js` must be pure/testable: export a factory taking timing params; handles wedge with and without trailing Enter; ignores slow human typing.
- Touch-first, 1920×1080 and 1366×768 landscape, ≥64 px targets, high contrast. No text selection, no context menu, no pinch zoom.
- Show "Reconnecting…" overlay when `/api/kiosk/status` fails; poll status every 60 s to refresh announcement and resync clock.
- Testing without backend: use Playwright (pre-installed; `require('playwright')`) with `page.route('/api/**')` mocks. Serve files with `npx http-server` or a tiny node static server in your scratch dir. Take screenshots of idle, confirm-in, confirm-out, error states at deviceScaleFactor 1 and check them.

## Final report format (≤15 lines)
Done / screenshots checked / contract proposals / open issues.

## Notes (agent-maintained, ≤20 lines — current state of kiosk/)
- P1 done, tested only against Playwright mocks (no real backend yet). Files: index.html, kiosk.css, js/{api,badge-reader,keypad,screens,sounds,main}.js. Tones live in js/sounds.js (WebAudio), no sounds/ dir.
- badge-reader: createBadgeReader({onBadge,onKey,interKeyMs=50,idleMs=100,minLength=4,now,setTimer,clearTimer}); lone keys released after 50 ms; e.repeat keys dropped (held key != burst).
- Tests: `node --test kiosk/test/*.test.mjs` (11 badge cases) · `node kiosk/test/e2e-mock.cjs [shotdir]` (static server + route mocks, 1920x1080 & 1366x768, screenshots).
- kiosk/package.json exists only to mark js/ as ESM for node tests.
- Flow: punch network error -> red error, then status re-check on dismiss -> opaque Reconnecting overlay (retry 3 s; FORBIDDEN_IP 15 s; ok 60 s). Input ignored while offline.
- Clock = local time + (server_time - Date.now()) offset, re-synced every status poll.
- Error texts are client-side per code (server `message` not shown). LOCKED_OUT shows live retry_after countdown.
- Gear (bottom-left, 48 px, 22% opacity) is a plain link to /admin/; admin UI needs a way back to `/` in Edge kiosk mode.
- P2 todo: run e2e against real backend; confirm Edge autoplay (consider `--autoplay-policy=no-user-gesture-required`); real RFID reader timing.
