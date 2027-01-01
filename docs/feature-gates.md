# Feature gates

A gate gives a new feature to a share of browsers first, and takes it back without a release. Why it works
this way: [ADR 025](adr/025-release-features-to-a-share-of-browsers.md).

The code says which gates exist and which browsers may have one. Our server holds each gate's share. The page asks
for the shares and picks by itself:

| For this gate the server has | This browser's own setting | The feature is                                                        |
| ---------------------------- | -------------------------- | --------------------------------------------------------------------- |
| `0`, a stop                  | any                        | Off, on open pages too                                                |
| Nothing                      | none or `off`              | Off                                                                   |
| Nothing                      | `on`                       | On                                                                    |
| `1` to `100`                 | none                       | On if the browser's number for this gate, 0 to 99, is below the share |
| `1` to `100`                 | `on` or `off`              | As set                                                                |

A browser that the code's `allowed` rule leaves out never has the feature, whatever the table says. Only the stop reaches an
open page: a gate that is taken out, or a lower share, counts from the next page load.

## When a page asks

| Moment                           | What happens                                                                                                                                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page load                        | The page asks before the rest of the app loads. It settles every gate at the first draw and never waits.                                                                                                             |
| Move to another page of the site | Nothing turns on. A stop the page has heard of takes effect.                                                                                                                                                         |
| Page left open                   | It asks together with the check for a new release: on a move, on coming back to the tab, and every five minutes while visible. A stop waits for the next move or game; what is on screen stays.                      |
| Game start or resume             | It asks once more, at the same time as the release check and with the same limit of three seconds. A stop takes effect before the game starts.                                                                       |
| Friends' table                   | Each page asks while the table is in its lobby, before the first game and between games, and drops a stopped feature as the next game begins. The deal never waits for the answer, so a stop may take one game more. |
| During a game                    | The game keeps the answer it started with, whatever its page hears.                                                                                                                                                  |
| Reload                           | A new page, so a new answer. A saved game does not hold one.                                                                                                                                                         |

After the page load a page asks only while one of its gates is on, or while a share is still unknown to a browser that may have the
gate. All other browsers never wait and send no further request. With no gate in the code nothing is asked at all.

A page often draws before its answer is in, above all at the first visit. The page then stays as it drew, but a game needs no first
draw: a gate that was not on goes by the first answer that came since for the games on that page, with their own field. One that was on
stays on until a stop. Read the gate of a game from the game.

A stop holds until the page closes, whatever the server says later.

## Fallbacks

| Situation                                                     | Answer                                                                                                           |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| First visit, the answer is late                               | Off for this page, unless the browser's own setting is `on`. Its games and the next visit have the answer.       |
| Later visit, the answer is late, or the server is down        | The last answer this browser got. Open pages keep theirs.                                                        |
| The server does not know gates (404), or sends something else | As if it had no gate                                                                                             |
| Storage blocked or full                                       | Off if the browser cannot keep its random id. If only the answer cannot be kept, each visit is like a first one. |
| Private window                                                | A new browser until the window closes                                                                            |
| Open tab of an older release                                  | It knows only its own gates and ignores the rest                                                                 |
| Our release check (`?traffic=smoke`)                          | Everything off, or a feature for 10% would fail releases at random                                               |

**What a stop cannot reach.** While our server is down nobody can change a gate, and pages go on with the last answer.
A browser that returns may start with its last answer and run a broken feature once more, until it hears of the stop. A feature
that hangs or kills the page before the answer is in stays broken for that browser until a new release. So a feature that runs
while the page loads needs more care than a gate.

## Using a gate

Read the answer where the feature begins, not where the module loads:

- **In a component:** `useGate('new_landing')`.
- **Elsewhere on the page:** `featureGates.isOn('match_copies_3')`.
- **In a game:** `featureGates.forGame(statsId).isOn('match_copies_3')`, once the start has passed the release check, and hand it
  to the engine with the start. It stays the same for the whole game. The engine's worker never asks by itself, and a deck check
  may have created the engine before the page heard of a stop: do not decide when the engine is created.

At a friends' table only the host's page runs the game, so its answer counts for the game. Each person's own
answer counts for their screen. A feature that both sides of the table must agree on has to travel in the
table's messages.

## What we record

| Question                           | Where                                                                                    | Field                                                              |
| ---------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Who met it, or would have?         | Umami, the event that already marks that moment                                          | `gate_<name>`: `on`, `off` or `late`                               |
| Do games break more often with it? | Better Stack, `game.ready`, `game.failed`, `game.slow`, `game.ended` and `game.vanished` | The same                                                           |
| Was it on in this crash?           | Better Stack, browser errors                                                             | Tag `gate_<name>`: also `on` for an own setting and a share of 100 |
| When did the share move?           | Better Stack, `Feature gate changed`                                                     | `gate`, `old` and `new`                                            |

