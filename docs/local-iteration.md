# Local iteration

Run commands from the repository root. For component work, jump to
[Storybook](#storybook-only).

## Select and start

To play a game locally on macOS or Linux, you'll need Git, Node.js 24,
Bun 1.3.11 or later, JDK 21, Maven 3.9 or later, Python 3, OpenSSL and
[just](https://just.systems/).

### Bootstrap

```sh
bun run bootstrap
cp .env.example .env.local
bun run browser:assets
```

Bootstrap checks out the pinned submodules and installs build dependencies.
Repeat the [asset build](../browser-engine/README.md#build-and-run) after
changing the engine or card catalog.

### Start

In one terminal, start the API. The example configuration uses a fixed login
code and stores the database in `dev-state.local/`. Keep this server on loopback.

```sh
set -a
. ./.env.local
set +a
export LEYLINE_WEB_AUTH_SECRET="$(openssl rand -hex 32)"
bun run server
```

Once the API listens on port 8080, seed the account and start Vite in a second
terminal. Seeding adds missing starter decks and keeps your edits.

```sh
bun run dev:seed
bun run dev --host 127.0.0.1 --port 5173 --strictPort
```

Open [the local app](http://127.0.0.1:5173) and sign in as
`player@example.test` with code `123456`.

### Review the tabletop board

The app, development games, puzzles and replays use the same board in
`client/src/features/match/tabletop/`. With browser assets built, open a
[full game](http://127.0.0.1:5173/dev/game) or [a puzzle](http://127.0.0.1:5173/dev/puzzle/siege-zendikar).
Use `/dev/puzzle/<slug>` for other puzzles. Try attacking Liliana in
`planeswalker-combat-destroy`, kicking a spell in `kicker-burst-lethal` or
choosing a room in `venture-lost-mine`. Check the next decision or result.
The match session owns timing, commands and recovery in every case.

### Review a decision on another screen

Run `bun run dev --mode board-review` in place of the usual frontend command.
Open [Board review](http://127.0.0.1:5173/dev/board) to start a seeded hand or
a specific decision. For a built preview use `bun x vite build --mode board-review`
and `bun x vite preview --mode board-review` together. Only the listed puzzles
are bundled. Use a trusted local network and a dedicated output directory if
you also build for release. Never publish this preview.

In solo play, open **Game menu → Save moment**, optionally describe what
felt wrong, then choose **Save replay**. Copy the link or open it from the
review page on the same device. The replay opens read-only at the saved
decision. Step back to see how it happened. It preserves game messages,
including hand contents, and the viewport, build and note. Anyone who can
reach this preview and has the link can read it.

The preview host keeps the last 12 files in `~/.cache/forge-web/moments`.
Set `FORGE_WEB_REVIEW_DIR` to a dedicated private directory to change it.
Links expire as older files rotate out. No review routes, fixtures or saving
controls are enabled in a normal production build.

### Hide card art

Pull request pictures must not show card art. Run this in the browser console,
then reload:

```js
localStorage.setItem('forge-web.hide-card-art', 'true')
```

Every card picture, on the board and on every other page, becomes a blank one of
the same size, so the layout stays as it is. Remove the key to bring the art back.
In a browser test call `hideCardArt(page)` from `e2e/support/card-art.ts`. Storybook's
Card art toolbar item is the same switch, and `bun run shots` turns it on unless
you pass `--art`. **Show card art** in Settings → Sound & board is a player's setting: it covers
only the board and rearranges the stack.

### Edit and troubleshoot

- If sign-in or deck loading fails, check `/api/health` on both ports. If you change
  `LEYLINE_WEB_PORT`, set `LEYLINE_WEBDOOR_URL` for Vite and `FORGE_WEB_DEV_URL`
  for seeding to the new API URL.
- If a game fails to start, check `/browser-engine/release.json` on Vite.
  Rebuild missing or stale assets, then reload. Use a browser with WasmGC support.
- Vite reloads frontend edits. After server edits, rerun `bun run server` in the
  same terminal to keep the auth secret and database settings.
- The [browser suites](../e2e/suites.json) start their own services.

## Check an edit

Run `bun run focus` from the root while editing `client/src` or `server`.
It follows TypeScript imports backwards from staged, unstaged and untracked files,
runs related Bun tests, and lists stories to inspect. Pass individual paths to
focus on just those edits, including files you already committed:

```sh
bun run focus client/src/features/decks/deck-editing.ts
STORYBOOK_URL=http://localhost:6006 bun run focus --list client/src/features/decks/SavedDeckScreen.stories.tsx
```

`--list` skips execution. With [Storybook running](#storybook-only),
`STORYBOOK_URL` adds direct preview links. Stories are for manual inspection here.
Shared imports can select many tests; dynamic lookups, deleted files, CSS imports
inside stylesheets and configuration changes can escape selection. Use
`bun run ci:local` for the full plan after committing.

## Storybook only

Use Node.js 24 and Bun 1.3.11 or later.

```sh
bun install --frozen-lockfile
bun run storybook
```

Open the URL Storybook prints to explore the [component catalogue](storybook.md).
The stories use fixtures and run without the server or engine.

## Coupled Leyline fixes

1. Bootstrap Forge Web before branching in `leyline/`, since bootstrap restores
   the committed pin. Follow `leyline/AGENTS.md` for the submodule's Git hooks.
2. Test Leyline, rebuild the Web assets, and run the affected Web checks. Push the
   Leyline branch before committing its SHA as the Web pin, then open both PRs.
3. Land Leyline first. A regular merge preserves the reviewed pin. For a squash
   merge, pin the resulting commit from `origin/main`, verify its tree matches
   the reviewed candidate, and rerun the affected Web checks on the new pin.
4. Update the pin and rerun the affected checks whenever Leyline review changes it.
   Before landing Web, verify that the committed pin is reachable from Leyline's
   `origin/main`.

```sh
git -C leyline fetch origin
git -C leyline merge-base --is-ancestor "$(git rev-parse HEAD:leyline)" origin/main
```

## Browser checks

After `bun run browser:assets`, pick the suite or filter to one scenario:

```sh
bun run e2e product --workers=1
bun run e2e engine --workers=1 -g 'a reloaded match page'
```

The engine suite defaults to desktop Chrome. To use another installed
Playwright browser, set `FORGE_WEB_ENGINE_BROWSER` to `chromium`, `firefox`, or
`webkit`. `FORGE_WEB_ENGINE_DEVICE` accepts `iphone`, `ipad`, or `android`.

`bun run e2e transport --workers=1` checks the browser without an engine; it
defaults to Playwright's Chromium and also takes `FORGE_WEB_ENGINE_BROWSER`.
Use [challenge tools](challenges.md) for puzzle playthroughs and
`bun run e2e telemetry` to check live telemetry delivery. Both are manual;
the telemetry check sends events to external sinks.

### Cross-build solo resume

Enabled in production without release-specific configuration. Set
`VITE_CROSS_BUILD_SOLO_RESUME=off` at build time to disable it, or `=on` to
enable it locally. Save a solo Constructed or Commander game after answering
a decision. Serve a different engine on the same origin. If the original
engine is still available and compatible, [the page uses it](deployment.md#a-saved-solo-game-and-a-new-engine).

To exercise the fallback, have the local server return HTTP 404 for
`/browser-engine/releases/<saved-engine-id>.json` before reopening the save.
A network error leaves the lookup retryable. Recover game uses its own replay
checks and cannot start a cross-build trial.

The trial requires a saved decision, visible board, RNG position and one
bound answer at the end of the save. An absent AI-cut record or a nonempty
schedule is out of scope. Replay must reach the next decision and reoffer it
after reconnect. The new build takes over only after it commits a replacement
of the exact original save. New saves and verified rebuilds use keys older
tabs never write or clear. Retiring a save leaves a per-match marker so an
older tab cannot bring it back. A same-engine resume rotates the writer but
carries over any spent trial.

Once the destination build is confirmed, the trial's deadline is 60 seconds
from rebuild start. Each completed replay move restarts those 60 seconds.
Same-engine recovery uses 240 seconds and also restarts on each completed move.
Each saved attempt can try cross-build resume only once,
even after another release. Cancellation before the trial claim commits does
not spend it. A timeout or worker close before promotion commits leaves the
original in place. If the worker closes after commit, the destination save
remains available to reopen. Download and storage errors leave a retry;
an incompatible replay keeps the save and leaves the player free to discard
it or start a new game. Matching these
observations does not establish hidden-state equivalence.

### Engine copies

Off by default, behind the [feature gate](feature-gates.md) `match_copies_3`. A copy of the engine is kept beside a saved game, so that a
resume replays only the last inputs; [why and how](adr/024-copy-the-engine-beside-a-save.md).
The console turns it on in one browser, on a computer and not in Firefox, from the next page load:

```js
localStorage.setItem('forge.gate.match_copies_3', 'on')
```

| Check                                                                                        | Proves                                                                                                                                                                                                  | Runs                                                  |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| [wasm-copy.ts](../browser-engine/tools/wasm-copy.ts), part of `bun run engine:wasm-parity`   | A game moved to a fresh engine between answers sends the same frames as one that never moved, for both people at a table and with an AI that runs out of time                                           | CI, with the parity gate                              |
| `bun test client/src/engine`                                                                 | Who gets copies, when one is taken, every reason to replay the inputs instead, and that a crash is tried once each way, not again                                                                       | CI, with the unit tests                               |
| [match-copy.spec.ts](../e2e/engine/match-copy.spec.ts): `bun run e2e match-copy --workers=1` | In a real browser: a duel, a draft, a sealed and a 2 vs 2 game come back from the copy after a reload and after their page was killed, a dead worker too; a damaged copy is found and the inputs replay | By hand, here or [in CI](ci.md#runtime-browser-proof) |

The last one needs `bun run browser:assets` first. Set `FORGE_WEB_ENGINE_BROWSER=webkit`
for WebKit. Outside Linux only Chromium can kill a page; the others leave that return out. The last tests need both browsers installed. Run it after a change to the worker's commands, the saved match or
[TeaVM](../browser-engine/runtime.md#when-teavm-is-upgraded).

### Installed app safe areas

A tablet viewport alone can leave all insets at zero. In a touch-enabled
Playwright Chromium page, try a landscape viewport and a nonzero top inset.

```js
await page.setViewportSize({ width: 1194, height: 834 })
const session = await page.context().newCDPSession(page)
await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24 } })
```

On Play, check that the Decks link starts at or below 24 CSS pixels, then tap
Decks and Play. Repeat upright and with zero inset. The value is a test input.
Use a Home Screen launch on the device to verify the actual status bar and touch handling.

### Shared draft

After building the browser assets, run `node browser-engine/tools/wasm-draft-pod.ts`
to compare a fresh module against uninterrupted picking. The desktop check
`bun run e2e draft-pod --workers=1` takes two browsers through a shared draft,
a reload for each person, deck building, a duel and a return to the same pod.
It runs separately from the regular engine journeys.

### Watch a complete game in board review

Use the same private moment file and URL as a saved decision. A version 1 GRE bundle with
`source: "board-review"` and `review.fullGame: true` opens paused on the first board.
A saved decision still starts at its last frame. Append `#turn=8` or `#f=42` to start elsewhere,
including inside a same-origin iframe. Frames count applied GRE messages from one, handshake
included. Leave the rest of the game in the bundle so stepping works both ways.
The transport offers play, pause, speed, turn and stack navigation. The recorded seat stays
fixed. An inbound choice shows what the player submitted, without implying acceptance.
This viewer is available only in board-review mode.
