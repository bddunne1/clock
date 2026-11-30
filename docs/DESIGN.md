# Design direction: "Night shift" (v2, dark modern), orchestrator-owned

Made with the Anthropic `frontend-design` skill. UI agents: invoke the skill `frontend-design:frontend-design` before you start (if it isn't available, follow this file alone). Tokens live in `shared/tokens.css`, served at `/shared/tokens.css`; link it first, never redefine its values locally.

## Subject, audience, job
- **Kiosk:** someone walks in with a coat on and coffee in hand. Job: identify them and confirm the punch in about 2 seconds, readable from 2 m. Nothing else competes.
- **Admin:** an office manager doing payroll every other Friday. Job: spot problems (missed punches, who's still in), fix them, and export. Dense, calm, scannable.

## Concept
The world of time clocks: the glowing vacuum-fluorescent digits of a wall time recorder, and the moment a time card gets stamped. Dark blue-ink surfaces (not black), the time set huge in a tall condensed industrial face, and two meaningful light colors:
- **In** = cool VFD teal: the day starting.
- **Out** = warm sodium amber: the day ending, like street lights coming on.
The one memorable moment is the **stamp**: on a punch, the time lands big in the state color with a short press (scale 1.04 → 1, 160 ms, ease-out). Everything else stays quiet.

## Color (all in tokens.css)
| Token | Hex | Use |
|---|---|---|
| `--ink` | #0F1A2B | page background (blue-ink, not neutral black) |
| `--panel` | #17243A | raised surfaces: keypad, sidebar, modals, table header |
| `--rule` | #2A3A57 | borders, row lines, key outlines |
| `--text` | #E8EDF5 | primary text |
| `--muted` | #93A3BF | secondary text (≥4.5:1 on ink) |
| `--in` | #6FE3CF | clocked in, success, primary action |
| `--out` | #F3B65C | clocked out, warnings, flagged entries |
| `--alert` | #F27A6E | errors, destructive actions |
State colors are only for meaning (in/out/flag/error), never decoration. Text on `--in`/`--out` fills uses `--ink`.

## Type
- **Big Shoulders Display** (500/700/800): the clock, the stamped punch time, the employee name on confirmation, admin page titles. Tall, condensed and industrial, from Chicago signage, so it fills the screen and reads from across a room. Always `font-variant-numeric: tabular-nums` for times.
- Big Shoulders is also used for the kiosk keypad digits and the idle date (Atkinson's slashed zero looks odd at large sizes).
- **Atkinson Hyperlegible Next** (400/600/700): everything else. Designed by the Braille Institute for legibility, which suits a kiosk read in passing and a table of hours read at payroll.
- Scale (1.25 ratio): 14 · 16 · 20 · 25 · 31 · 39 · 49 px; kiosk display sizes in `vh` (clock ≈ 34vh, stamped time ≈ 26vh). Sentence case everywhere. No all-caps labels, no monospace, no eyebrow labels over headings.

## Layout
Kiosk idle: asymmetric split, left-aligned, no centered "card".
```
┌──────────────────────────────────────────────┬─────────────────────┐
│ Company name                                 │ Enter your PIN      │
│                                              │   ● ● ● ○           │
│ 9:41                 (huge, condensed)       │  [1] [2] [3]        │
│ Monday, November 30                          │  [4] [5] [6]        │
│                                              │  [7] [8] [9]        │
│ ◎ Or hold your badge to the reader           │  [⌫] [0] [Clock]    │
├──────────────────────────────────────────────┤                     │
│ Announcement strip (only if set)             │                  ⚙  │
└──────────────────────────────────────────────┴─────────────────────┘
  left ≈ 62%, ink                                right ≈ 38%, --panel
```
Kiosk confirmation: full-screen ink with an 8 px state-colored bar on the left edge and a soft state-colored glow behind the time. Left-aligned stack: "Clocked in" / "Clocked out" (sentence case, state color), first name (display face), **stamped time** (largest element), hours today, then the manager note and announcement as plain text blocks with a thin rule above each. Errors use the same frame in `--alert`, with a heading that says what happened and a line that says what to do.

Admin: narrow left sidebar (`--panel`) with plain-text nav and the current page marked by a 3 px `--in` bar. Content on `--ink`, left-aligned, max ~1200 px. Data in full-width tables with row rules, **not cards**. Dashboard: "Who's in now" as a live list (name, since time, elapsed in tabular figures), then "Needs review" listing flagged entries with an `--out` left rule. Page titles in the display face at 39 px; everything else Atkinson. Radius: 6 px on inputs and buttons, 0 on tables, 14 px on kiosk keys. One shadow level, for modals only.

Print (timesheets): white paper, black text, no ink background. Keep the existing print layout.

## Motion
Only: the stamp on punch; the badge ring slowly breathing on idle (opacity, 2.4 s), as the only ambient motion; key press feedback; modal open. Respect `prefers-reduced-motion` (no stamp scale, no breathing).

## Copy
Plain, sentence case, from the user's side. "Clocked in" / "Clocked out". Errors say what happened and what to do: "We don't recognize that badge. Enter your PIN or ask a manager to set it up." Buttons say what they do ("Save employee", "Export payroll CSV"). No "→" on buttons, no middle-dot meta strings.

## Review against generic defaults (done by orchestrator)
- Dark plus one acid accent is a known default → replaced with blue-ink plus two accents tied to meaning (in/out, morning/evening).
- Big number + small label hero → kept for the clock, because the time *is* the subject; differentiated by the condensed signage face and the stamp moment rather than a gradient.
- SaaS card grid for admin → rejected; tables and lists with rules.
- Inter/system UI → replaced with Atkinson Hyperlegible Next (legibility reason) and Big Shoulders (signage reason).
- Centered layouts → left-aligned asymmetric split.
