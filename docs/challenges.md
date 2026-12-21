# Challenges

## Public puzzle experience

The public header labels the entry **Daily puzzle** and links to one bundled
challenge selected by UTC day. A small New badge becomes Done after the player
wins that day's puzzle. Completion is browser-local and best-effort; blocked
storage keeps the state for the current page. Solving it also extends a streak
of consecutive UTC days (`forge:daily-puzzle:streak`).

Bundled `/challenge/:id` links remain shareable. Each route loads its `.pzl`
into the Forge browser worker and uses the normal board and puzzle win
condition. The worker's versioned assets can be cached; the release manifest
revalidates.

A solved puzzle holds on its resting board for 1.2 seconds after its motion has
played (a tap shows the result sooner); a missed one opens its result at once.
The result says Solved or Not solved yet, with the puzzle's `Solution:` line
after a solve or its objective after a miss. After a solve the primary action
is Next, the next bundled puzzle this device has not solved (the next in
catalog order once all are solved); after a miss it is Retry, with Skip to the
next. One dot per bundled puzzle opens that puzzle. Tries and solves are kept
in local storage (`forge:puzzles:progress`). The way out of a puzzle is Home.
`/challenge/random` opens the bundled puzzle after the one just played, or
today's puzzle.

Bundled challenges have one authored catalog: `client/public/challenges/*.pzl`.
`bun run challenge:manifest` derives the frontend manifest from each file's
metadata, and builds reject a stale manifest. Do not maintain a parallel
TypeScript list. Each file's `Order:` sets its place in the catalog, an easy to
hard curve that Next, the dots and the daily pick follow; Forge ignores the
field.

A bundled puzzle is built for a phone: one idea, a tempting line that does not
win, at most about four permanents a side and four cards in hand.
`e2e/challenges/challenge-plays.ts` records each puzzle's solution and that
wrong line as board gestures. `bun run challenge:browser:check --plays` plays
both for every puzzle at 390x844 against the browser engine: the solution must
end Solved and the wrong line Not solved yet. CI runs it in the Browser Local
lane, so a new puzzle needs an entry there. The AI's choices can be random; a
wrong line must lose whatever it picks (Forge's default AI counters a spell of
mana value 1 only some of the time, for example).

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

## Verification

The development journey selects a launcher entry, reaches the standard board,
uses normal prompt controls, reaches an outcome, restarts to the exact initial
position, and returns to the launcher. Production requests for the catalog,
fixture metadata, and arbitrary puzzle starts remain unavailable.

`bun run challenge:video [selector]` records a challenge on an emulated iPhone
only; use it when a mobile recording is asked for.