`late` means that the page had to draw, or the game to start, before the share was known. The fields are sent only for a share
from 1 to 99, and only for browsers that `allowed` accepts and that were picked by their number. A person's own setting, a stop, 0, 100 and a browser without
storage send no field. `late` is sent whenever the browser never had an answer, since the share is unknown then.

- `visit-start` never carries a gate. It is sent before a page has its answers, and it counts returning players, so
  gates leave its timing and number alone. Join it by `device_id` with the event where people meet the feature.
- A game's messages carry the answer it started with. The automatic retry of a failed start is a new start, and may go on without a
  feature that was stopped; the first failure still names it. `game.vanished` is sent by the next page, and brings the answer of the game
  that vanished, not its own.
- Only the page that runs a game sends the field with its health messages. A table's guest sends none.
- Friends' tables send no browser errors. Their health messages carry the field, and so does the host's `game-first-action` for engine
  copies. A host who resumes a table sends
  the field only if that fails (`game.failed`). A table that keeps no game here, such as a draft duel, never carries it.
- Nothing new about a person is recorded: a gate's name and one word.

Add the field to an event only where the feature is met: `...featureGates.field('new_landing')`, or
`...featureGates.forGame(statsId).field('match_copies_3')` for a game. Engine copies use `game-first-action` and `game-resume`. Never
add it to every event. A page without an event for that moment uses the first one it already sends later.

**Reading it.** This is a check that nothing broke, not a fair test of two versions.

- Compare `on` with `off` and leave `late` out. In the first days most pages are `late`, since a
  browser needs one visit to learn the share. Few games are.
- First check the sizes: at a share of 10 there is about one `on` for nine `off`. Another ratio means that something loses one side,
  and no other number can be trusted.
- To see who came back, start each browser's clock at its first `on` or `off`, and drop browsers that only ever sent `late`.
- After the share grows, some browsers have moved from `off` to `on`. Read the days since the last change, which the log line gives.

### Engine copies: what decides the share

`match_copies_3` keeps [a copy of the engine](adr/024-copy-the-engine-beside-a-save.md) beside a saved game, in every format and for the
host of a friends' table. Only computers get copies, and not in Firefox: `on` and `off` are both counted among those browsers alone.
It starts at 50, which gives the fastest fair comparison, and goes to 100 after at least 300 games and 50 returns with it, and two days.

**Back to 0 at once** for either of these:

| Question                             | Where                                                                                                                                                                                                                | Back to 0 when                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Did a game go on from a wrong board? | A player's report that we confirm. In Umami, a `match_id` whose `game-resume` was `resumed` with `engine_copy=used`, and later `failed` with a board or a decision that differs (`reason`) when replayed from inputs | One game                                                                                                                 |
| Do copied games get lost more often? | Better Stack: `game.failed` with `phase=play`, and `game.vanished`, per `game.ready`, with `gate_match_copies_3`. Umami `game-resume`: `failed` against `resumed`, and `page_died` more than once on one device      | `on` loses half as many again as `off`, with 10 lost games or more, and chance is a poor explanation (3 standard errors) |

**Tables with friends are not in the lost-game rate.** A host's page that dies sends no `game.vanished`, and a table that comes back sends no
`game-resume`, so its loss shows nowhere. Count solo games alone: leave out messages with `people` of 2 or more. A table of one person and computers
sends `people: 1` too, so it stays in the rate and its lost pages are not seen. A table counts for the
first question through a player's report only, and its copies show in `game-complete`.

These say how well copies work, and never stop them by themselves:

| Question                                  | Where                                                                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How fast do players come back, from what? | `game-resume`: `duration_ms`, `engine_copy` (`used`: from the copy)                                                                                                             |
| How often was a copy turned down?         | `engine_copy` in `game-resume`: `load-failed`, `replay-failed` (why: `copy_reason`) or `timeout`. The player got the right board from the inputs. Read each one: 2 of 29 before |
| Do copies kill the page or the engine?    | `copy_cut_short` in `game-resume`; `copies_ended` `page-died` or `engine-stopped` in `game-complete`. Look closer from 5 games and 1 in 100                                     |
| Are copies refused, or do they end early? | `game-complete`: `copies_refused` with `copy_refusal`, `copies_ended`                                                                                                           |
| How long does the engine stand still?     | `game-complete`: `copy_longest_ms`, and `copy_ms` over `copies` and `copies_refused` for the mean                                                                               |

