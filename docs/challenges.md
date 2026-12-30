# Challenges

## Public puzzle experience

The landing page and lobby link to **Puzzles** at `/puzzles`. The daily
rotates by UTC day. After a win it offers the next unsolved puzzle and a
replay. Below it are two other positions and groups by theme. All puzzles opens
the Spellbook. The Spellbook lists all bundled puzzles by difficulty with each
device's progress. Completion is browser-local and best-effort; blocked
storage keeps the state for the current page. Solving it also extends a streak
of consecutive UTC days (`forge:daily-puzzle:streak`).

Bundled `/challenge/:id` links remain shareable. Each route loads its `.pzl`
into the Forge browser worker and uses the normal board and puzzle win
condition. The worker's versioned assets can be cached; the release manifest
revalidates.

A solved puzzle holds on its resting board for 1.2 seconds after its motion has
played (a tap shows the result sooner); a missed one opens its result at once.
The result settles at the foot of the board. A win shows the solution and
offers Next, with Retry and Puzzles as quieter actions. A miss keeps the
objective visible and leads with Retry. Review game lives under board options
when available. Next prefers an unsolved puzzle, then follows catalog order.
Tries and solves are kept
in local storage (`forge:puzzles:progress`). The way out of a puzzle is Puzzles.
`/challenge/random` opens the bundled puzzle after the one just played, or
today's puzzle.

Bundled challenges have one authored catalog: `client/public/challenges/*.pzl`.
`bun run challenge:manifest` derives the frontend manifest from each file's
metadata, and builds reject a stale manifest. Do not maintain a parallel
TypeScript list. `Order:` sets the easy to hard curve that Next and the daily
pick follow. `Mission:` names the objective and deadline on the mat. Tap it
to read the title and full description. Use `ShowBrief:yes` to show essential
opponent information on entry, including when opening a shared link.
`Cover:` names the illustrated card. `Theme:` groups positions
on the home page and `Difficulty:` supplies the Spellbook filter.

A bundled puzzle is built for a phone: one idea, a tempting line that does not
win, at most about four permanents a side and four cards in hand.
`e2e/challenges/challenge-plays.ts` records each puzzle's solution and that
wrong line as board gestures. `bun run challenge:browser:check --plays` plays
both for every puzzle at 390x844 against the browser engine: the solution must
end Solved and the wrong line Not solved yet. Add both lines for a new puzzle
and run the check before opening a PR; it is not a Web CI gate. The AI's
choices can be random, so a wrong line must lose whatever it picks.

State a new puzzle's insight in one sentence before building it. Reject a line
that is only arithmetic, a tutorial in disguise, and a choice the board cannot
show. Forge's AI solving a puzzle does not prove the solution is the only one:
look for other wins yourself.

When a puzzle fails, name the layer before changing it:

- **Idea:** another win, no real choice, or an insight that needs a hint.
- **Format:** a `.pzl` file cannot describe the position.
- **Engine:** a legal action or a rule is missing.
- **AI:** the opponent makes another legal choice.
- **Client:** the engine is right, but the board does not offer the decision.

Fix engine and client faults where they are. Change or drop the puzzle for the rest.

## Retired generated puzzles

Until 2026-12, the server also served a frozen pool of generated puzzles and
took fun, meh or bad ratings for them. Both are gone; `player.db` keeps the
`generated_puzzles` and `puzzle_ratings` tables unread.

## Development launcher

Challenges is a development-only launcher for pinned Leyline puzzle fixtures. It
exists to exercise real game states and prompt families through the product
board. It is unavailable in production.

## Entry and catalog

The Vite dev server serves Leyline fixtures at `/dev/puzzles/<id>.pzl`; release
builds and the product server do not. The frontend development build exposes
Challenges in desktop navigation.

- `/challenges` lists a small curated set of useful fixtures.
- `/challenges/:id` selects a curated fixture and starts it.
- `/dev/puzzle/:id` preserves direct access to any existing fixture.
Each fixture's `[metadata]` section supplies the name, engine goal, turn limit, and supporting
description. A bundled fixture's `Solution:` line names the winning play; the
result shows it after a solve, and Forge ignores the field. The launcher also accepts editable puzzle text. Validation loads
the exact text in a dedicated browser worker. Editing the text clears any
earlier validation, and a validated candidate can be played directly.

## Match ownership

A challenge starts `greSession` with a puzzle initial state plus
`label`, `objective`, and `/challenges` return context. The normal
`/match/puzzle` route renders `GrePlay` and the same tabletop board as a regular match.
`greStore` remains the only board state and action owner.

Candidate play passes its validated text into the same launch path. Restart
creates a fresh match from that text.

The board shows the objective during play. Restart first confirms retirement of
the active match, then launches the same initial fixture. A retirement failure
keeps the current match visible and reports the error. Return retires the match
and opens the launcher. Terminal Restart and Return use the same lifecycle.

Challenges has no separate card renderer, stack, target controls, or gameplay
action adapter. Every prompt family available on the normal board is available
to a puzzle fixture.

## Embed a bundled puzzle

Point a same-origin iframe at `/play/position#puzzle/<catalogue-id>`. The host
provides the question, loading surface and navigation. The frame posts
`{ type: 'puzzle-state', phase: 'loading' | 'ready' | 'error' }`, including
`progress` and `status` when loading. Send `restart-puzzle` to replay the
opening. The board sends `close-puzzle` when the player chooses Back to article.
Check the sending window as well as the origin on both sides.

The iframe opens the bundled fixture outside saved games and daily progress.
The standalone `/challenge/<id>` page provides the full board controls.

Run `bun run challenge:browser:check --embed` after building the frontend and
browser assets. It checks loading, restart on the same worker, an embedded win
and the return to the host.

## Verification

The development journey selects a launcher entry, reaches the standard board,
uses normal prompt controls, reaches an outcome, restarts to the exact initial
position, and returns to the launcher. Production requests for the catalog,
fixture metadata, and arbitrary puzzle starts remain unavailable.

`bun run challenge:video [selector]` records a challenge on an emulated iPhone
only; use it when a mobile recording is asked for.
