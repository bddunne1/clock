# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Last session (1)
- Interview → spec/contract/agents. P1: all four agents finished; everything committed on `claude/zealous-ptolemy-g7an5z`.
- Admin UI was already smoke-tested against the real backend (14 checks pass). Kiosk only against mocks.
- Tests: `npm test` (server, 85) · `node --test kiosk/test/*.test.mjs` · `node kiosk/test/e2e-mock.cjs` · `node admin/test/smoke.mjs`.
- Run locally: `npm start` → http://localhost:8080/ (kiosk), /admin/ (first run = setup page).

## To resume (P2)
1. Read `memory/STATUS.md` only.
2. Spawn backend + kiosk-ui + admin-ui + deploy in parallel on their P2 backlog lines (disjoint dirs). Give each its backlog lines verbatim.
3. Then spawn qa (P3) with a fresh, unanchored brief: "verify against SPEC/API".
4. Commit after each agent; keep STATUS current.
