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

Start at the top of this table and stop at the first layer that can show the fault.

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

### The engine list

The tests that start, break, reload or recover the engine (the `engine` suite)
become a fixed list of about ten, under five minutes of test time in total. A new one
replaces one on the list or moves down a layer. Wider recovery and resume cases
run nightly and when the engine changes.

| Test on the list                                           | Fault only it shows                                      |
| ---------------------------------------------------------- | -------------------------------------------------------- |
| Commander, then Constructed, start and play from the lobby | A default game does not start, or a second game breaks   |
| Two friends play, and the guest reloads                    | Crossed hands, or a table that cannot continue           |
| A reloaded match resumes and plays on, in Chromium         | The saved match and the engine's replay disagree         |
| The same in WebKit at iPhone size                          | Safari's engine or storage fails where Chromium's works  |
| A match recovers after its worker dies, and plays on       | A new worker cannot rebuild the game                     |
| A corrupt engine download offers a retry that plays        | A failed start leaves the page unable to start again     |
| A closed match is offered on the next visit and resumes    | The save does not survive its page                       |
| A page from an older release reloads once and starts       | The live worker's refusal and the page's reload disagree |
| A bug report carries a replay that opens                   | Player reports arrive without a game we can read         |

### Not tested

- Card rules in a browser. Forge and Leyline own them.
- Every mix of format, turn, browser and viewport for one path.
- Incidental wording, exact analytics sequences and pixel positions.
- A failure mode the wrapper or lint rule already excludes everywhere.

### Removing a test

Never failing is not a reason to delete a test. Break the code the way the test
guards against, and name the other test that fails. If none does, write the
lower-layer test first.

## Alternatives and consequences

- **Pruning by hand** was tried twice and the suite grew back, because nothing
  stopped the next test.
- **A time limit without a list** lets many narrow tests crowd out the journeys
  that matter.
- **Keeping every test and buying more runners** shortens the wait but keeps the
  flakes and the tests that break on intended changes.

Some rare recovery and resume faults will show up in the nightly run instead of
on the pull request. We accept a day's delay for them.

A page test is only as good as the message it is fed. Take the message from the
engine rather than writing it from memory, and refresh it when the engine's
output changes.

The engine suite is larger than this list today. It moves to the list in small
pull requests, and Web CI then enforces the list and its time limit. Until then,
rules 1 to 5 apply to every new test, and a new engine test replaces one that is
not on the list. The shared-engine `gre` and `catalog`
suites follow the same rules and are reviewed after the engine suite.
