# Feature gates

A gate gives a new feature to a share of browsers first, and takes it back without a release. Why it works
this way: [ADR 025](adr/025-release-features-to-a-share-of-browsers.md).

Three things decide, and a gate is on only if all of them agree:

1. **The code** has the gate, and its `allowed` says yes to this browser.
2. **The file** `/switches.json` has a number for it, not `"off"`.
3. **The pick:** the browser's own number for this gate, 0 to 99, is below the share. A person's own setting
   in this browser replaces the pick, and only the pick.

```json
{ "match_copies": 10, "new_landing": "off" }
```

| In the file | Meaning |
| --- | --- |
| `10` | On for 10 of 100 browsers. Whole numbers from 0 to 100. |
| `0` | Nobody is picked. A person's own setting still works. |
| `"off"` | A stop: off for everyone, own settings included, and open pages hear it. |
| No entry, or anything else | Off on pages loaded from now on. An open page keeps its answer. |

## When a page asks

| Moment | What happens |
| --- | --- |
| Page load | The page asks for the file while the rest of the app loads. It settles every gate at the first draw and never waits. |
| Move to another page of the site | Nothing turns on. A stop the page has heard of takes effect. |
| Page left open | It asks together with the check for a new release: on a move, on coming back to the tab, and every five minutes while visible. A stop waits for the next move or game; what is on screen stays. |
| Game start, resume, a table's next game | It asks once more, at the same time as the release check and with the same limit of three seconds. A stop takes effect before the game starts. |
| During a game | Nothing. The game keeps the answer it started with. |
| Resume after a reload | A new page, so a new answer. The saved game does not hold one. |

After the page load, a page asks only while one of its gates is on, and a game start waits only while a gate
of `kind: 'game'` is on. All other browsers never wait and send no further request. With no gate in the code
nothing is asked at all.

## Fallbacks

| Situation | Answer |
| --- | --- |
| First visit, the file is late | Off for this page. The answer is kept for the next one. |
| Later visit, the file is late, or the site does not answer | The last answer this browser got |
| No file (404), or not a JSON object | Everything off, and the last answer is forgotten |
| Storage blocked or full | Off if the browser cannot keep its random id. If only the file's answer cannot be kept, each visit is like a first one. |
| Private window | A new browser until the window closes |
| Open tab of an older release | It knows only its own gates and ignores the rest of the file |
| A gate in the file that the code does not have | Ignored |
| Our release check (`?traffic=smoke`) | Everything off, or a feature for 10% would fail releases at random |

## Using a gate

Read the answer where the feature begins, not where the module loads:

- **In a component:** `useGate('new_landing')`.
- **Elsewhere on the page:** `featureGates.isOn('match_copies')`. A game reads it once, after the release check,
  and passes it on. The engine's worker never asks by itself.

At a friends' table only the host's page runs the game, so its answer counts for the game. Each person's own
answer counts for their screen. A feature that both sides of the table must agree on has to travel in the
table's messages.

## What we record

| Question | Where | Field |
| --- | --- | --- |
| Who met it, or would have? | Umami, the event that already marks that moment | `gate_<name>`: `on`, `off` or `late` |
| Do games break more often with it? | Better Stack, `game.ready`, `game.failed`, `game.slow` and `game.ended` | `gate_<name>`: `on`, `off` or `late` |
| Was it on in this crash? | Better Stack, browser errors | Tag `gate_<name>`: also `stopped` |

`late` means that the page had to draw before it knew. Compare `on` with `off` and leave `late` out. This is a
check that nothing broke, not a fair test of two versions.

The fields are sent only while a gate is being rolled out, which is a share from 1 to 99, and only for browsers
that `allowed` accepts and that were picked by their number. A person's own setting, a stop, 0, 100 and a browser
without storage send no field. `late` is sent whenever the file was not there, since the share is unknown then.
The error tag is different: it says what this page really does, so a gate that is on always has it.

- `visit-start` never carries a gate. It is sent before a page has its answers, and it counts returning players, so
  gates leave its timing and number alone. To see who came back, join it by `device_id` with the event above.
- A game's messages all carry the answer from the first of them, so its start and its ending count on the
  same side.
- For a gate of `kind: 'game'` a table's guest sends no field, because the host's page runs the game and tells
  how it went.
- Friends' tables send no Umami events and no browser errors. Their health messages carry the field.
- Nothing new about a person is recorded: a gate's name and one word.

Add the field to an event only where the feature is met: `...featureGates.field('match_copies')`. Never add it to
every event. A page without an event for that moment uses the first one it already sends later.

## Add a gate

1. Add it to `GATES` in [feature-gates.ts](../server/contract/feature-gates.ts): a name in small letters and
   underscores, `kind` (`page`, or `game` if it changes how a game runs) and `removeBy`, at most 90 days ahead.
   If only some browsers may have it, add its rule to `ALLOWED` in the client's
   [feature-gates.ts](../client/src/shared/release/feature-gates.ts).
2. Read it where the feature begins. The code without the feature must stay complete.
3. Add the field to the event where people meet the feature, and to [Analytics](analytics.md).
4. Test both sides. A browser test answers `/switches.json` itself; the development server lists every gate
   with a share of 0.
5. Release it. It stays off, because the live file does not have it yet.

## Try it, grow it, stop it

- **Try it in one browser:** give the gate a share of 0. Then run this in the browser's console and reload the
  page. `'off'` keeps it off, and `localStorage.removeItem` goes back to the pick.

  ```js
  localStorage.setItem('forge.gate.match_copies', 'on')
  ```

- **Grow it:** raise the number. Browsers that have it keep it. It reaches a page when it is next loaded.
- **Stop it:** write `"off"`. An open page hears of it within five minutes while it is visible, or as it starts a
  game, and drops the feature then or at its next move. A running game finishes as it is. Lowering the number
  is no stop: open pages keep the feature.
- **Bring a fixed version back:** give the gate a new name, such as `match_copies_2`. Old tabs still hold the
  fault and do not know the new name, so they stay off. The new name also picks other browsers.

The file lives beside the release, not in it: [how a host serves it](deployment.md#putting-a-new-build-live).

## Remove a gate

By its `removeBy` date, whether the feature stays or goes:

1. If it stays, set the share to 100 first and leave it there until you are sure.
2. In one change delete the gate, its `ALLOWED` rule, the losing side of the code and the event field, with its
   line in Analytics.
3. Leave its line in the file for four days after that release, as open tabs may still use it, then delete it.
   A stopped gate keeps its `"off"` for as long.

Players notice nothing on the date: a feature must not change because a day has passed. From the next day the unit
tests of every pull request fail until the gate goes or its date moves. An urgent fix moves the date, one line in the
same pull request. Runs on `main` skip the check, so a release is never held up.
