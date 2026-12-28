# 018 - Review a recording and practice in a separate engine

Accepted

A player looking back at turn five may want to see a spell resolve, then try
a different response. The first operation needs the board the player saw.
The second needs Forge waiting for that player, with the stack, hidden zones,
pending choices and random stream intact. A visible board cannot supply those.

## Decision

Keep the [browser engine](008-browser-owned-engine-and-bun-product-server.md)
that owns the original solo match alive. Give the same tabletop one source
of commands at a time.

| View     | State and input                                                                                                                                | What survives leaving                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Original | The match worker and store own commands, saves, replay delivery and results.                                                                   | The match, including any automatic progress.                                     |
| Review   | A copy of the journal feeds a transcript store. Seeking folds recorded frames without starting another engine. Gameplay commands are disabled. | The selection survives a trip into practice.                                     |
| Practice | A fresh worker runs Forge with its own store, priority controller and match ID.                                                                | Discard the branch on exit. Only usage metrics refer back to the original match. |

A turn is a navigation aid. History can point to an event between choices.
For practice, identify the occurrence of the player's answer by its sequence
in this recording. Several answers can share a turn, phase or request type.
Where the selected frame has no playable answer, name the earlier choice
before opening it. Without one, keep the frame viewable.

## Restore contract

`openPractice` in [practice.ts](../../client/src/engine/runtime/practice.ts)
takes the launch configuration, journal and answer sequence. It returns an
independent playable session at the pending request or fails. The caller
can cancel and discard that session.

1. Use [browser recovery](../../client/src/engine/worker/browser-match-recovery.ts)
   with an explicit answer boundary. Ordinary recovery still defaults to
   the last answer. Replay the original setup and preceding inputs, including
   resyncs. Reproduce only the AI search cutoffs belonging to that prefix.
   Withhold the selected answer and everything after it.
2. Require the original engine build, seed, complete recording, a known random
   position and enough timing information to place the AI cutoffs. A resumed
   game can lack this evidence for earlier decisions. The permission to try
   a saved game on a newer build does not extend to arbitrary earlier choices.
3. Check the latest decision and its identifiers, state ID, visible board
   and random position. Check the pending decision again after resync before
   handing over controls. A mismatch, cancellation or timeout discards the
   attempt. Never substitute a nearby position after a failed verification.

## Consequences and alternatives

- Keeping the original alive makes return cheap and avoids rolling back a
  save or a course result. It also means automatic play can advance while
  the player browses a fixed recording. Return shows the current original.
- Practice can run two engines at once. Startup and memory cost increase,
  and later positions require more replay. Start the second worker only on
  demand. Measure restore time and refusals by turn before caching checkpoints.
- Rewinding the live engine would require restoring the client request,
  priority settings and persistence alongside Forge. A checkpoint could later
  accelerate the same restore contract. Keep full replay as a reference for
  comparing the reopened request and subsequent play.
- The random cursor and visible board detect divergence without proving
  equality of every hidden object. Practice may reveal future draws. Players
  can use that knowledge on return, which is why this is limited to solo play.
  A branch may consume randomness differently. Its outcome cannot establish
  what a player should have known at the original decision.
