# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Session 2: single exe + desktop app
- User wanted no browser: Electron shell in desktop/ (new agent `desktop`); server exe renamed PunchClockServer.exe; deploy installs app\, Start/Startup shortcuts. Open: verify on Windows (Alt+F4 block, WinSW log names, SmartScreen), pwsh lint.
- backend: `build/` (esbuild CJS bundle + Node SEA, assets embedded, web files extracted to `<data>/app/<v>-<hash>`), exe subcommands serve/--version/reset-admin/db. deploy: scripts switched to exe, `deploy/package-release.mjs`. test, test:exe, test:real green. Open: unsigned exe; WinSW wrapper also named PunchClock.exe; PS not linted.

## Session 1: everything through P3
- Interview → spec → P1 build → UI v2 (frontend-design skill, dark "Night shift") → P2 integration → P3 two QA rounds (18 bugs fixed). Branch `claude/zealous-ptolemy-g7an5z`, `npm run test:all` green.
- Agents are registered (`subagent_type`: backend, kiosk-ui, admin-ui, qa, deploy). Each reads its area CLAUDE.md + Notes. Give them backlog lines verbatim and ask for ≤15-line reports.
- Lessons:
  - Agents share one tree: always say "never git stash/checkout/reset".
  - Commit after each agent report; checkpoint WIP when the stop hook asks.
  - Orchestrator owns docs/, shared/, memory/ and root package.json script wiring; it records product calls in DECISIONS.md.
  - QA works best with an unanchored brief + `{ todo: 'BUG-n' }` failing tests; fixers remove the todo.

## To resume
1. Read `memory/STATUS.md` only.
2. P3.5 leftovers are done (test:all green 2026-12-01).
3. P4 needs the user at the Windows PC: follow deploy/README.md together; collect the RFID Notepad output and tune kiosk/js/badge-reader.js timings via kiosk-ui; fix install issues via deploy.
