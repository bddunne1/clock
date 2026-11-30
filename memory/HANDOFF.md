# HANDOFF (overwrite each time a session ends; ≤30 lines)

## Last session (1)
- Interview → spec/contract → P1 build (4 parallel agents) → UI v2 redesign with Anthropic frontend-design skill (user chose dark modern) → P2 fixes + real-server e2e. All committed on `claude/zealous-ptolemy-g7an5z`; `npm run test:all` green.
- Agents are registered (`subagent_type`: backend, kiosk-ui, admin-ui, qa, deploy). Each reads its own area CLAUDE.md + Notes.
- Lesson: agents share one working tree. Tell every agent "never git stash/checkout/reset" (a stash once briefly hid another agent's files). Commit per agent when its report arrives; checkpoint WIP when the stop hook asks.
- Orchestrator owns docs/, shared/, memory/, root package.json script wiring.

## P3 status
- Round 1: 8 backend bugs fixed (see git log 'fix QA bugs 1-8'). Round 2 QA launched at end of session 1; if no report in this session, re-spawn qa for round 2.

## To resume (P3)
1. Read `memory/STATUS.md` only.
2. Spawn `qa` (background). Brief: priorities in server/test/CLAUDE.md, run `npm run test:all`, write new tests in server/test/ and e2e/, report ranked bugs. Don't give it conclusions from earlier agents.
3. Route each confirmed bug to the owning agent; re-run `npm run test:all`; commit.
4. Then P4 needs the user at the Windows PC.
