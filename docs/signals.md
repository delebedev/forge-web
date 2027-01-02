# Where a signal goes

A signal is anything the site or server records about itself: an event, an error, a log line, a
number. Each place below answers one question. Send a signal only where its question is asked.

| Place        | Question it answers                                  | Goes there                                                                                                                                      | Stays out                                                                            | Kept                                                         |
| ------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Better Stack | Is the game healthy right now, and why did it break? | Browser and server errors, the server log, browser health messages, sign-in outcomes, server memory and disk, uptime checks, every health alert | Clicks, recordings, who the player is, a line for each routine success on the server | Raw log 3 days, numbers made from it 30 days, errors 90 days |
| Umami        | Do people come, play and return?                     | Visits, setup and deck steps, game start, first action, turn 10, ending, kind of game                                                           | Engine startup steps, graphics faults, anything read only to find a fault            | Events have no end date                                      |
| Stored games | What happened in this one game?                      | The whole game                                                                                                                                  | Who played it                                                                        | For good                                                     |

Bug reports come through the report form, not through a signal.

## Adding a signal

Take the first answer that fits:

1. Nobody can name who reads it and what they would do: do not send it.
2. It could raise an alert or explain a failure: Better Stack.
3. It shows how people use the site over weeks: Umami.
4. It is about the course of one game: it belongs in the stored game, and is probably there already.

