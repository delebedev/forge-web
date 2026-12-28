# 017 - Present confirmed board transitions in order

Accepted

A land enters, its ability reaches the stack, then life changes. All three
updates can arrive before a browser paint. A trigger can also be created in
Pending and join the stack later. Neither message count nor the creation
annotation tells us when there is something to read.

## Decision

Keep three owners, extending [event projection](009-project-events-and-relationships.md)
and [tabletop rendering](012-tabletop-rendering.md).

1. **Game state** folds every message in order. Leyline owns objects, membership,
   identity changes, targets, results and requests. Preserve the arrival as the
   publication boundary. A diff can carry earlier facts forward. Persistent
   facts describe the board and transient annotations describe events. Never
   infer an ability from a card name, life delta or source leaving play.
2. **Runtime presentation** selects a confirmed step and its predecessor. A
   single clock orders readable steps. Derive the visible top from the same
   ordered membership used by the board. A new ability on top gets reading
   time, including promotion from below another entry. A promotion has no second creation sound. Pending, mana payment
   without a stack entry, repeated updates and full replacements get none.
   Departure alone says nothing about how an object left.
3. **Tabletop** draws that projection. Motion may interpolate between confirmed
   endpoints. Once an ability leaves, retire its face and interaction together.
   Reduced motion removes travel while preserving reading time. A manual recap
   is inert and cannot submit an action.

## Boundaries

- Keep life, hands, permanents, stack and targets together at the selected
  step. Current inspection permissions always limit private information.
  Recovery, outcome recording and validation use authoritative state.
  A live response interrupts a passage. Keep existing solo cast, cleanup
  and combat timing rules. A recorded request cannot interrupt playback.
- Bound live catch-up. During automatic replay retain meaningful steps from
  one arrival independently of the diagnostic history limit. Wait before
  consuming the next arrival. Pause stops the clock. Step and seek
  land without motion or sound. Use message offsets for navigation because requests can
  share a game state ID. Full replacement and reset discard pending work.
- If the stream jumps directly to a result, display it. Fix missing state
  upstream. Reconstructing a stack locally would invent ordering and response
  windows. Delaying the fold would also delay legal actions. A separate
  renderer timer would let a stale face outlive its board.

## Evolution

Keep the step references and duration policy small. Add a transition when
there is a confirmed before/after pair and a player-visible reason to hold it.
Test the same arrival split and batched, with normal and reduced motion, and
with a live decision. Check actual visibility in the browser. Defer a second
event store or a general animation scheduler until a concrete sequence
requires independent overlapping timelines.
