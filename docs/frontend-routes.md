# Frontend Route Map

One React root renders every route. `client/src/app/main.ts` loads `client/src/app/mount.tsx`,
which installs the route resolver and mounts `RouterProvider` and `ShellRoot`.
`resolveRoute` in `client/src/app/routes.ts` matches `location.pathname` against its
`ROUTES` table; `client/src/shared/router.tsx` owns the router store and `useRouter`,
and `ShellRoot` dispatches on the resolved route name. Entering private play uses a fresh document.
An ordinary table keeps that document while browsing Play or Decks. Returning to public
tracking requires a full page load. Links to `/changelog` also load the
page in full, because its entries arrive in the initial HTML; they open a new tab so a running
game survives. For other routes navigation is client-side.

See [Home Screen installation](../client/src/shared/pwa/README.md) for the Safari guide,
the one-time suggestion and installed launch behavior.

## Routes

| Path                                 | Component                               | Auth?         | Purpose                                                                                                                                                                |
| ------------------------------------ | --------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                  | `LandingPage`                           | no            | Installed apps and returning players open Play. New browser visitors see the introduction.                                                                             |
| `/about`                             | `AboutPage`                             | no            | Marketing/info page                                                                                                                                                    |
| `/privacy`                           | `PrivacyPage`                           | no            | What the site keeps about players, in plain words; linked from About. `docs/analytics.md` has the detail                                                               |
| `/changelog`                         | `ChangelogRoute`                        | no            | Every published update; the web server adds the entries, so links load the page in full                                                                                |
| `/login`                             | `LoginPage`                             | no            | Login/signup forms, replay backdrop                                                                                                                                    |
| `/play/friends`                      | `TableRoute` → `AppShell` → `OpenTable` | no            | On an enabled origin, Play with a friend on Home and in the app menu. Choose a format and a name and open a table.                                                     |
| `/play/table#<code>`                 | `TableRoute` → `TablePage`              | no            | The table: lobby, game and result, for its host and its guests. The code is the invite and stays in the fragment. `?as=2` seats a second person from the same browser. |
| `/play/table?pod#<code>`             | `TableRoute` → `PodPage`                | no            | One invite for a shared eight-seat draft, deck building and private duels. Each browser holds one seat.                                                                |
| `/play/position#v1.…`                | `LinkedPosition` → `GrePlay`            | no            | [Unlisted position](adr/019-position-links.md) in a separate tab, outside saved games and challenge progress                                                           |
| `/play/position#puzzle/:challengeId` | `LinkedPosition` → `GrePlay`            | no            | [Bundled puzzle in a same-origin frame](challenges.md#embed-a-bundled-puzzle)                                                                                          |
| `/play/game`                         | `GameSetupRoute` → `GameSetup`          | no            | Setup: format, deck, opponent. Opens on Commander, or Constructed with `?format=constructed`; guests keep decks in this browser                                        |
| `/play/limited`                      | `LimitedRoute` → `LimitedView`          | no            | Draft/sealed mode picker, `?mode=draft\|sealed`                                                                                                                        |
| `/challenges`                        | `ChallengesView`                        | dev           | Curated puzzle browser; production returns 404                                                                                                                         |
| `/challenges/:challengeId`           | `ChallengesView` → `GrePlay`            | dev           | Launch a curated puzzle on the standard match route                                                                                                                    |
| `/puzzles`                           | `PuzzleHome`                            | no            | Daily puzzle and difficulty-filtered library                                                                                                                           |
| `/challenge/:challengeId`            | `BrowserChallenge` → `GrePlay`          | no            | Daily bundled puzzle rotation and the sixteen bundled puzzles, easy to hard by `Order:`                                                                                |
| `/play/replay`                       | `ReplayView`                            | dev           | Local operator transcript viewer with completeness and submitted-choice inspection; production returns 404                                                             |
| `/decks`                             | `DecksView`                             | no            | Browse, create and import decks. Guests keep their decks in this browser.                                                                                              |
| `/decks/:deckId`                     | `DecksView`                             | account decks | Open a ready-made, browser or account deck by ID.                                                                                                                      |
| `/match/:matchId`                    | `MatchRoute` → `GrePlay`                | no            | Active GRE match route with stored launch config                                                                                                                       |
| `/dev/board`                         | `BoardReview`                           | review        | Seeded interactions and read-only moments in the [opt-in preview](local-iteration.md#review-a-decision-on-another-screen)                                              |
| `/dev/puzzle/:puzzleId`              | `DevLoader`                             | dev, review   | Auto-boot puzzle                                                                                                                                                       |
| `/dev/game`                          | `DevLoader`                             | dev, review   | Auto-boot constructed with default deck                                                                                                                                |
| `/*`                                 | `NotFoundPage`                          | no            | 404 fallback                                                                                                                                                           |

`/` introduces the site to someone new. In an installed app, or once the browser has picked a deck or started a game, `/`,
the logo and every Home link open `/play/game` instead (`client/src/shared/home.ts`). Opening Play or
solving a puzzle does not count. The old `/watch` addresses redirect permanently to `/`, and the
old `/roadmap` addresses redirect permanently to `/changelog`.

`/play/puzzle` and `/play/puzzle/:id` carry no `ROUTES` entry: the puzzle
components are deleted, so those pathnames fall through
to the 404 case like any other unmatched path.

## Layout Structure

```
ShellRoot
├─ landing, about, privacy, login, not-found, dev, board-review — standalone
├─ TableRoute → AppShell → OpenTable (before taking a seat)
├─ TableRoute → Seated (one room for the document)
│  ├─ TablePage → AppShell in the lobby and private Limited preparation, standalone in game
│  └─ ShellRoute → AppShell for Play and Decks while seated
├─ TableRoute → PodPage (standalone)
└─ AppShell (game, replay, match, decks, limited, challenges; only account decks require sign-in here)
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

The singular `/challenge/:challengeId` route is separate. The daily on `/puzzles` selects one of the sixteen bundled positions by UTC day. Bundled versioned
IDs remain direct and shareable; any other id reports that the puzzle is no longer
available. All positions start the pinned Forge browser worker in place. Retry
reuses the worker and position. The result leads to the next unsolved bundled
puzzle. Puzzles returns to the illustrated library. `/challenge/random`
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
| `decksStore`      | `client/src/features/decks/decks-store.ts`           | Account-scoped library, complete selected deck, filters, save/delete aftermath | `DecksView`, `SavedDeckScreen`                |
| `challengesStore` | `client/src/features/challenges/challenges-store.ts` | Curated challenge list and selection                                           | `ChallengesView`                              |

## Navigation flows

### Commander setup

On `/play/game`, select a deck’s title or art to inspect it on the deck screen.
Change opens the collection for one opponent. Cancel leaves that seat as it was.
Each opponent seat accepts any deck in the tiles. Your own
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

Private Limited preparation belongs to the seated player in this browser. Browsing
pauses the editor and auto-pick. An outstanding worker command can still update the
pack or pool. Returning shows the same work, even from a fresh history entry.
Reloading during deck building reopens the pool and its edits; reloading during
picks still loses the draft. Using the deck returns to the lobby. Discarding
the run removes it without choosing a deck for the seat.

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
  → editing saves the deck in progress, without creating a playable deck
  → confirm deck → PUT the deck → {seat1Deck, seat2Deck, courseEvent, courseGame}
  → greSession.startBrowser({seat1Deck, seat2Deck, courseEvent, courseGame, gameType: 'draft'})
  → terminal result → PUT the course's wins/losses
```

### Sealed

```
/play/limited?mode=sealed → pick set → Open Packs
  → sealedStore.startSealed() → worker `sealed` {set, seed} → PUT /api/course-records/{event}
  → deck_build phase → LimitedDeckBuilder (pool pre-populated)
  → editing saves the deck in progress, without creating a playable deck
  → confirm deck → PUT the deck → {seat1Deck, seat2Deck, courseEvent, courseGame}
  → greSession.startBrowser({seat1Deck, seat2Deck, courseEvent, courseGame, gameType: 'sealed'})
  → terminal result → PUT the course's wins/losses

Saved Pools opens a completed pool with its edits, whether or not a deck was
submitted. Draft picks resume from their set; Sealed can reopen its builder
directly. Guest courses are kept in the browser.
```

### Play saved deck

```
/decks → open a saved or ready-made deck → Play button
  → stored as the player's deck → /play/game for a Commander deck, /play/game?format=constructed for any other
  → GameSetup in that format with the deck chosen
```

### Opening and changing decks

Play and Decks use the same posters and paste control. A pasted list opens on
the deck screen with the cards it recognised. Players can resolve unknown
names and choose commanders there, and try again if the deck could not be checked: until
then it can't start a game. A link leaves the paste field open.

- `DeckScreen.tsx` shows the piles, preview, deck count and optional editing controls.
- `SavedDeckScreen.tsx` connects owned decks to a session. Read-only decks offer a copy where allowed.
- `DeckSurface.tsx` keeps the seats and current choice together while switching views.
- `ImportDeck.tsx` handles paste, parsing and opening the result.
- `deck-session.ts` coordinates edits and saves. `decks-store.ts` owns the library and selection.
- `browser-decks.ts` keeps the decks of players without an account in this browser. Account decks use the server. Once there is
  an account, `decks-store.ts` moves them there. A deck that cannot move stays, and the next page load tries again.

## Gameplay boundary

[Architecture](architecture.md) owns the execution host and transports.

## Auth & persistence

Read and write browser storage through `localStore` and `sessionStore`
(`client/src/shared/browser-storage.ts`); lint rejects direct use. A browser that
blocks storage, or a full store, keeps the value for the page instead of throwing.

### localStorage

| Key                                     | Purpose                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `forge:game:playerDeck`                 | Last selected player deck                                                                  |
| `forge:played`                          | A game with a deck started here; Home opens Play                                           |
| `forge:game:opponentDeck`               | Last selected opponent deck                                                                |
| `forge:gre:priority-flag:hideCardArt`   | Hide card art on the board                                                                 |
| `forge-web.hide-card-art`               | Hide card art on every page, for local and test runs                                       |
| `forge-web.board-view.playmat`          | Selected board playmat                                                                     |
| `forge-web.gameplay.manualTriggerOrder` | Ask before ordering simultaneous triggers                                                  |
| `forge.dismissedPuzzleLoadIds`          | Dismissed puzzle intros                                                                    |
| `forge.deviceId`                        | Random device id: replay uploads, telemetry, letters, feature gate picks                   |
| `forge-turn-ten`                        | Statistics id of the latest game that reached turn 10, so a reload does not count it again |
| `forge-table-counted`                   | Latest seat at a friends' table that statistics count, so a rejoin does not count it again |
| `forge.gates`                           | The last feature gate shares this browser got                                              |
| `forge.gate.<name>`                     | A person's own setting for one [feature gate](feature-gates.md)                            |

### sessionStorage

| Key                             | Purpose                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forge:gre:lastMatchConfig`     | Current tab's local launch config; a refresh resumes its match (unless its last two reopenings failed), or starts it, once, when none existed yet; cleared once the match ends                                                                                                                          |
| `forge:gre:resumeAfterReload`   | Attempt id of a start that reloaded the tab onto the live release; the reloaded page reads and removes it, and starts the saved config as a new attempt                                                                                                                                                 |
| `forge:release:startReloadFrom` | Revision the tab last reloaded itself from, for a move to another page, a game start, a saved match or a page whose files are gone; a page still on that revision does not reload again, so a disagreeing `/version.json` or engine costs one reload per revision. A page on another revision clears it |

Draft/sealed refresh-resume reads course state from
`GET /api/course-records` instead of a stored session ID.

## Auth gate (ShellRoot)

1. `authStore` probes `/api/auth/me` with credentials on startup, except for the
   public browser challenge route.
2. Dev mode can bootstrap a session through fake email-code endpoints.
3. Decks and Limited wait for the account check. A player can open ready-made
   and local decks, import, build and keep pools without signing in. Opening
   an account deck while signed out shows the sign-in prompt at the requested URL.
4. The sign-in heading names what the account is for at that destination, and
   the description lists what an account keeps: decks, draft and sealed runs.
5. `LoginPage` navigates to the allowlisted destination after sign-in:
   `returnTo`, else the current path. `loginReturnPath` allows `/decks`,
   `/decks/:deckId` and `/play/limited` with its mode; anything else returns to `/play/game`. `authStore.logout()`
   navigates to `/login`.

## Storybook

`bun run storybook` opens the curated, server-free gameplay catalogue on
localhost:6006. See [storybook.md](storybook.md) for its admission rules,
viewport inspection, and static verification workflow. Live setup, limited,
deck, puzzle, game, and replay routes remain the engine-backed verification
surface.

### Commander import and persistence

The browser engine checks commander eligibility, pairing and color identity.
An unfinished Commander deck can be saved without a commander. It cannot start
a game until it meets the deck requirements. The parser returns
mainboard, sideboard and commandZone independently; companions remain rejected.
A 100-card list without a commander section whose one or two sideboard cards can
be commanders reads them as its commanders (`commandersFromSideboard` in
`client/src/shared/cards/parse-decklist.ts`), the layout many exports use.
POST /api/decks creates an account deck, PUT /api/decks/{deckId} updates it in
place. Reads return commandZone. The editor preserves and displays commanders
while editing the mainboard. Copy as text includes every persisted section.

The library owns list/detail loading and save/delete aftermath; callers do not invalidate or refetch after mutations. Authentication changes clear account-owned values immediately. Editors retain exact card identities and all sections, and drafts cannot cross account identities. See [ADR-007](adr/007-own-complete-decks-in-the-library.md).

Game setup groups decks by format and remembers the selected deck in the
browser. Ready-made decks ship with the client. Copy to my decks creates
an editable deck.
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

A [table](adr/010-invite-only-tables.md) seats two people for Constructed or Limited and up to four players for
Commander, people or computers. It opens as a lobby: everybody picks a name and a deck and says they are
ready, and the host fills or closes empty seats and starts. The game uses the regular desktop `GrePlay`
board, and each person answers only their own decisions. Anyone can concede and keep watching, or leave.
After a game everybody is back in the lobby with their seats and decks.

For new tables, the host can reopen the invitation or choose **Resume table** on Play with Friends.
Guests reopen the same invitation in their original browser. A second tab cannot take over the host.
The host restores a running game before any returning guest can act. Closing the table explicitly
ends it for everyone. Older tables and draft duels keep the relay's time limits. A phone or tablet can host and join; its host, and
anyone choosing an opponent after a shared draft, is told to keep the page open and the screen on. Tables have no public listing, spectator, replay, course or
coaching controls.

Under Limited, two people can bring separate decks or two to eight can
[draft together](adr/016-shared-draft.md). The pod keeps its connection while a pair
plays. The link always rejoins the pod. Only the two players in a duel get its table
code. Each returns to the opponent list with the same deck after the game.
