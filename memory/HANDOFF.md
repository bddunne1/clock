# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Last session (2): demo, decisions, overtime switch
- Fresh containers need `npm ci` before tests.
- Built a clickable demo (`demo/`, artifact link in STATUS). Rebuild with `node demo/build.mjs <out>`, republish all files with publish_files (slug 35ed189b-9937-4015-a7ff-99269a552925).
- Decisions: backups → Kiosk user's OneDrive folder. User's HapAttend is a standalone clock (unusable); they'll buy a USB keyboard-emulation reader (likely 125 kHz EM4100; dual-frequency if unsure).
- P3.7 overtime switch done via backend + admin-ui agents (contract: API.md "Overtime on/off"). Default OFF. Admin audit shows key as "ot enabled" (no label map; fine).
- P3.8 pay rules + Excel export done via backend + admin-ui (contract: API.md "Pay rules + Excel timesheet" + clarifications). Demo export shows an on-screen preview of the sheet.
- Fixed e2e/qa-xss flake: entry backdated 3 h crossed midnight when run before 03:00.

## To resume
1. Read `memory/STATUS.md` only.
2. P4 still waits on the user at the Windows PC: install, then Notepad test with the new reader → tune kiosk/js/badge-reader.js via kiosk-ui if needed.
3. If the demo is republished after app changes, rebuild first (demo copies kiosk/, admin/, shared/, admin/test/mock-api.mjs).