`game-complete` misses the games nobody finished, and of a game that was reloaded it knows only the last page.

**The earlier names stay at 0 for good.** Open tabs still know them and hold their faults, and a share would reach those tabs only.
`match_copies` stopped on 31 December 2026 over the pause in Firefox. `match_copies_2` stopped on 1 January 2027, when copied games lost
their page more often: [what was found](adr/024-copy-the-engine-beside-a-save.md#tried-with-players).

### Board observations

Friends' tables are always traced. The `game_observations` share only limits
[board diagnostics](signals.md#table-tracing) for solo games and puzzles.
Missing or 0 means off. The page uses a share it already has and never delays a
start or resume to fetch one. Selected pages can learn a lower share or stop in
the background; it applies to the next attached board, not the current trace.
Raising the share reaches new pages as they load. Unlike gameplay gates it
does not accept a browser override and has no field on product or outcome events.

## Add a gate

1. Add it to `GATES` in [feature-gates.ts](../server/contract/feature-gates.ts): a name in small letters and
   underscores, up to 40, its `owner`, who decides the share and takes it out, and `removeBy`, at most 90 days ahead. If only some browsers may have it, add its rule to `ALLOWED` in the
   client's [feature-gates.ts](../client/src/shared/release/feature-gates.ts).
2. Read it where the feature begins. The code without the feature must stay complete.
3. Add the field to the event where people meet the feature, and to [Analytics](analytics.md).
4. Test both sides. Run the browser tests that cover the feature once with it forced on: set `forge.gate.<name>` to `on` in an
   init script. [feature-gates.spec.ts](../e2e/match/feature-gates.spec.ts) shows how to answer `/api/gates` in a test.
5. Release it. It stays off, because the server has no share for it yet.

## Try it, grow it, stop it

**Try it in one browser** before anybody else has it. Run this in the browser's console and reload the page. `'off'` keeps it off, and
`localStorage.removeItem` goes back to the pick.

```js
localStorage.setItem('forge.gate.match_copies_3', 'on')
```

**Change the share** with the operator token (`LEYLINE_WEB_REPLAY_OPERATOR_TOKEN`). The first command keeps it out of the shell's history. Each
call answers with every share now in force.

```bash
read -rs TOKEN
gate() { curl -sS --fail-with-body -K <(printf 'header = "Authorization: Bearer %s"' "$TOKEN") "https://<site>/api/operator/gates$1" "${@:2}"; }

gate ''                                                                             # list them
gate /match_copies_3 -X PUT -H 'Content-Type: application/json' -d '{"share":10}'     # 10 of 100 browsers
gate /match_copies_3 -X PUT -H 'Content-Type: application/json' -d '{"share":0}'      # stop
gate /match_copies_3 -X DELETE                                                        # take it out
curl -sS "https://<site>/api/gates"                                                 # what pages get
```

- **Grow it:** raise the number. Browsers that have it keep it. It reaches a page when it is next loaded.
- **Stop it:** set 0. An open page hears of it within five minutes while it is visible, or as it starts a game, and drops the feature
  then or at its next move. A running game finishes as it is. Taking the gate out or lowering the number is no stop.
- **Check the name in the answer.** The server takes any well-formed name, also one that its own code does not know: a gate must stop
  for pages that are older or newer than the server. So a mistyped stop succeeds, and shows as a second gate.
- **Bring a fixed version back:** give the gate a new name, such as `match_copies_3`. Old tabs still hold the
  fault and do not know the new name, so they stay off. The new name also picks other browsers.

A release, a restart and going back to an older release keep the shares. If the file `feature-gates.json` is damaged, a running server
keeps its shares and writes the file again at the next change. One that started with it has none and answers a change with 500 until the
file is repaired or removed. The server that takes gates must be live before or
together with the first page that has one: an older server answers 404, and refuses a game's health message that carries a gate.
Routes and answers: [HTTP contract](http-contract.md#feature-gates).

## Remove a gate

By its `removeBy` date, whether the feature stays or goes:

1. If it stays, set the share to 100 first and leave it there until you are sure.
2. In one change delete the gate, its `ALLOWED` rule, the losing side of the code and the event field, with its
   line in Analytics.
3. Leave its share on the server for four days after that release, as open tabs may still use it, then take it out.
   A stopped gate keeps its 0 for as long.

Players notice nothing on the date: a feature must not change because a day has passed. From the next day the unit
tests of every pull request fail until the gate goes or its date moves. An urgent fix moves the date, one line in the
same pull request. Runs on `main` skip the check, so a release is never held up.
