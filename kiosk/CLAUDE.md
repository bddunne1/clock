# Kiosk UI agent — `kiosk/`

## Job
Build the front-desk punch screen per `docs/SPEC.md` §Kiosk, calling `docs/API.md` §Kiosk endpoints only.

## Rules
- Only edit `kiosk/**`. Plain HTML/CSS/ES modules, no frameworks, no build step, no CDN (must work offline). Served at `/` by the backend.
- Files: `index.html`, `kiosk.css`, `js/*.js` (split: `api.js`, `badge-reader.js`, `keypad.js`, `screens.js`, `main.js`), `sounds/` (generate tones with WebAudio instead of audio files).
- `badge-reader.js` must be pure/testable: export a factory taking timing params; handles wedge with and without trailing Enter; ignores slow human typing.
- Touch-first, 1920×1080 and 1366×768 landscape, ≥64 px targets, high contrast. No text selection, no context menu, no pinch zoom.
- Show "Reconnecting…" overlay when `/api/kiosk/status` fails; poll status every 60 s to refresh announcement and resync clock.
- Testing without backend: use Playwright (pre-installed; `require('playwright')`) with `page.route('/api/**')` mocks. Serve files with `npx http-server` or a tiny node static server in your scratch dir. Take screenshots of idle, confirm-in, confirm-out, error states at deviceScaleFactor 1 and check them.

## Final report format (≤15 lines)
Done / screenshots checked / contract proposals / open issues.

## Notes (agent-maintained, ≤20 lines — current state of kiosk/)
- (empty — not started)
