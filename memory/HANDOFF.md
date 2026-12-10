# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Last session (2): PTO bank (P3.7)
- Interviewed user → DECISIONS 2026-12-10 lines → contract in docs/API.md "PTO bank" + SCHEMA 004_pto.
- backend (server/src/services/pto.js) and admin-ui (admin/js/pto.js, PTO section inside Edit employee modal) built in parallel; QA round 3 (server/test/qa3-pto.test.js, e2e/qa3-pto.e2e.mjs, wired into `npm run e2e`) found 1 UI bug (comma in hours), fixed.
- `npm run test:all` green. Branch `claude/eager-goodall-huw0s5`.
- Lessons: parallel backend + admin-ui works when the contract is written first and admin uses its mock API; refine contract from agents' "ambiguity" lists into the "Details (agreed)" line.

## Open product question
- PTO on a paid holiday pays both (warns only, per user's "warn, allow"). Ask user if they want it blocked.

## To resume
1. Read `memory/STATUS.md` only.
2. P4 needs the user at the Windows PC: follow deploy/README.md; collect RFID Notepad output; tune kiosk/js/badge-reader.js via kiosk-ui; fix install issues via deploy.