A signal goes to one place. Game start and ending, sign-ins, deck imports and unsupported browsers are
the exception: Better Stack needs a total that shows a bad release, once per page load for the last
two, and Umami needs one that shows how people get on over weeks, attempt by attempt for imports. Table pages also
report leaving and page closure to both. Umami counts page exits over time, including hiding.
A [table trace](#table-tracing) compares exits across one game’s seats and remembers hiding
on the next observation, if there is one.
Keep the diagnostic references out of Umami.

## Rules for all of them

- Play comes first. Send in the background, never in the path of a decision, never retry in a loop,
  and drop the message if sending fails.
- One message for an outcome, not one for each step. A fault that repeats on a page is sent once.
  The exception is `table.trace`. It records several milestones per page, including each
  interruption and return, so a second lost connection remains visible.
- A logged health message carries no account, device, visit, deck or address, with these exceptions.
  `game.failed` and `game.slow` may carry the stored game's id, so the game can be opened.
  `game.failed` may carry the browser's random id, so its player can be sent a letter about it, and
  the server adds the account from the session, never from the message. A refused start names neither
  browser nor account.
  An operator who knows the identity of a game can derive the same `game_ref`
  ([ADR 026](adr/026-table-tracing.md)). A table uses its stored match ID.
  Each page has a random `page_ref` for that game only.
- `game.ready` brings the browser's random id only to count players. The server never logs it.
- Except for the fixed-shape identifiers above, fields use short lists or numbers. No free text from the player.
- A [feature gate](feature-gates.md#what-we-record) goes on the messages that already mark the moment, only while it is
  being rolled out. It gets no message of its own.
- Production traffic only. `traffic=smoke` is left out of health messages and tagged everywhere else.
- When the last reader of a signal goes, the signal goes with it.

## How each one is sent

- **Browser errors:** `client/src/shared/observability/reporting.ts`, through our own `/api/errors`.
- **Browser health messages:** `client/src/engine/runtime/game-health.ts`, through our own
  `/api/game-health` and `/api/table-trace` into the server log, which is passed on to Better Stack. Better Stack's own
  browser script stays out: it records clicks and page views.
- **Server:** `server/platform/log.ts`. Free disk, free memory, new accounts and players:
  `server/game-health.ts`, every five minutes. Sign-in: `server/auth/web-auth.ts`.
- **Umami:** `client/src/shared/observability/analytics.ts`. Events and fields: [Analytics](analytics.md).
- **Stored games:** [Replay archive](analytics.md#replay-archive).

Some of today's Umami events break these rules, mostly the engine startup steps. They move or go
once their alerts read Better Stack.

The [browser lifecycle note](analytics.md#browser-local-lifecycle) extends the existing
Umami `lost` and `page-exit` comparison for page loss. It adds only bounded game
and page state, with no card names, prompt text or new identifier. It is not
copied into the health log.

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

## Players

The state line also counts the different people who started a game this hour and this day so far, in
UTC: `players_hour_registered`, `players_hour_guest`, `players_day_registered` and
`players_day_guest`. The same four with `last_` before `hour` and `day` are the totals of the finished
hour and day, the day's only in the first hour of the next. A guest is a browser, so one
person with two browsers counts twice, and somebody who signs in between games counts once as each.
A browser that keeps no id is not counted. The ids stay in `player-counts.db` on the server
and are deleted an hour after their day ends.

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
Two-Headed Giant Commander uses `game_type=commander-2hg` in solo games and at friends' tables.

- `engine` in `game.ready` is what `load_ms` waited for: `running` (the engine was up), `saved` (it
  started from files the browser had) or `downloaded` (they came over the network first). Compare
  load times only within one of them. A table's guest runs no engine and sends none.
- `game.slow`: the player waited 30 seconds after an answer for the next decision. It is sent while
  the wait lasts, once per game and page, so it also tells of players who then leave. `hidden=true`
  means that the page was in the background, where a browser may slow or stop the engine. At a table
  the wait can be another person's.
- `waits_10s`, `waits_30s` and `waits_60s` in `game.ended` count the waits at least that long; a wait
  of 60 seconds is in all three. Players who closed the page are not in them, nor is a wait still
  running at End Match.
- `game.vanished`: the browser killed the page during a game, mostly for memory, and the tab came
  back. A tab that never returns is not counted, nor is a table's game or a linked
  position. Table pages have a separate lifecycle note in the same product analytics
  event as solo pages; it never feeds this health message or its alert. The game is usually still
  there to resume, so this is no `game.failed`.

`gate_<name>` in `game.ready`, `game.failed`, `game.slow`, `game.ended` and `game.vanished` is a
[feature gate](feature-gates.md#what-we-record) being rolled out, with `on`, `off` or `late`: the answer that game started
with. `Feature gate changed` is logged once for each change of a share, with `gate`, `old` and `new`. The server drops a gate it does not know and keeps the message.

A table host's `reason=runtime` failure can include the command that reported it (`runtime_operation`)
and a known exception class (`error_class`) and message (`error_message`). The server accepts only
predefined values, never a raw message or stack.

- `game.catalog-timeout` is not a game failure. Once per game in the solo page or table host's
  worker, it says whether a display lookup was still queued or had started, and whether a newer
  game state arrived (`advanced`), the worker failed (`stopped`), or neither was observed within
  a minute (`unobserved`). A heartbeat is not board progress. A worker from an older release can
  leave the lookup phase `unknown`. This message carries no game, person or card identifier.

- **Starts:** `game.ready` + `game.failed` with `phase=start`, `saved=false`.
- **Failed share:** `game.failed` with `phase=start`, `saved=false` / starts.
- **Crashed share:** `game.failed` with `phase=play`, `saved=false` / `game.ready`.
- **Results:** `game.ended` by `result`, for this player: `win`, `loss`, `conceded` (they gave up:
  Concede at a table, End Match in a game on their own; turn 0 is the opening hand), `draw`, or
  `unknown` when the last messages of a table's game never came. A player knocked out of a game that
  others still play has a `loss`.
- **Left unfinished:** `game.ready` - `game.ended` - `game.failed` with `phase=play`, `saved=false`.
  These closed the page, declined to resume, left a table without Concede, or left or retried a
  puzzle. No message says so, because a closed page may come back and finish its saved game. Read it
  over a day or more: games still being played are in it too. It is a little low: a game that broke, was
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
- `route` is how a guest's page reaches the host: `direct` between the two browsers, or `forwarded` by
  our server. Every game message of a guest at a table its host's browser owns has the latest one.
  `game.ready` by `route` is the share of direct play, and `game.failed` by `route` compares how often
  each breaks.

## Nearby

These say where a guest gets stuck on the way to a seat. Each has `elapsed_ms`, at most an hour.

- `nearby.pair`: one side of a two-way scan ended, so a scan that works sends one from each `role`.
  `purpose` is `join` or `return`. `scanned` means that this side read the other's whole code, and
  `connected` that the table took the connection. Closing the scanner is `cancelled`.
- `nearby.seat`: a guest's wait for their seat ended, `seated`, `failed` or `left`. `purpose` is `join`
  for a new seat, `return` for a saved one on a fresh page, and `reconnect` after this page lost its
  connection, with the lost route as `previous`. `in_game` tells a running game from a lobby. A reload
  during the wait is a `left`, then a `return`, or a `join` again if the guest never had the seat.
  Only `failed` can carry a `reason`: a [table close reason](../server/contract/table-wire.ts)
  other than `left`, `lost` (the link failed without a specific reply, or the guest could not open
  it), or `hostUnavailable` (no host registered when retries ran out, including an old invite).
- `nearby.upgrade`: a guest's try to go from forwarded to direct ended. `fallback` keeps the forwarded
  route, `interrupted` means that the try ended first: the route was lost, the guest left or closed
  the page, or the table ended. No message says that a guest never tried.

From a seat to the first move, read the [guest's game](analytics.md#games-at-a-table) in Umami:
`game-start` is the first board and `game-first-action` the first move.

A message sent without internet is lost, like every other. Pairing and play in a room with no
internet are therefore not counted. The messages have no key that joins two of them.

## Table tracing

[ADR 026](adr/026-table-tracing.md) explains the per-game join. `table.trace` records one
page's view of a playable board, including solo matches and puzzles. Group by `game_ref`
and player slot (`seat`; solo or host is 1), then by `page_ref` and `seq`. The player slot
is the engine seat, which can differ from a lobby chair. Compare distinct reporting seats
with `people` where available. `seats` includes the AI, but a puzzle does not guess a
total. Never count these lines as game starts or use a reference as a metric label. Each
page's elapsed time starts locally. Server receipt times only approximate the order across
devices.

- `game_type`, `play` and `role` are separate. A host who deals only to AI is still
  a Friends host. A guest initially seated through a Nearby scan reports Nearby even when
  forwarded; a link guest stays Friends after a direct upgrade. A returning page without
  original entry evidence says `unknown`. At a game with guests, their known entry paths
  distinguish Nearby, Friends and mixed joins; the host's role does not imply what the
  guests did.
- Friends' tables are always traced. `game_observations` limits only solo matches
  and puzzles, by browser, and defaults to off.
  `sample_share` is the configured percentage the reporting page qualified under, frozen
  when it attaches; it is not a receipt rate. A retry is a new
  attempt, as is an embed or shared position that deals a fresh board on reload.

- `board` means a playable projection was shown on this page. A guest reconnecting or a
  solo match recovering on the same page can report `interrupted` then `returned` with time
  to the restored board.
  A fresh page starts its own sequence. Missing reports cannot establish abandonment.
- A guest trace can carry its last `answer_issue`: `refused` means the local link did not
  take an answer; `unconfirmed` means the answer was still waiting on a receipt when its
  deadline, connection or game ended. `answer_wait_ms` is the elapsed wait for that receipt,
  not engine processing time. `returned` marks the board coming back, not whether the host
  applied the answer. Direct Nearby connections keep their normal recovery window before rejoin.
- `was_hidden` remembers backgrounding on subsequent observations without a separate
  receipt. Older pages can send a `hidden` stage. `stall` records the first sampled foreground
  delay of at least 500 ms. After a decision change one animation callback measures the
  wait for a frame opportunity. Pending changes share a sample. Hiding cancels it.
  `frame_delay_ms` is the largest completed sample. It is absent before any samples.
- `ended` means game over or this guest is out. `left` and `pagehide` report
  exits. `stopped` is other teardown and does not say the game crashed. The counts for
  permanents, tokens and waits are peaks from the local board when available.
- `relay-handover` means this page's forwarding socket received close code 1012. It does
  not say a direct guest or the host engine stopped. On host `pagehide`, `working_on`
  identifies the known executing worker command, if any; `waiting_on` describes the local
  board's last wait. `working_on=send` means a game message, not necessarily a decision.

### How a host returned

One `restore-started` and one `restore-resumed`, `restore-failed` or `restore-unfinished`
describe a saved friends game reopening. The start has only `page_ref`. `restore-identified`
and subsequent observations on that page carry `game_ref` once the saved header names it.
`via=reload` or `return` describes how
the attempt began, not why the preceding page went away. `restore-unfinished` means an
observed exit or stop during the attempt. A start without an outcome is unknown: a receipt
can be lost or the page can die. If storage never told the page which game it was, the
attempt has no `game_ref`; it cannot be joined to a game. Older pages did not report these
stages. Solo [game-resume](analytics.md#browser-local-lifecycle) is unchanged.

- `restore_step` is `save` (opening the journal), `start` (loading a worker), or `replay`
  (reconstructing the game). `restore_path` is `copy` or `replay` once selected.
  `engine_copy=used` means the copy and its remaining inputs made it through the checks.
  Other values give the reason for full replay: `absent`, `disabled`, `after-failure`,
  `damaged`, `other-engine`, `inputs-differ`, `load-failed` or `replay-failed`. On
  `replay-failed`, `copy_reason` names the bounded check or failure class. The final
  attempt has its own `reason` if it fails or stops.
- `duration_ms` measures the whole attempt; `load_ms` measures worker readiness, including
  a fresh worker after a failed copy; `replay_ms` is rebuild work after the initial load,
  excluding another worker load. Both attempted rebuilds count when a copy fails. Missing
  stages weren't measured. `was_hidden` includes hiding during the attempt; time spent
  hidden or while the device sleeps can affect elapsed times. `saved_decision_reached=true` means a durable decision frame
  after the last replayed input matched. A save ending in an input, or a copy with no such
  durable tail to compare, can restore successfully and leave this field unknown.
- `expected_guests` is a mask of held human guest engine seats at restore start, with
  seat 1 at bit 0. It excludes seats given up, not eliminated players who still hold a seat.
  The host's successful rebuild does not establish whether any of those seats returned or played.
- `guest_join=true` means the host ties guests' observations to this restore. Each guest page's
  first playable `board` or `returned` for the attempt carries `host_restore_ref`, the
  host's `page_ref`. To count seats rather than page returns, take the first receipt per
  host restore and seat. `guest_return` distinguishes `fresh-page` from `same-page`:
  `guest_board_ms` measures from table entry on a page that opened an already running game,
  and `recovery_ms` measures from an observed same-page interruption. Time in the lobby
  is not a return. These are that guest's own elapsed times.
  The guest must still be connected and have an actionable decision or a visible wait
  for another seat. Another drop before the board is usable waits for the next deal,
  without ending the current interruption.
- The host sends at most one `answer-processed` per expected `answer_seat` per restore.
  `duration_ms` runs from the host's restore start through the worker processing the
  first answer marked by the guest. A transport receipt is earlier, and a processed
  answer can be rejected by the rules. A seat may have no decision to answer. Missing
  observations do not say that a guest never returned or never played.

A trace is best effort and production only. Its endpoint has separate hourly limits
per address and globally, so interruptions cannot crowd out game failures. A table with
no internet can play without sending anything. Keep the original game and page loss
counters for rates, including solo games.
