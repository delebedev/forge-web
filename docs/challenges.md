# Challenges

## Public puzzle experience

The landing page and lobby link to **Puzzles** at `/puzzles`. A puzzle scheduled
for today (UTC) is the daily. On an unassigned day the server picks from the
published catalog and keeps that pick for the day. The page refreshes at UTC
midnight and on return without interrupting a puzzle in play. After a win it
offers the next unsolved puzzle and a replay. Below it are two other positions
and groups by theme. All puzzles opens the Spellbook, which lists all
published puzzles by difficulty with each
device's progress. Completion is browser-local and best-effort; blocked
storage keeps the state for the current page. Solving it also extends a streak
of consecutive UTC days (`forge:daily-puzzle:streak`).

`/challenge/:id` links remain shareable. Each route loads its `.pzl`
into the Forge browser worker and uses the normal board and puzzle win
condition. The worker's versioned assets can be cached; the release manifest
revalidates. If the list or fixture cannot load, Try again stays on the same
page. Once a board has loaded, play and Retry work without the puzzle service.

A solved puzzle holds on its resting board for 1.2 seconds after its motion has
played (a tap shows the result sooner); a missed one opens its result at once.
The result settles at the foot of the board. A win shows the solution and
offers Next, with Retry and Puzzles as quieter actions. A miss keeps the
objective visible and leads with Retry. Review game lives under board options
when available. Next prefers an unsolved puzzle, then follows catalog order.
Tries and solves are kept
in local storage (`forge:puzzles:progress`). The way out of a puzzle is Puzzles.
`/challenge/random` opens the next unsolved puzzle after the one just played,
or today's puzzle.

## Queue an authored daily

Each draft is one `.pzl` file. Its filename without `.pzl` is the permanent
URL ID: lowercase letters and digits, with hyphens between words. Supply
`Name`, `Goal`, `Turns`, `Description`, `Mission`, `Cover`, `Theme`,
`Difficulty`, `Order` and `Solution`. `Mission:` names the objective and
deadline on the mat; tap it for the full description. `ShowBrief:yes` opens
essential opponent information on entry. `Cover:` names the illustrated card.
`Theme:` groups positions on the home page and `Difficulty:` filters the
Spellbook. `Order:` sets practice order independently of publication date.

Use the development `/challenges` launcher to validate the draft's position
and goal. The engine check skips display-only metadata; Play candidate uses
the original fixture. Play the intended win and the tempting miss on the
board and keep those gestures with the draft. A [position hash](adr/019-position-links.md)
is useful for blind review but does not carry the authored deadline or
solution. Play the authored fixture to check the deadline before queueing.

Connect to the [private operator endpoint](deployment.md#publish-loading-messages)
and load `LEYLINE_WEB_REPLAY_OPERATOR_TOKEN` in your environment. Queue
approved files on the next free future UTC days, in input order:

```sh
bun tools/queue-puzzles.ts --url http://127.0.0.1:8080 --site https://forgeweb.app drafts/one.pzl drafts/two.pzl
```

Write `YYYY-MM-DD=drafts/one.pzl` for an explicit date. `--url` is the
operator connection; `--site` selects the origin in the printed links.
The command validates the files, saves private drafts, assigns the whole
batch in one queue write, then reads back confirmed dates and links.

If a request fails or its reply is lost, rerun the same command. Confirmed
dates do not move or duplicate. An interruption can leave private drafts
but cannot partially assign the batch. To correct or withdraw future
assignments, read the latest [operator queue](http-contract.md#authored-puzzles)
and replace its future entries together at that revision. A published
position and its date cannot be changed. No restart or release is needed.

A puzzle needs one idea and a tempting line that does not win, with about
four permanents a side and four cards in hand at most. The AI's choices can
vary, so play a miss that loses whatever it picks. The first 16 catalog
positions are server seeds. To check their existing win and miss gestures at
390x844, build the app and run `bun run challenge:browser:check --plays`.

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

The launcher also accepts editable puzzle text. Validation runs in a dedicated
browser worker. Editing the text clears earlier validation, and a validated
candidate can be played directly.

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

## Embed a puzzle

Point a same-origin iframe at `/play/position#puzzle/<catalogue-id>`. The host
provides the question, loading surface and navigation. The frame posts
`{ type: 'puzzle-state', phase: 'loading' | 'ready' | 'error' }`, including
`progress` and `status` when loading. Send `restart-puzzle` to replay the
opening. The board sends `close-puzzle` when the player chooses Back to article.
Check the sending window as well as the origin on both sides.

The iframe opens the published fixture outside saved games and daily progress.
The standalone `/challenge/<id>` page provides the full board controls.

Run `bun run challenge:browser:check --embed` after building the frontend and
browser assets. It checks loading, restart on the same worker, an embedded win
and the return to the host.

## Verification

The development journey selects a launcher entry, reaches the standard board,
uses normal prompt controls, reaches an outcome, restarts to the exact initial
position, and returns to the launcher. The development launcher and its fixtures
remain unavailable in production.

`bun run challenge:video [selector]` records a challenge on an emulated iPhone
only; use it when a mobile recording is asked for.
