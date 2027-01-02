# 024 - Keep a copy of the engine beside a saved match

Status: accepted, off by default

## Decision

Once a turn, while the player thinks, copy the whole running engine and store
the copy beside the saved match. A resume loads it into a new worker of the
same engine and replays only the inputs sent since.

The inputs stay the save, and come first: a copy that takes the room or the
time a move needs is dropped. Any doubt about a copy leads to the full replay,
in an engine the copy never touched.

## Why

A saved match is its starting setup and every input since. A reload, a killed
tab or an engine crash replays all of them, so coming back takes longer the
longer the match is: about 10 seconds for a duel of 20 inputs on a Mac mini,
45 to 55 seconds late in a Commander game. From a copy it is 3 to 5 seconds in both.

## What a copy is

The game thread waits inside Forge for the player's answer, often in the
middle of a spell. TeaVM keeps a waiting thread as ordinary Java objects. So a
copy of every object is a copy of the match at that decision, call stack included.

| A copy holds                                                        | It leaves out                                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Every static, and every Java object that changed since the start    | Objects that are the same in every fresh engine: nearly all are the card catalog |
| Waiting threads, their call stacks and locks                        | The module's code and constants                                                  |
| Identity hash codes and the random stream, so map order is the same | JavaScript objects: the worker sets its callbacks again                          |
| Timers, with the time each has left                                 | The page: board, log and messages                                                |
| The engine's own clock, which goes on from the copy                 | Wall-clock time, which stays real                                                |

Beside it lies the _tape_: every message between page and engine until the
copy. The page rebuilds its own half from it, and it shows which inputs the
copy has already taken.

## Parts

| Part                                                                                                                                                       | Owns                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [HeapImageGenerator](../../browser-engine/src/wasmShim/java/forge/web/wasm/shim/HeapImageGenerator.java), at build time                                    | How each class and static is saved and filled                            |
| [HeapImage](../../browser-engine/src/wasmShim/java/forge/web/wasm/shim/HeapImage.java), in the module                                                      | The walk over the objects, the format, and the check of the fresh engine |
| [heap-image.ts](../../client/src/engine/worker/wasm-worker/heap-image.ts), in the worker                                                                   | Timers, weak references, clocks and function numbers                     |
| [browser-engine.ts](../../client/src/engine/worker/browser-engine.ts) and [engine-tape.ts](../../client/src/engine/worker/engine-tape.ts), in the page     | Asking for a copy, loading one, the tape, the engine's id                |
| [match-copies.ts](../../client/src/engine/runtime/match-copies.ts) and [saved-match.ts](../../client/src/engine/runtime/saved-match.ts)                    | Who gets copies, when one is taken, packing, checking and storing        |
| [gre-session.ts](../../client/src/engine/runtime/gre-session.ts) and [browser-match-recovery.ts](../../client/src/engine/worker/browser-match-recovery.ts) | Choosing copy or full replay, and comparing the result with the save     |
| Forge and Leyline                                                                                                                                          | One call, which goes on with the recorded cuts of the AI's thinking time |

