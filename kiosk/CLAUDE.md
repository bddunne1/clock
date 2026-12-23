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
- v2 "Night shift" done (DESIGN.md). index.html links /shared/tokens.css then kiosk.css; kiosk.css uses only token vars (no local palette). Files: index.html, kiosk.css, js/{api,badge-reader,repeat-guard,keypad,screens,sounds,main}.js.
- Idle: grid 62fr/38fr. Left: company, clock (Big Shoulders 34vh, no seconds) + AM/PM, date (no year), breathing badge ring (only ambient motion), announcement strip at bottom (rule above, 3-line clamp, P3.5). Right panel: "Enter your PIN", dots + Clear (64px text button, hidden w/o PIN), keys 3x4 [back][0][Clock in/out], gear bottom-right (#admin-link, in panel).
- Keypad root is `.pad` (so #pin-clear is handled); OK key = --in fill, outline when disabled.
- Result frame: ink, 8px left state bar that drains (it is the auto-dismiss timer, #result-bar-fill), title / name / stamped time (26vh, .ap span, stamp anim via --stamp-ms) / detail (errors + countdowns only; hidden when empty) / notes with rule (manager note clamps 2 lines, .result-announcement 3). No icons, no footer. Errors: display-face heading in --alert + what-to-do line.
- No hours on confirmations (12-23, user): showConfirm ignores API hours_today on IN and OUT; e2e-mock + e2e-real assert #result-detail hidden and no "hours" text. `.result-detail + .result-note` still gives the note 4vh after the time (hidden detail stays a sibling).
- Error copy lives in main.js ERRORS (curly apostrophes); COUNTDOWNS use retry_after for TOO_SOON and LOCKED_OUT.
- Offline: same frame, rule bar; FORBIDDEN_IP adds .offline-alert (red). Busy overlay = text only.
- badge-reader: createBadgeReader({onBadge,onKey,interKeyMs=50,idleMs=100,minLength=4,now,setTimer,clearTimer}).
- Repeat-read buffer (12-15, user bug: card re-read after punch showed TOO_SOON): js/repeat-guard.js createRepeatGuard({windowMs,now}); window = max(REPEAT_BUFFER_MS 10 s, confirmSeconds) from the last successful BADGE punch. Same trimmed badge in window -> dropped silently in onBadge (no sound/screen/API); other badges + PIN normal; TOO_SOON for that badge in window keeps the confirmation (keepConfirmation). TOO_SOON outside window still shows the countdown.
- Tests: `node --test kiosk/test/*.test.mjs` (20) · `node kiosk/test/e2e-mock.cjs [shotdir]` (serves kiosk/ at / and repo shared/ at /shared, checks fonts load; ANN200 check: 200-char announcement on ≤3 lines, unclipped, no overlap, keypad box unchanged, idle + tallest clock-out). kiosk/package.json removed (root has type:module).
- Real-server e2e: `node kiosk/test/e2e-real.cjs [shotdir]` (15 checks, ~22 s; also asserts the API still returns hours_today). Spawns server on a random free port + temp PUNCHCLOCK_DATA_DIR, seeds via /api/setup + admin API (cookie), covers badge ±Enter, double scan <1 s -> 1 entry + confirmation stays, TOO_SOON countdown after the 10 s window (waits ~8 s), interval 0 → OUT, PIN IN/OUT, unknown/inactive, wrong PIN ×5 → LOCKED_OUT, SIGKILL → Reconnecting → restart same port → recovers; checks /shared fonts, static guard, zero console errors. Passed with no kiosk changes needed (P2).
- Keypad digits and idle date use --font-display 700 (Atkinson Next only has a slashed zero); Atkinson for everything else.
- Inactive test employee is created with active:false (PATCH-deactivate clears badge → UNKNOWN_BADGE). Server death is only noticed on a punch or the 60 s poll.
- 200-char prose fills ~3 full lines at 1366×768 (no slack); caps-heavy/wide text could hit the clamp (ellipsis).
- P3.6 holiday: status.holiday {name}|null -> #holiday under #date, "<name>: office holiday" (body face, 3.2vh, --muted, 1 line ellipsis); badge-prompt margin 7vh->5vh while shown. Set in screens.setStatus. e2e-mock: holiday line checks ±ANN200 at both sizes (color/font/stacking/keypad unchanged/punch works/null hides). e2e-real doesn't cover holiday yet.
- Todo: Edge autoplay flag; real RFID timing.
