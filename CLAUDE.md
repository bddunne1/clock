# PunchClock — Orchestrator

Front-office time clock for a 15–50 person office. Windows PC kiosk, RFID badge + PIN, local-only data.

## Context budget rules (all sessions, all agents)
- Start every session by reading `memory/STATUS.md` (only). Open other files only when the task needs them.
- Never read whole `docs/` up front. `docs/SPEC.md` = what to build, `docs/API.md` = HTTP contract, `docs/SCHEMA.md` = DB.
- Each code area has its own `CLAUDE.md` with its scope. Agents stay inside their area.
- Keep memory files short: STATUS ≤ 40 lines, DECISIONS append-only one-liners. Replace text; don't pile it up.
- When context gets heavy or a phase ends: update `memory/STATUS.md` + `memory/HANDOFF.md`, commit, and start a fresh session.

## Orchestrator role (main session)
- Plans phases, writes/approves contracts (`docs/API.md`, `docs/SCHEMA.md`), spawns subagents, reviews their summaries, merges, commits.
- Does not write feature code itself; delegates to agents in `.claude/agents/`.
- Contract changes: only the orchestrator edits `docs/API.md` / `docs/SCHEMA.md`. Agents propose changes in their summary.

## Agents (`.claude/agents/`)
| Agent | Area | Own CLAUDE.md |
|---|---|---|
| backend | `server/` | `server/CLAUDE.md` |
| kiosk-ui | `kiosk/` | `kiosk/CLAUDE.md` |
| admin-ui | `admin/` | `admin/CLAUDE.md` |
| qa | `server/test/`, e2e | `server/test/CLAUDE.md` |
| deploy | `deploy/` | `deploy/CLAUDE.md` |
| desktop | `desktop/` | `desktop/CLAUDE.md` |

## Stack (decided)
Node.js 22.13+/24 LTS · Express 5 · built-in `node:sqlite` (no native deps) · vanilla HTML/CSS/ES modules (no build step) · `node:test` for tests · `crypto.scrypt` for hashes · server = Windows service (`PunchClockServer.exe`, Node SEA) · staff UI = Electron desktop app `PunchClock.exe` · one-file NSIS Setup.exe.

## Git
Branch: the one the session names. Latest work: `claude/great-knuth-797255` (2026-12-23, v0.1.11; merged `trusting-gates-cy2ta8` 0.1.3). **Before starting, `git fetch` and compare `package.json` version across all `origin/claude/*` branches; merge the newest in first.** Update this line when a session ends. Commit after each agent task passes tests.
