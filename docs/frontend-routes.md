# Frontend Route Map

One React root renders every route. `client/src/app/main.ts` loads `client/src/app/mount.tsx`,
which installs the route resolver and mounts `RouterProvider` and `ShellRoot`.
`resolveRoute` in `client/src/app/routes.ts` matches `location.pathname` against its
`ROUTES` table; `client/src/shared/router.tsx` owns the router store and `useRouter`,
and `ShellRoot` dispatches on the resolved route name. Entering or leaving a
private table uses a full page load to isolate recording. Links to `/changelog` also load the
page in full, because its entries arrive in the initial HTML; they open a new tab so a running
game survives. For other routes navigation is client-side.

## Routes

| Path                       | Component                      | Auth?       | Purpose                                                                                                                                                                |
| -------------------------- | ------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                        | `LandingPage`                  | no          | Introduction for new visitors; opens Play once this browser has played                                                                                                 |
| `/about`                   | `AboutPage`                    | no          | Marketing/info page                                                                                                                                                    |
| `/privacy`                 | `PrivacyPage`                  | no          | What the site keeps about players, in plain words; linked from About. `docs/analytics.md` has the detail                                                               |
| `/roadmap`                 | `RoadmapPage`                  | no          | Curated public feature board; voting needs an account                                                                                                                  |
| `/changelog`               | `ChangelogRoute`               | no          | Every published update; the web server adds the entries, so links load the page in full                                                                                |
| `/login`                   | `LoginPage`                    | no          | Login/signup forms, replay backdrop                                                                                                                                    |
| `/play/friends`            | `TableRoute` → `OpenTable`     | no          | On an enabled origin, Play with a friend on Home and Invite a friend in the app menu. Choose a format and a name and open a table.                                     |
| `/play/table#<code>`       | `TableRoute` → `TablePage`     | no          | The table: lobby, game and result, for its host and its guests. The code is the invite and stays in the fragment. `?as=2` seats a second person from the same browser. |
| `/play/friend#<code>`      | `Friends`                      | no          | Two-player invites from a page opened before tables had a lobby. Without a code it hosts such a room in development; production returns 404.                           |
| `/play/game`               | `GameSetupRoute` → `GameSetup` | no          | Setup: format, deck, opponent. Opens on Commander, or Constructed with `?format=constructed`; saved decks need an account                                                                                                 |
| `/play/limited`            | `LimitedRoute` → `LimitedView` | account     | Draft/sealed mode picker, `?mode=draft\|sealed`                                                                                                                        |
| `/challenges`              | `ChallengesView`               | dev         | Curated puzzle browser; production returns 404                                                                                                                         |
| `/challenges/:challengeId` | `ChallengesView` → `GrePlay`   | dev         | Launch a curated puzzle on the standard match route                                                                                                                    |
| `/challenge/:challengeId`  | `BrowserChallenge` → `GrePlay` | no          | Daily bundled puzzle rotation and the sixteen bundled puzzles, easy to hard by `Order:`                                                                                |
| `/play/replay`             | `ReplayView`                   | dev         | Local operator transcript viewer with completeness and submitted-choice inspection; production returns 404                                                             |
| `/decks`                   | `DecksView`                    | no          | Deck list with filters; the open deck shows as card piles. Ready-made decks are open; saved decks, New and Import need an account                                                     |
| `/decks/:deckId`           | `DecksView`                    | saved decks | Auto-select a deck by its stable ID. A ready-made deck opens without an account                                                                                        |
| `/match/:matchId`          | `MatchRoute` → `GrePlay`       | no          | Active GRE match route with stored launch config                                                                                                                       |
| `/dev/board`               | `BoardReview`                  | review      | Seeded interactions and read-only moments in the [opt-in preview](local-iteration.md#review-a-decision-on-another-screen)                                              |
| `/dev/puzzle/:puzzleId`    | `DevLoader`                    | dev, review | Auto-boot puzzle                                                                                                                                                       |
| `/dev/game`                | `DevLoader`                    | dev, review | Auto-boot constructed with default deck                                                                                                                                |
| `/*`                       | `NotFoundPage`                 | no          | 404 fallback                                                                                                                                                           |

`/` introduces the site to someone new. Once this browser has picked a deck or started a game, `/`,
the logo and every Home link open `/play/game` instead (`client/src/shared/home.ts`). Opening Play or
solving a puzzle does not count. The old `/watch` addresses redirect permanently to `/`.

Roadmap curation and status changes are described in [roadmap.md](roadmap.md).

`/play/puzzle` and `/play/puzzle/:id` carry no `ROUTES` entry: the puzzle
components are deleted, so those pathnames fall through
to the 404 case like any other unmatched path.

## Layout Structure

```
ShellRoot
├─ landing, about, privacy, login, not-found, dev, board-review — standalone
└─ AppShell (game, replay, match, decks, limited, challenges; only limited and a saved deck's page need an account)
   ├─ TopBar or LobbyHeader (navigation, account, and match controls)
   └─ Content
      ├─ /play/* routes: padded glass panel
      └─ /match/*: full-bleed game board (no panel chrome)

/match/* layout:
└─ GrePlay (GRE protocol board, prompts, actions, and diagnostics)
```

`ShellRoot` renders `ChallengesView` for the launcher and concrete challenge
ids. Selecting an id starts `greSession` with puzzle context, then the normal
match route renders `GrePlay`, `Board`, and `PromptDock`. The launcher also owns
an editable candidate draft; see [Challenges](challenges.md).

The singular `/challenge/:challengeId` route is separate. The public Daily
Puzzle link selects one of the sixteen bundled positions by UTC day. Bundled versioned
IDs remain direct and shareable; any other id reports that the puzzle is no longer
available. All positions start the pinned Forge browser worker in place. Retry
reuses the worker and position. The result leads to the next unsolved bundled
puzzle, and its dots open any of them; the way out is Home. `/challenge/random`
opens the bundled puzzle after the one just played, or today's puzzle.

## Stores

Each store is a plain TypeScript class with an explicit `subscribe`/`notify`
shape, read by React through a `createExternalStore` + `useSyncExternalStore`
seams (`client/src/engine/runtime/hooks.ts`, feature-local hook modules, and `client/src/features/match/priority-runtime.ts`).
Single-writer pattern — one store owns each signal.

| Store             | File                                                 | Owns                                                                           | Drives                                        |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------- |
| `authStore`       | `client/src/shared/auth/auth.ts`                     | Cookie session state, player identity                                          | Auth gate, API credentials                    |
| `greStore`        | `client/src/engine/runtime/gre-store.ts`             | GRE state, prompts, actions, connection status                                 | GRE board, diagnostics                        |
| `greSession`      | `client/src/engine/runtime/gre-session.ts`           | Active match config, resume/leave lifecycle                                    | `MatchRoute`, `DevLoader`, cross-route launch |
| `draftStore`      | `client/src/features/limited/draft-store.ts`         | Pack, pool, round/pick, draft phase                                            | `DraftPicking`, `LimitedDeckBuilder`          |
| `sealedStore`     | `client/src/features/limited/sealed-store.ts`        | Pool, sealed phase                                                             | `LimitedDeckBuilder`                          |
| `decksStore`      | `client/src/features/decks/decks-store.ts`           | Account-scoped library, complete selected deck, filters, save/delete aftermath | `DecksView`, `DeckEditor`                     |
| `challengesStore` | `client/src/features/challenges/challenges-store.ts` | Curated challenge list and selection                                           | `ChallengesView`                              |

## Navigation flows

### Commander setup

On `/play/game`, your deck, a chosen duel opponent and every four-player
opponent have View deck. It shows the list used at launch as card piles beside
the seats (`DeckSurface`). Each opponent seat accepts any deck in the tiles. Your own
deck and a deck chosen for the duel opponent are remembered. A remembered opponent
deck that was deleted, or no longer fits, gives way to a random one.
The worker's decklist check returns Forge's suggested minimum bracket and
explanation when all five lists are available. The report is optional and
never gates Start game.

### Viewing and choosing a deck

Play, a friend's table and the lend page share `SeatsLayout`. The open seat lives
in the history entry (`open-seat.ts`) and the address stays the same, so the
browser's Back closes it and the page keeps every choice. `DeckTiles` chooses the deck of
any seat, from saved and ready-made decks or a pasted list. At a table a player
opens their own deck and a computer's, never another person's. The table carries deck
names only, so a computer's deck opens if it is ready-made or was chosen in the same page.

### Constructed game

```
/play/game → choose a deck for each seat (DeckTiles) → Start
  → greSession.startBrowser() → router.navigate('/match/constructed')
  → browser worker starts the match → GRE projection → hydrate
```

### Development challenge

```
/challenges/:challengeId → read /dev/puzzles/{id}.pzl from the Vite dev server
  → greSession.startBrowser({puzzleText}) → router.navigate('/match/puzzle')
  → worker starts the puzzle → hydrate GrePlay
```

The puzzle supplies its initial state and objective only. `greStore` remains the
sole match-state and action owner. Restart awaits retirement of the current
match before launching the exact same puzzle. Return clears the match and opens
the launcher. `/dev/puzzle/:puzzleId` reads the same fixture file and uses the same
match path.

Editable candidates validate authored text in a dedicated browser worker. First
validation explicitly initializes the local engine. Play launches that exact text.

### Draft

```
/play/limited?mode=draft → pick set → Start Draft
  → draftStore.startDraft() → worker `draft` {set, seed, picks: []} → PUT /api/course-records/{event}
  → pick cards (3 rounds) → worker `draft` with the new pick → PUT per pick
  → complete → worker `draft-complete` → pool + bot decks → deck_build phase → LimitedDeckBuilder
  → confirm deck → PUT the deck → {seat1Deck, seat2Deck, courseEvent, courseGame}
  → greSession.startBrowser({seat1Deck, seat2Deck, courseEvent, courseGame, gameType: 'draft'})
  → terminal result → PUT the course's wins/losses
```

### Sealed

```
/play/limited?mode=sealed → pick set → Open Packs
  → sealedStore.startSealed() → worker `sealed` {set, seed} → PUT /api/course-records/{event}
  → deck_build phase → LimitedDeckBuilder (pool pre-populated)
  → confirm deck → PUT the deck → {seat1Deck, seat2Deck, courseEvent, courseGame}
  → greSession.startBrowser({seat1Deck, seat2Deck, courseEvent, courseGame, gameType: 'sealed'})
  → terminal result → PUT the course's wins/losses

Refresh mid-draft or mid-build: {draft,sealed}Store.tryResume() → GET /api/course-records
→ replay the saved picks or reopen the saved pool.
```

### Play saved deck

```
/decks → open a saved or ready-made deck → Play button
  → stored as the player's deck → /play/game for a Commander deck, /play/game?format=constructed for any other
  → GameSetup in that format with the deck chosen
```

### Constructed deck builder

```
/decks → "New" button → DeckEditor (card search beside the deck in piles)
  → search the card index → click a card to add it, click it in the deck to take it out
  → drag, right click or the card's button moves it to the sideboard and back
  → a card the deck may not have is marked, the reason by the count → name deck → Save
  → library save → POST /api/decks → committed list and selected deck → browse

/decks → "Import" button → DeckImportDialog (modal)
  → paste decklist → Check deck (browser engine `decklist` command, card fields from the card index)
  → see structured preview → name deck → "Open in Editor"
  → DeckEditor pre-populated → edit → Save

/decks → select user-owned deck → Edit button
  → complete selected value → DeckEditor draft → library save (PUT /api/decks/{id})

/play/game → View deck → Edit → DeckEditor → Save or Cancel → the same seat, with the saved deck
```

**Key components:**

- `DeckSurface.tsx` — `DeckSurface`, a deck's cards in piles; `OpenDeck`, a finished deck shown on it; `DeckLayout`, a side column and the deck, shared by the library and the editor
- `DeckEditor.tsx` — the editor on the same surface, with `CardSearch.tsx` and basic lands at its side
- `deck-editing.ts` — the draft's card moves and the legality marks
- `shared/cards/decklist-check.ts` — the shared pasted-deck check: parse, unresolved-name recovery, commander selection, format rules and validation
- `shared/cards/DeckImportDialog.tsx` — the import dialog, a view over that check
- `decks-store.ts` — account and selection correlation, card index hydration, committed mutation results
- `deck-value.ts` — complete deck values and presentation projections

## Gameplay boundary

[Architecture](architecture.md) owns the execution host and transports.

## Auth & persistence

Read and write browser storage through `localStore` and `sessionStore`
(`client/src/shared/browser-storage.ts`); lint rejects direct use. A browser that
blocks storage, or a full store, keeps the value for the page instead of throwing.

### localStorage

| Key                                     | Purpose                                              |
| --------------------------------------- | ---------------------------------------------------- |
| `forge:game:playerDeck`                 | Last selected player deck                            |
| `forge:played`                          | A game with a deck started here; Home opens Play     |
| `forge:game:opponentDeck`               | Last selected opponent deck                          |
| `forge:gre:priority-flag:hideCardArt`   | Hide card art on the board                           |
| `forge-web.hide-card-art`               | Hide card art on every page, for local and test runs |
| `forge-web.board-view.playmat`          | Selected board playmat                               |
| `forge-web.gameplay.manualTriggerOrder` | Ask before ordering simultaneous triggers            |
| `forge.dismissedPuzzleLoadIds`          | Dismissed puzzle intros                              |
| `forge.deviceId`                        | Random device id for replay uploads and telemetry    |

### sessionStorage

| Key                             | Purpose                                                                                                                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forge:gre:lastMatchConfig`     | Current tab's local launch config; a refresh resumes its match, or starts it, once, when none existed yet; cleared once the match ends                                                                                                                                          |
| `forge:gre:resumeAfterReload`   | Attempt id of a start that reloaded the tab onto the live release; the reloaded page reads and removes it, and starts the saved config as a new attempt                                                                                                                         |
| `forge:release:startReloadFrom` | Revision the tab last reloaded itself from, for a game start, a saved match or a page whose files are gone; a page still on that revision does not reload again, so a disagreeing `/version.json` or engine costs one reload per revision. A page on another revision clears it |

Draft/sealed refresh-resume reads course state from
`GET /api/course-records` instead of a stored session ID.

## Auth gate (ShellRoot)

1. `authStore` probes `/api/auth/me` with credentials on startup, except for the
   public browser challenge route.
2. Dev mode can bootstrap a session through fake email-code endpoints.
3. `limited` and a saved deck's page need an account. Without a session,
   `ShellRoot` renders the sign-in prompt in place at the requested URL once
   `authStore` is ready, and nothing before then. `/decks` and the ready-made
   decks also wait for `authStore`, then render without an account; New and
   Import lead to sign-in. Every other route renders without an account.
4. The sign-in heading names what the account is for at that destination, and
   the description lists what an account keeps: decks, draft and sealed runs,
   and roadmap votes.
5. `LoginPage` navigates to the allowlisted destination after sign-in:
   `returnTo`, else the current path. `loginReturnPath` allows `/roadmap`,
   `/decks`, `/decks/:deckId` and `/play/limited` with its mode; anything else returns to `/play/game`. `authStore.logout()`
   navigates to `/login`.
6. Without an account, game setup offers starter decks and pasted decklists for
   one game; saving an import needs an account.

## Storybook

`bun run storybook` opens the curated, server-free gameplay catalogue on
localhost:6006. See [storybook.md](storybook.md) for its admission rules,
viewport inspection, and static verification workflow. Live setup, limited,
deck, puzzle, game, and replay routes remain the engine-backed verification
surface.

### Commander import and persistence

The shared check in `client/src/shared/cards/decklist-check.ts` owns parsing, commander
selection, validation, errors, and pending requests; `DeckImportDialog.tsx` renders
it for lobby and library imports.
The library opens the editor with the resolved deck. The lobby requires a playable
deck for its selected format, then saves and selects it. Unmarked imports can
select an optional second commander. The browser engine checks Commander
legality on import and while a deck is edited: commander eligibility, pairing, and the combined
color identity of both commanders across the mainboard and sideboard. The server
checks only a save's shape, including at most two commanders and a commander
for Commander decks (see `docs/architecture.md`). The parser returns
mainboard, sideboard and commandZone independently; companions remain rejected.
A 100-card list without a commander section whose one or two sideboard cards can
be commanders reads them as its commanders (`commandersFromSideboard` in
`client/src/shared/cards/parse-decklist.ts`), the layout many exports use.
POST /api/decks creates an account deck, PUT /api/decks/{deckId} updates it in
place. Reads return commandZone. The editor preserves and displays commanders
while editing the mainboard. Copy as text includes every persisted section.

The library owns list/detail loading and save/delete aftermath; callers do not invalidate or refetch after mutations. Authentication changes clear account-owned values immediately. Editors retain exact card identities and all sections, and drafts cannot cross account identities. See [ADR-007](adr/007-own-complete-decks-in-the-library.md).

The lobby filters library decks by presence of commandZone and sends that zone
in the Commander launch list. Browser storage remembers a selection; the account
database owns saved decks. A new library is empty: ready-made decks come with the
client, and Duplicate saves an editable version of one.
[Commander deck sources and plans](../content/decks/commander/README.md) records their origins.

## Landing game

On a window of at least 920 by 590 pixels the landing page plays one recorded four-player Commander game
in a loop, through `TranscriptFrameSource` and the production board. It does not start the browser engine.
Smaller windows get a still picture and download neither the board nor the game. The picture also stands in
when the board cannot be downloaded.

This board is `watchOnly` (`Board.tsx`): it leaves out the hand, the prompt, the turn line, the log, the
menu, the shortcuts and every control. Nothing on it can be pressed or focused, and pointing at a card still
shows it. Matches, puzzles, bug reports and `/play/replay` keep everything. The game waits while the page or
the table is hidden and stops when the page is left. The file picker, `?src` loading and the playback
controls exist only in development, at `/play/replay`. How the game was recorded: `docs/curated-replays.md`.

## Private tables

A [table](adr/010-invite-only-tables.md) seats two people for Constructed and up to four players for
Commander, people or computers. It opens as a lobby: everybody picks a name and a deck and says they are
ready, and the host fills or closes empty seats and starts. The game uses the regular desktop `GrePlay`
board, and each person answers only their own decisions. Anyone can concede and keep watching, or leave.
After a game everybody is back in the lobby with their seats and decks.

A person who reloads or loses the connection gets their seat back, in the lobby and in a game. A host who
reloads loses the running game, and the table goes back to the lobby. It closes when the host closes it or
stays away for a minute. A phone or tablet is told to use a computer. Tables have no public listing,
spectator, replay, course, draft or coaching controls.
