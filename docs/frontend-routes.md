# Frontend routes

[The route table](../client/src/app/routes.ts) defines the paths, parameters and build
modes. [Mount](../client/src/app/mount.tsx) installs the resolver in the
[router](../client/src/shared/router.tsx). [ShellRoot](../client/src/app/ShellRoot.tsx)
chooses what stays mounted when the address changes.

A URL identifies a screen. To find the running game behind it, see
[where the frames come from](architecture.md#where-the-frames-come-from).
For saved data see [what survives a reload](architecture.md#what-survives-a-reload).

## Routes

| Address | What opens |
| --- | --- |
| `/`, `/commander`, `/about`, `/privacy`, `/login` | Screens of one landing page. [Home](../client/src/shared/home.ts) sends installed apps and browsers that picked a deck or started a game to Play. |
| `/playtest` | Paste a deck list and review it before opening setup. Commander decks open Four players, and 60-card decks open Constructed Duel. |
| `/changelog` | A full page load brings in the changelog entries with the initial HTML. |
| `/play/game` | Commander Duel setup. Use `?players=4` to open Four players, or `?format=constructed` for Constructed. |
| `/decks`, `/decks/:deckId` | Deck library or a particular ready-made, local or account deck. |
| `/play/limited` | Choose a format or go directly to `?mode=draft` or `?mode=sealed`. |
| `/match/:matchId` | [MatchRoute](../client/src/features/match/MatchRoute.tsx) opens the solo board using the tab’s launch configuration. Copying this path does not share a match. |
| `/puzzles`, `/challenge/:challengeId` | [Puzzle library and daily challenge](challenges.md). A public puzzle runs at its own URL. |
| `/replay/:id` | Only a [published game](curated-replays.md) opens. The same page fits a same-origin iframe. |
| `/play/position` | The fragment supplies a [shared position](adr/019-position-links.md) or an [embedded puzzle](challenges.md#embed-a-bundled-puzzle). |
| `/play/friends`, `/play/table` | Open a table or join one by invitation where private play is enabled. |

## Decks and sign-in

Opening a [seat picker](../client/src/features/decks/open-seat.ts) adds a
history entry without changing the URL, so Back closes the picker. Playing
a deck from the library returns to setup in its format.

Decks and Limited wait for the account check. Guests can keep decks and
courses locally. An account deck opened while signed out shows sign-in at
the requested address. [Login return paths](../client/src/features/auth/login-return.ts)
preserve deck destinations, Limited modes and Constructed setup. Other
destinations return to Play.

## Private tables

[TableRoute](../client/src/features/table/table-route.tsx) reads the invitation
from `/play/table#<code>`. The fragment stays out of other page addresses.
An [ordinary invitation](../client/src/shared/table-invite.ts) keeps one room
mounted while the player browses Play or Decks. Returning to the table shows
the same seat. Leaving those pages for the public site loads a fresh document.

For a new table the host can reopen the invitation or choose **Resume table**
on Play with Friends. Guests reopen the invitation in their original browser.
Closing the table explicitly ends it for everyone.

A [shared draft](adr/016-shared-draft.md) uses `/play/table?pod#<code>`.
The invitation rejoins the pod. Two players can play a private duel while
the pod stays connected, then return to the opponent list with their decks.

## Development and review

- `/challenges` and `/challenges/:challengeId` open the development
  [puzzle launcher](challenges.md). The plural path is distinct from the
  public challenge URL.
- `/play/replay` opens the [transcript viewer](../client/src/features/replay/Replay.tsx) in
  development. Production resolves the path but shows the missing page.
- `/dev/game` and `/dev/puzzle/:puzzleId` open a board in development or
  review mode. Only the [board review build](local-iteration.md#review-a-decision-on-another-screen)
  includes `/dev/board`.
