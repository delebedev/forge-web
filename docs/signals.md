# Where a signal goes

A signal is anything the site or server records about itself: an event, an error, a log line, a
number. Each place below answers one question. Send a signal only where its question is asked.

| Place | Question it answers | Goes there | Stays out | Kept |
| --- | --- | --- | --- | --- |
| Better Stack | Is the game healthy right now, and why did it break? | Browser and server errors, the server log, browser health messages, sign-in outcomes, server memory and disk, uptime checks, every health alert | Clicks, recordings, who the player is, a line for each routine success on the server | Raw log 3 days, numbers made from it 30 days, errors 90 days |
| Umami | Do people come, play and return? | Visits, setup and deck steps, game start, first action, turn milestones, ending, kind of game; recordings of pages outside games | Engine startup steps, graphics faults, anything read only to find a fault | Events have no end date, recordings about 2 days |
| Stored games | What happened in this one game? | The whole game | Who played it | For good |

Bug reports come through the report form, not through a signal.

## Adding a signal

Take the first answer that fits:

1. Nobody can name who reads it and what they would do: do not send it.
2. It could raise an alert or explain a failure: Better Stack.
3. It shows how people use the site over weeks: Umami.
4. It is about the course of one game: it belongs in the stored game, and is probably there already.

A signal goes to one place. Game start and ending, sign-ins, deck imports and unsupported browsers are
the exception: Better Stack needs a total that shows a bad release, once per page load for the last
two, and Umami needs one that shows how people get on over weeks, attempt by attempt for imports. Do not copy anything else to a second place.

## Rules for all of them

- Play comes first. Send in the background, never in the path of a decision, never retry in a loop,
  and drop the message if sending fails.
- One message for an outcome, not one for each step. A fault that repeats on a page is sent once.
- A health message carries no account, device, visit, deck or address. Only `game.failed` may carry
  the stored game's id, so the game can be opened, and the browser's random id, so its player can be
  sent a letter about it. The server adds the account from the session, never from the message.
- Field values come from a short fixed list or are numbers. No free text from the player.
- Production traffic only. `traffic=smoke` is left out of health messages and tagged everywhere else.
- A new kind of data, a longer time kept or a new company that sees it changes `/privacy` in the
  same pull request. Document individual technical fields here, not on `/privacy`.
- When the last reader of a signal goes, the signal goes with it.

## How each one is sent

- **Browser errors:** `client/src/shared/observability/reporting.ts`, through our own `/api/errors`.
- **Browser health messages:** `client/src/engine/runtime/game-health.ts`, through our own
  `/api/game-health` into the server log, which is passed on to Better Stack. Better Stack's own
  browser script stays out: it records clicks and page views.
- **Server:** `server/platform/log.ts`. Free disk, free memory and new accounts:
  `server/game-health.ts`, every five minutes. Sign-in: `server/auth/web-auth.ts`.
- **Umami:** `client/src/shared/observability/analytics.ts`. Events and fields: [Analytics](analytics.md).
- **Stored games:** [Replay archive](analytics.md#replay-archive).

Some of today's Umami events break these rules, mostly the engine startup steps. They move or go
once their alerts read Better Stack.

## Sign-in messages

The server writes one line for each outcome, with only `event` in it: no address, account or device. A
failed email also has the mail company's status and the class and code of the error.

- `sign-in.code-sent`: the mail company took the email. Whether it arrived is not known.
- `sign-in.email-failed`: the mail company refused it or could not be reached.
- `sign-in.email-off`: the server has no mail key, so nothing was sent.
- `sign-in.new-account`, `sign-in.returning`: the code was right.
- `sign-in.wrong-code`: a wrong or old code. `sign-in.limited`: too many tries.

Many codes sent and nobody signing in means the emails do not arrive. The state line's
`new_accounts_week` and `new_accounts_week_before` count the accounts made in the last seven days and
in the seven before, so a comparison needs no history.

## Deck import and browser messages

`deck.import` says what came of a list pasted into the import box, private tables included. Each
result is sent once per page load, so these count pages, not attempts.

- `result=opened`: the list became a deck, perhaps with cards left to settle.
- `result=refused`: something in the list itself, such as an unknown card.
- `result=broke`: our fault, with `reason`: card details did not load (`catalog_load_failed`), the
  check stopped (`checker_failed`) or answered nonsense (`checker_invalid_reply`), the page lacks a
  card that the engine knows (`card_details_missing`), or `exception`.
- `result=link`: a link instead of a list. Not a failure; Umami's `deck-link-pasted` has the site.

`browser.unsupported` is a browser that cannot run the engine, once per page load, with the first
missing `capability`. A deck import it stops sends no `deck.import`. A jump after a release means
that we locked somebody out.

## Game health messages

Every kind of game on the live site, friends' tables and linked positions included, sends
`game.ready`, `game.failed` and `game.ended`. The [contract](../server/contract/game-health.ts) lists
every field; the server drops a message with anything else in it.

A table host's `reason=runtime` failure can include the command that reported it (`runtime_operation`)
and a known exception class (`error_class`) and message (`error_message`). The server accepts only
predefined values, never a raw message or stack.

- **Starts:** `game.ready` + `game.failed` with `phase=start`, `saved=false`.
- **Failed share:** `game.failed` with `phase=start`, `saved=false` / starts.
- **Crashed share:** `game.failed` with `phase=play`, `saved=false` / `game.ready`.
- **Results:** `game.ended` by `result`, for this player: `win`, `loss`, `conceded` (they gave up),
  `draw`, or `unknown` when the last messages of a table's game never came. A player knocked out of a
  game that others still play has a `loss`.
- **Left unfinished:** `game.ready` - `game.ended` - `game.failed` with `phase=play`, `saved=false`.
  No message says so, because a closed page may come back and finish its saved game. Read it over a
  day or more: games still being played are in it too. It is a little low: a game that broke, was
  recovered by hand and then ended is subtracted twice.

Leave the reasons `deck-rejected`, `stale-release` and `unsupported` out of all three: the game was
refused, nothing broke. A failure that an automatic retry fixed has `saved=true`; if the player leaves
before the retry is done, it counts as not saved. A resumed or rejoined game sends no second
`game.ready`, and a page reports a game lost at most once. Not counted: a player who leaves or
reloads while the game loads without a fault, a game over before the player's first look at it, and
a saved game that cannot be reopened.

`first_in_tab=true` marks the first game a browser tab loses on a release, reloads included. It tells
several people's failures from one person's retries without saying who failed: count these to see how
many tabs were hit. It is `false` for a saved or refused game and for `reason=host`. The count is a
lower bound: a message that is lost takes the mark with it, unless the browser knew it was offline.

`seats` is how many play, the computer's players included, and `people` how many of those are people:
2 and 1 for a game against one computer, 4 and 3 for three friends and a computer. Both are missing
when the page never reached its table.

At a table each person's page sends its own messages, so four people at one table are four games.

- `reason=host`: the page that runs the game broke, reloaded or stayed away. That page itself names
  what broke, unless it closed or reloaded.
- `reason=connection`: this page never reached the table, or lost it for good. `game_type=unknown`
  when it never learned the kind of game. Giving up on a game that is cut off counts too.
- No failure: a connection that comes back, a restart the table survives, a table its host closes, a
  game its host stops, an old invite, a full table, and anything that happens in the lobby.
- `max_wait_ms` ends with the game's next message, since the next decision may be another person's.