Forge has no save format for a running match and needs none here. A new field
in Forge or Leyline is covered without a change.
[The engine reference](../../browser-engine/runtime.md#copying-the-engine) has the generator, the format and what to check at a TeaVM upgrade.

## Life of a copy

```mermaid
sequenceDiagram
  participant P as Page
  participant W as Worker
  participant S as Browser storage
  Note over P,W: A decision, and 300 ms without a message
  P->>W: save-image
  W-->>P: image, or a reason why not
  P->>P: add the tape, compress
  P->>S: replace the match's last copy
  P->>W: the player's next answers
  P->>S: each answer, as always
  Note over P,W: The page or the engine dies
  P->>S: read the save and its copy
  P->>P: same engine, undamaged, inputs match?
  P->>W: start the same engine, load-image
  P->>W: the inputs sent since
  P->>P: same request, board and random position?
  Note over P,W: The player goes on. Any no: a new engine and the full replay
```

A successful solo resume gives the save a new writer. Normally the next
decision can make a fresh copy. If the game stopped capturing because one was
slow, a verified image moves with the save and can be used again. If it does
not fit, the save is committed without it. A table host keeps its existing
journal and image. Solo and table saves track stopped and interrupted copies
separately.

## When every input replays instead

- **There is no copy**, or it cannot be read from storage.
- **It is of another engine.** The page compares the id of the release.
- **Its bytes changed.** The compressed data carries a checksum.
- **Its inputs are not the first inputs of the save.**
- **The fresh engine differs** from the one the copy was taken against, or the
  data does not fit the module, or the load traps.
- **It takes over a minute** to load the copy and replay the later inputs.
- **The result is not the saved match:** another board, random position or open
  choice, with each action it offers.
- **An earlier copy of this match went wrong,** or its last resume failed. The
  copy may be what the page could not hold.

In one resume the copy is tried once and the full replay once. A copy that
fails to load or replay is not tried again on later returns. If full replay
fails too, the page stops and keeps the save. After two failed solo resumes in
a row a reload no longer tries by itself: the player gets the offer to resume.

## When a copy goes wrong as it is made

- **A Java object holds a JavaScript one.** The copy is refused, the match goes
  on and the next decision is tried.
- **The module traps,** in the copy or in the clean-up after it. The worker is
  retired and the match replays in a new one.
- **There is no room to store it, or a move no longer fits.** The copy is
  deleted and the move is written again. If it still does not fit, the match
  plays on unsaved, and a resume from the shorter save tells the player that
  the latest choices are undone. The save records that by a deletion, which a
  full browser still takes, so it also outlives a killed browser. A table does
  not apply a move unless its input is safely in the journal.

After any of these but the first, and after a page or an engine that died
_while_ a copy was made, the rest of that match runs on an engine started
without copy support. Otherwise it could die at the same place after every
resume.

## Why a copy belongs to one engine

A copy names classes, functions and unchanged objects by their number in the
module. Another build numbers them differently, and its code expects a waiting
thread to stand elsewhere. There is no conversion.

Most releases change no engine file. After one that does, a saved match
[finishes on its own engine](../deployment.md#a-saved-solo-game-and-a-new-engine),
copies included, while the host keeps that engine's files: four days. After
that the inputs replay on today's engine where that is allowed, as without copies.

## Alternatives

- **A save format in Forge.** Every rule object would need code to write and
  rebuild it, and a forgotten field would change a game silently. It could
  move a match to another engine, which a copy cannot.
- **A save only between steps,** when no spell is resolving. Many turns have
  no such moment, and Forge would need a way to start its turn loop from the middle.
- **Java reflection instead of generated code.** TeaVM keeps field data only for
  classes it sees reflected, so most of the engine would be missing without an error.
- **A copy of the whole heap.** It is 79 MB, nearly all of it the card catalog.
- **Go back to the copy and drop the later inputs.** A reload would then undo
  moves after the player saw what they led to.

## Tried with players

Copies ran for a share of the browsers on 31 December 2026 and 1 January 2027, then stopped because copied games lost their page more often.

- **Returns.** Median 5.2 s with copies, 11.8 s without. 27 of 29 returns went on from the copy. The other two ended on another
  board than the page remembered (`state-differs`) and replayed every input. In one of them the page still knew a card that a full
  board no longer lists; no other difference was found. The other is unexplained.
- **A check after each game, since removed.** The page opened the last copy of a finished game in a second engine and compared the
  ends: 238 the same, none different. It never asked that engine for the full board again, as a return does, so it could not see the
  difference above.
- **Why the check went.** It lost the page on computers. In Chromium in CI, five of five runs with it held 4.2 to 4.8 GB after five games in a row
  and crashed on the way into the sixth. Nine games passed with copies alone and without copies, at 1.7 GB each. The check had closed
  its engine every time; what kept the memory is unknown.
- **Tablets.** They never ran the check, yet lost 5 of 51 copied games and none of 48 others. Why is unknown.

Not tested then: real Safari after it ends a page, sealed, 2 vs 2, and the host of a friends' table who comes back from a copy. Sealed and 2 vs 2
have since joined the [browser test](../local-iteration.md#engine-copies).

## Costs

On a Mac mini, in desktop Chrome:

|                                   | Without copies | With copies               |
| --------------------------------- | -------------- | ------------------------- |
| Reload, duel of 20 inputs         | 9 to 12 s      | 3 to 4 s                  |
| Reload, late Commander game       | 45 to 55 s     | 3.5 to 5 s                |
| Engine crash, late Commander game | 45 to 55 s     | 4 to 5 s                  |
| Engine start                      | 2.3 s          | 2.7 s                     |
| Memory                            |                | about 0.2 GB more         |
| Engine stopped once a turn        |                | 0.2 to 1.1 s              |
| Stored with the match, compressed |                | 1 to 4 MB                 |
| Module, as downloaded (Brotli)    | 9.7 MB         | 10.1 MB, copies on or off |

## Limits

- A crash during capture falls back to replay. An interrupted write can leave an earlier complete image beside the input log.
- A copy that stops the engine for over 3 seconds is the last capture of its game. An intact image can still be used on returns; the game takes no more copies.
- A browser that cannot make, pack or store a copy plays on without, and the match resumes from its inputs.

## Who gets copies

The design is for every browser and every kind of game that can run the engine.
The code that copies, stores and resumes never asks which browser, device or
game it serves: it tries, and goes on without a copy when something is missing.

Three rules outside it narrow who gets them so far:

| Not yet                   | Why                                                                                                                                                                                               | Where the rule is                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Phones and tablets        | Tablets lost more games with copies, unexplained. On phones the memory a copy takes is unmeasured. A resume that fails for lack of it is worse than a slow one.                                   | `ALLOWED` in [feature-gates.ts](../../client/src/shared/release/feature-gates.ts), by device class |
| Firefox                   | The engine stands still far too long: 2.6 to 3.4 s a copy in CI, where Chromium took 0.5 to 0.9 s and WebKit 0.7 to 1.5 s, and 5 s on average in the first real game. Why is not known.           | `ALLOWED`, by browser engine                                                                       |
| Games at a friends' table | A host-owned table keeps a separate multi-seat journal and takes its own copies when enabled. Guests, draft duels and older tables have no local copy. A private game never enters the solo save. | `copiesMatch` in [match-copies.ts](../../client/src/engine/runtime/match-copies.ts)                |

Among the rest, the [feature gate](../feature-gates.md) `match_copies_3` gives
copies to a share of the browsers and stops them again. Without a share they are
off for everybody. A match keeps the answer it started or resumed with.

## While copies are off

An engine started without copy support keeps no numbers of its objects, and
its timers, clocks and weak references are TeaVM's own. What stays of the
change is in the module: the code that copies, which nothing calls, a table of
its functions, and `System.nanoTime` read through one more function.
