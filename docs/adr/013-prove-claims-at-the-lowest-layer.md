# 013. Prove each claim at the lowest layer that can show the fault

Status: accepted

## Context

A test exists to stop a fault from reaching players, or to let us change code
without fear. A slow browser test that fails for other reasons does neither.

By December 2026 most bug fixes added a browser test. The suite grew from 53
browser spec files to 72 in three weeks, despite two prunings. In the 99
browser-test failures between 7 and 22 December, about half were tests that no
longer matched an intended change. A quarter were real faults, from five causes,
and a fifth were flakes. Of 76 public player-visible bugs, about 50 needed only
a component or state test fed the engine's message, about 20 needed a browser
without an engine, and five needed the compiled engine.

More browser steps did not mean more safety. Both recovery tests passed while no
recovery on the live site succeeded (#295): every run played the same two seeded
games and failed them at the same point.

## Decision

First name the failure a player would notice. If another check already catches
it, remove the duplicate. One check can cover several acceptance criteria.
Otherwise start at the top of this table and stop at the first layer that can
show the fault.

| The claim is about                                            | Prove it with                           |
| ------------------------------------------------------------- | --------------------------------------- |
| A rule every file must follow                                 | Lint, types or an architecture check    |
| What the page does with an engine message, a failure or a tap | Unit or component test fed that message |
| How a component looks and responds in each state              | Storybook story                         |
| Accounts, decks, replays, HTTP                                | Server test                             |
| What the engine offers or how a card resolves                 | Leyline or Forge test                   |
| The compiled engine playing as the JVM does                   | Wasm parity games                       |
| Layout, focus, touch, graphics, navigation, the built page    | Browser test without an engine          |
| The page, worker, engine and storage working together         | Browser test on the real engine         |

### Make screens independently usable

Give each substantial screen a way to open directly in the state under review.
Use the production component and supply inputs at the boundary that normally
loads them. A story can hold a validation reply while the real editor saves a
deck. Keep those choices independent: supplying validation must not silently
disable the storage path under test. Keep example data out of player storage.

Use a story's `play` function for interaction within the screen. When the
failure spans a reload or a browser resize, drive the story with a
[focused browser check](../storybook.md#run-a-focused-check-against-a-running-preview).
For example, the guest deck check renames a short deck before reloading:
restoring the initial fixture would give the right card count but lose the name.
It then checks that Play waits for a fresh answer after an edit. A separate
product journey proves that a pasted deck can start a real game.

### Browser checks

1. **A real-engine browser test is the last resort.** It earns its cost when a
   real start, a real game or a real recovery is the claim. Seeing real cards on
   the board is not a reason.
2. **Vary the games, not the clicks.** When a fault depends on the deck, card or
   turn, add a parity game. Another scripted journey repeats the same path.
3. **A test fails only for its own claim.** Shared helpers find controls by
   role and purpose. One test owns the wording of a control. Analytics, replay
   uploads and screenshots stay out of tests about something else.
4. **Every browser test names its fault.** Say what would break for a player and
   why no lower layer sees it. If you cannot, move the test down.
5. **A flaky test leaves the pull request gate.** Fix it, move it down or delete
   it. A retry or a longer timeout is not a fix.

### Six real-browser games in Web CI

| Suite | Scenario | Fault only it shows |
| --- | --- | --- |
| `product` | Guest starts with a starter deck, makes a move, finishes and returns to Play | The signed-out path cannot complete a game and return to setup |
| `product` | Account imports and saves a deck, signs in from a fresh context, reopens the deck and plays | The saved deck does not survive a new login as a playable deck |
| `product` | Draft auto-picks, auto-builds, plays one game and saves its result | The drafted pool cannot reach a real game with a saved result |
| `engine` | Reload a running match and continue | The save and the rebuilt engine disagree |
| `engine` | Recover a match after its worker crashes | A replacement worker cannot restore play |
| `engine` | Two people exchange moves over a planned server restart while the guest cannot see the host's hand | The browser table cannot exchange moves, exposes the host's hand or loses the game and an open decision in a restart |

No other Web CI test starts a real browser game. `product` also runs four
no-game bootstrap checks. [The manifest](../../e2e/suites.json) defines suite
membership and `tools/ci/ci-browser-selection.test.mjs` checks the boundary.
Replace a scenario only by updating this decision. For other claims, use a
lower layer or a focused manual check.

### Not tested

- Card rules in a browser. Forge and Leyline own them.
- Every mix of format, turn, browser and viewport for one path.
- Incidental wording, exact analytics sequences and pixel positions.
- A failure mode the wrapper or lint rule already excludes everywhere.

### Removing a test

Never failing is not a reason to delete a test. Name the check that still fails
for the fault, add one at a lower layer or explicitly accept the coverage loss.

## Alternatives and consequences

- **Pruning by hand** was tried twice and the suite grew back, because nothing
  stopped the next test.
- **A time limit without a list** lets many narrow tests crowd out the journeys
  that matter.
- **Keeping every test and buying more runners** shortens the wait but keeps the
  flakes and the tests that break on intended changes.
- **Representative PR runs with wider main runs or nightly browser games**
  keep two scopes to plan and debug, and find omitted faults later. Run the
  same six scenarios on every full run instead.

We lose automatic real-browser coverage of Safari/iPhone resume, later turns and
formats of resume and recovery, four-person tables, release mismatch and
failed-download retries through a successful game, and bug-report replay opening.
The GRE, catalog and Browser Local sweeps no longer play through card decisions
or bundled puzzle solutions and wrong lines in Web CI. Curated replays no longer
have a dedicated browser gate. The six paths do not substitute for those checks.

Use Forge or Leyline tests and [Wasm parity](../../browser-engine/parity.md) for
mechanics and compiled-engine behavior; use server tests, transport checks and
stories for their own contracts. [Play challenges locally](../challenges.md),
try a targeted game on [another browser or device](../local-iteration.md#browser-checks),
or open a replay by hand when the change needs that proof. Production smoke
still checks that the live release can start and play a game.

A page test is only as good as the message it is fed. Take the message from the
engine rather than writing it from memory, and refresh it when the engine's
output changes ([Saved engine messages](../saved-engine-messages.md)).
