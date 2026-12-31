# Frontend Data Flow

The [client](../client/) owns the board, pages and browser worker.
All gameplay runs in a browser worker through the pinned Leyline runtime.
The product server in `server/` owns accounts, saved decks, course records,
player letters and replay uploads. It builds without Leyline, Forge
or `browser-engine` and constructs no games. Its optional [private table relay](adr/010-invite-only-tables.md)
forwards packets between the host and guests. On host-owned tables, Forge Nearby can move
an individual guest to a direct WebRTC channel after both players opt in.
A new table keeps its lobby and game in the
host browser. Older tables and draft duels use the same lobby rules on the server. The host worker runs every player and each client receives one GRE projection.
The engine is compiled to WasmGC and has one runtime; a browser that cannot run it
is told to update, and a failed start shows a retryable error. The worker, its
module and the release manifest are described in the [engine guide](../browser-engine/README.md).
[What a player downloads, and when](../browser-engine/runtime.md#what-a-player-downloads-and-when)
covers preloading and what a release makes players download again.
See [ADR 011](adr/011-repository-layout.md) for shared content and build tools.
[ADR 017](adr/017-board-presentation.md) defines board timing and authority.
[ADR 018](adr/018-solo-game-review.md) covers solo review and practice isolation.

```mermaid
graph TB
    subgraph "Match Runtime"
        GRE_LAUNCH["gre-launch.ts<br/><small>build start config</small>"]
        GRE_STORE["runtime/gre-store.ts<br/><small>worker frames/state/actions</small>"]
        GRE_VIEW["GrePlay.tsx<br/><small>shell match board</small>"]
        CHALLENGES["ChallengesView.tsx<br/><small>development puzzle launcher</small>"]
    end

    subgraph "Limited Course"
        DRAFT["draft-store.ts<br/><small>draft commands in the worker, course saved over HTTP</small>"]
        SEALED["sealed-store.ts<br/><small>sealed command in the worker, course saved over HTTP</small>"]
    end

    subgraph "Shell"
        ROUTER["shared/router.tsx + app/routes.ts"]
        CHROME["engine/runtime/hooks.ts + feature hooks<br/><small>external-store hooks</small>"]
    end

    GRE_LAUNCH --> GRE_STORE
    GRE_STORE --> GRE_VIEW
    CHALLENGES --> GRE_LAUNCH
    GRE_STORE --> CHROME
    DRAFT --> GRE_STORE
    SEALED --> GRE_STORE
    ROUTER --> GRE_VIEW
```

## Ownership

| Frontend home                                                | Owner                                                                                                             |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `client/src/app`                                             | Mounting, route table and resolver, page metadata                                                                 |
| `client/src/shell`                                           | Lobby and public page chrome, shared public theme                                                                 |
| `client/src/features/*`                                      | Feature UI, state stores, and feature-specific React hooks; `features/match` owns the game board                  |
| `client/src/shared/api`, `auth`, `cards`, `ui`, `router.tsx` | HTTP contracts/client, cross-feature authentication, card utilities and visuals, generic UI, and the router store |
| `client/src/shared/observability`                            | Analytics, error reporting, telemetry, session replay and failure snapshots                                       |
| `client/src/engine`                                          | Everything between the browser worker and the board: [engine folder guide](../client/src/engine/README.md)        |

- `server/` is the product server, TypeScript on Bun ([folder guide](../server/README.md)). Releases ship
  it compiled by `bun build --compile` as one binary, embedding migrations and
  `content/card-images.sqlite`.
  The database remains `<resolved stateDir>/player.db`.
  The server imports nothing from Leyline; only `browser-engine/`
  builds against the Leyline composite build and launches games.
  A Leyline pin change therefore ships as a frontend release.
  A tab left open across a release learns of it from `/version.json`, which every build writes
  with its revision (`client/src/shared/release/live-release.ts`) and takes it without asking the
  player. [When a tab reloads itself, and when it never does](deployment.md#open-pages), is a promise to
  players; `client/src/app/page-update.ts` decides it for a move to another page.
  When that check misses (it failed, timed out or the page is a cached copy), the live engine
  worker refuses a page of an older protocol with a `stalePage` reply, and the start reloads the
  same way. An old tab also reloads when the files of a match, puzzle, friends or table page are gone
  (`client/src/shared/release/load-page.ts`). A tab reloads itself at most once per revision it was
  on, whatever the reason, so a `/version.json` that keeps disagreeing never loops. After that, a start
  still refused offers a Reload page button, and a page that does not load
  is reported and offers Reload on a tab known to be old, Try again otherwise. If the reload at a
  move is stopped, the chosen page opens in place.
  A browser reuses a `no-cache` page without asking the server when the player goes back to it
  or a phone restores the tab, so such a tab can bring back an old release at any time. Resume
  checks the live release first, even when the page and save agree. An older page can reload
  onto live once without touching the save; otherwise it tries to rebuild the match itself.
  With the same check the page asks the server whether a [feature gate](feature-gates.md) was stopped.
- `browser-engine/` is one Gradle build. Its `forge.web.browser.cards` package owns the card presentation DTOs, Forge projection and Web decklist rules used by the browser worker and its card index build.
- The browser reads cards from the static card index in the
  browser release (`shared/cards/card-index.ts`). `browser-engine`'s
  `cardIndex` task projects every card with that package, adds Commander
  eligibility, color identities, face colors and each commander's color
  exceptions, search names and the limited set list, and the release manifest
  checks its size and SHA-256. The index identifies cards by name; its `grpId`
  values belong to one catalog build. Deck and limited HTTP requests and
  responses carry card names, never runtime identifiers, and the browser
  persists cards by name. Deck search, card display, saved-deck hydration, limited
  pools and the limited set list read it.
- Card legality runs in the session's browser engine, which the next match
  reuses. The page reads a plain pasted list itself
  (`shared/cards/plain-decklist.ts`) and leaves every other list to the engine; either way
  the deck opens unjudged. The deck editor then checks it in the engine, marks
  the cards a deck may not have, and saves it all the same. Game setup checks
  only the deck's size and commander: starter and bot decks are trusted, and the match
  checks a saved deck's cards as it starts. A friend's table checks a saved deck when it is
  chosen. The engine's own start rejects a
  malformed deck through the match screen's launch failure and retry.
  `server/decks.ts` checks only a save's shape: name, format,
  positive card rows, at most 250 cards per main deck or sideboard, at most two
  commanders, a commander for Commander decks, and 200 decks per account.
  Ready-made decks are name lists bundled with the client; a new account starts
  with no saved decks.
- Deck rows are stored by exact card name in `decks.cards` as
  `{MainDeck,Sideboard,CommandZone,Companions}` lists of `{cardName,quantity}`.
  `decks.tile_name` is text. Catalog content changes alone do not invalidate
  name-based storage; a removed or renamed card fails the browser legality
  check the next time the deck is edited or launched.
- Replay viewers read card metadata embedded in the replay journal. A replay
  without it shows cards without names or text; there is no server fallback.
- `server/course-records.ts` keeps one JSON course document per
  account and event in `course_records` (`/api/course-records`). A save names
  the revision it read; a stale revision gets 409 and the browser reloads the
  record. The server checks the JSON object, event name, and size caps per
  document and account. When an earlier page records a result without the
  in-progress field, the server retains that field if the run and submitted
  deck still match. Migration V9 copied existing draft and sealed courses with a pool,
  and their completed draft's bot decks, into documents without a seed.
- `runtime/gre-launch.ts` builds GRE start payloads for constructed, puzzle, and saved-deck entries.
- When the engine dies under a running solo game, `greSession` first replays the IndexedDB save in a fresh worker, through the last answer, and play continues. The save records that the retry ran (`crashRetried`), and only the next answer clears it, so a second death at the same answer, also after a reload, shows the stopped panel with Recover game.
- `worker/browser-match-recovery.ts` reuses the Browser Local seed and in-page journal after an active worker failure. `greSession` permits one recovery attempt for every browser match, puzzles included. Each completed replay move restarts the four-minute timeout. Replay uses a fresh worker and a new match identity and restarts the same game (seed, decks, release). It shows no intermediate frames, keeps the messages before the resync as `history` (which rebuilds the game log and commander damage), and resyncs through the existing connection handshake. Engine version, recovered board, pending choice and boundary state must match before `GreStore` installs the full state and rebound prompt. The final submitted response and all later progress are undone, with an acknowledgement before input resumes. This checks decision continuity, not complete hidden engine state. While the stopped panel shows, the session warms the engine Recover will use; Start again or starting any other game disposes it.
- `runtime/saved-match.ts` keeps the same inputs in IndexedDB for four days (`gre-match-saver.ts` writes them as they are sent), so a reload, a discarded or killed tab, or a closed and reopened browser resumes the match: a reload on the match page resumes straight in, and elsewhere `ResumeOffer` offers it once. After two reopenings in a row that failed or whose page the browser killed, a reloaded match page goes to the setup page instead, where `ResumeOffer` keeps the save and offers Try again; `runtime/match-reopenings.ts` counts them in localStorage, a page the player closed or reloaded does not count, and a reopening that works starts the count again. A page reloaded before its match existed starts it again, once per launch (`reloadStarted` in the tab's launch config, saved before the load and dropped once the match exists); a second reload opens the start screen, or the puzzle's own Try again, with a line that the game could not start; one reloaded after its match ended goes to the start screen. A resume replays every saved input, rebuilds the game log from the replay's history and checks the last board; it runs on the engine the match began on while the site still has it (`runtime/game-releases.ts`). A later handshake in the save replays as a fresh one. Only the page that started a match writes its save, and a match another open tab is still playing is not offered.
- Browser match journals contain local decisions and frames. Players may upload
  them through the authenticated replay API. Existing operator replay reads remain available.
- `runtime/gre-store.ts` owns frame-source attachment, state projection, actions,
  prompt binding and the presentation cursor. Browser workers and read-only replay sources share this fold.
  Game analytics (`gre-game-analytics.ts`), diagnostics (`gre-diagnostics.ts`) and replay
  collection (`gre-replay-recorder.ts`) observe the store through the events in
  `gre-store-events.ts` and never write its fields.
  React reads it through `engine/runtime/hooks.ts`.
  Its `state/game-log.ts` fold retains at most 100 gameplay events for the board's Game log drawer. It reads transient action, transfer and damage annotations, `DieRoll` and `CoinFlip` rows, `ChoiceResult` rows (the objects a player chose for an effect, and named values: a static-list value such as a creature type, colour or card name, a chosen number, or a number chosen at random; a static list with no names to show, such as counter types, is left out), new persistent `CardRevealed` rows ([Remembering a public reveal](#remembering-a-public-reveal)), plus authoritative life totals. Card references enter history only when visible to the viewer in that frame. Full snapshots do not invent events, recovery discards events beyond a rolled-back boundary, and an explicit source reset or new match clears the history. Same-match reconnects retain it.
- `runtime/gre-dispatch.ts` owns prompt lifetime, response correlation, source
  guards, waiting, rejection, retirement, and publication. Every interactive
  family under `runtime/prompts/` owns its request, draft, constraints, projected
  instructions, and response details. Exact-view typed bindings stay outside
  serializable board snapshots. [ADR-006](adr/006-family-owned-prompt-controls.md)
  owns composition and the change scope for adding a family.
- `client/src/features/challenges/ChallengesView.tsx` owns the development launcher and
  resolves curated challenge identities. It passes puzzle identity, label,
  objective, and return path into `greSession`; the normal `GrePlay` board owns
  every puzzle interaction and terminal state.
- `features/decks/decks-store.ts` owns account-scoped saved-deck values, metadata loading, selection freshness, and mutation aftermath. Editors keep unsaved drafts with original card identities and all sections. The library publishes committed values and rejects old-account completions. [ADR-007](adr/007-own-complete-decks-in-the-library.md) records the ownership and presentation limits. `features/decks/ready-made-decks.ts` turns the bundled lists into the same deck values from the card index; they stay outside the store, need no account and cannot be edited.
- `features/limited/draft-store.ts` and `features/limited/sealed-store.ts` own limited course state (pool, phase, submitted deck, match launch). They run draft and sealed commands in the browser engine and save the course as one document under `/api/course-records`.
- `shared/cards/catalog.ts` projects card index entries to DraftCards, holds the placeholder shape, and counts card names into deck rows.

## Gameplay state and explanations

Forge decides what is true and which actions are legal. Leyline carries that answer to each viewer. Web projects it into [cards and inspection](design.md#cards-and-inspection). Keep three questions separate.

| Question           | Evidence Web uses                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What is true now?  | The object's current characteristics and standing annotations. Read totals directly. Never add a modifier to an already modified value.                                                                            |
| What can I do now? | The actions and prompt for this decision. An explicit prohibition can explain an inactive ability. A missing action alone gives no reason.                                                                         |
| What caused it?    | The relationship between the affected instance, its visible source and, where supplied, the specific ability. Use the catalogue for wording and artwork. Two copies with the same name can have different effects. |

Resolve links in the viewer's displayed snapshot. Respect visibility, zone changes, annotation retirement and the lifetime of the decision. A replay must not borrow a later action or reveal a hidden source. Derive these facts once in the state projection so the miniature, inspection and accessible controls agree.

When Forge knows a fact that the client cannot express, extend the shared Leyline projection. A card name or a sentence of rules text cannot establish a restriction, identify its source or decide legality. Check the whole transition with a real position, including an unaffected ability or second copy and the moment the effect ends.

### Where the board reads each fact

The live [object](../client/src/engine/state/gre-card-view.ts) and its [standing annotations](../client/src/engine/state/permanent-state.ts) come before the printed card.

| Fact                                                           | Read from                                                                                                                                                                        |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name, artwork, printed text                                    | The card catalogue, by the object's `grpId`. A `CopiedObject` row shows a public permanent as the card it copies. The object's own title counts only while an effect renames it. |
| Type line, power and toughness                                 | The object. The printed values fill in only when the object states none.                                                                                                         |
| Colours, tapped, face down, damage, summoning sickness, combat | The object.                                                                                                                                                                      |
| Counters                                                       | `Counter` rows and the object's `forgeCounters`.                                                                                                                                 |
| Keywords                                                       | The card catalogue for printed ones. `AddAbility` rows add to them. `RemoveAbility` rows and the object's own ability list take them away.                                       |
| The mark on a changed stat, and its source                     | `ModifiedPower` and `ModifiedToughness` rows. They never supply the value.                                                                                                       |
| Attachments, class level, unlocked doors, remaining uses       | `Attachment`, `ClassLevel`, `Designation`, `LoyaltyActivationsRemaining` and `AbilityExhausted` rows.                                                                            |

### Finding where a wrong board starts

Ask in this order and fix the first layer that is wrong.

| Question                | Look at                                                                                 | A fault here                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Did the game change?    | Forge's current characteristics and legal actions                                       | The rule itself went wrong, and the board shows it faithfully                          |
| Did Leyline carry it?   | The live object, the effect's source, the affected instances, the row's removal         | Giant Growth's bonus names the creature it pumps as its own source                     |
| Did Web understand it?  | The board projection, the actions offered now, the related objects                      | A creature's mana ability goes missing because only the row of lands is checked        |
| Can the player read it? | The resting board, then hover or focus, then inspection, then the same moment in replay | One cause shown twice, a dimmed line without a reason, a note that outlives its effect |

Compare an affected object with an unaffected neighbour, before, during and after the effect. When who may see something matters, check from the other seat too. If the source is unknown, show the result without naming one.

### Remembering a public reveal

In Recent plays and the game log, Lay of the Land can reveal Forest even when the next update has already removed the view. [Game events](../client/src/engine/state/game-events.ts) pair a fresh, viewer-allowed [CardRevealed](../leyline/docs/protocol/annotations/CardRevealed.md) row with its face-up, public `RevealedCard`. A companion in hand can have that view before the reveal. Each effect groups the cards of one owner. Two views of the same printing count twice. The source is named only when visible.

History keeps the visible card definitions for later name lookup. It grants no access to the destination object. A private search such as Demonic Tutor, a private look, a transfer alone or a full resync supplies no reveal event. The board adds no wait or input. During combat or stack activity the full log remains available from Board options.

[Game log tests](../client/src/engine/state/game-log.test.ts) cover repeated views, retirement and visibility. The [store test](../client/src/engine/runtime/gre-store-publication.test.ts) retires the public view within one batch.

## Limited-to-GRE Flow

1. Draft or sealed starts in the browser engine (`draft`, `sealed` worker commands). Each command replays the course from `{set, seed, picks, catalogVersion}` alone, so no engine state outlives a command.
   Forge Web builds its set list in `BrowserCardIndex`. The catalog and worker both use `BrowserLimited.isSupported` to check Forge's draft boosters and rankings. Commander and Conspiracy need additional draft interactions. The catalog validates the color groups and signpost cards in [draft guides](../content/draft-guides/README.md) against the selected editions. For other sets it lists early commons and uncommons from Forge's rankings.
2. The course document is saved under `/api/course-records/{eventName}` after every pick, the completed draft's pool and bot decks, the submitted deck, and every game result. A save names the revision it read; a 409 reloads the saved document. A reload or another browser on the same account resumes from the document.
3. A draft whose catalog version differs from the loaded worker cannot replay its picks; the player discards it and starts again. Courses copied from the old schema have no seed and open at deck building or games.
4. The worker ranks each pack against the player's picks. Auto-pick uses the same save path as a manual pick. `LimitedDeckBuilder.tsx` keeps the deck in progress separate from the submitted deck. Edits are saved in the browser before being sent to the account. They don't change the course phase or what may play; only submission changes the deck used by `greSession.startBrowser`. Draft opponents take the pod's bot decks in seat order; a sealed opponent plays a copy of the submitted deck. Private tables and pods keep builder edits in the browser, not in solo courses or on the relay.
5. A terminal local outcome adds the win or loss to the course document. The launch names the number of games already recorded, so a repeated report saves nothing. Seven wins or three losses finish the course. This solo progression trusts the browser outcome.
6. The next game is unavailable until the result is saved. A failed save stays visible with retry. Leaving before saving requires confirmation. Reload resumes a live local game from its save.
