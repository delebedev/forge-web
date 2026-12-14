# ADR 009 - Project visible events and ongoing relationships separately

Accepted 14 December 2026.

## Decision

A game state message describes both a change and the position after that change. Keep one authoritative state fold. Project two kinds of information for the board.

- An event belongs to the transition between consecutive states. The log and presentation read the same damage amount per source and recipient. A life change can name a source that just left the stack. Resolve its identity using what the viewer could see at the transition. Check signed changes against the published life total before attributing them.
- An ongoing relationship belongs to the displayed position. Read current persistent annotations and zone membership when projecting a card, seat or stack entry. Remove the explanation when the fact expires. The player's current actions continue to come from the current decision request.

A public card moving into a hidden zone can be named in that event if the public predecessor is known. Do not expose its new private location as an inspectable identity. A full replacement establishes state without inventing events. A replay may publish an arrival as a unit or step one message at a time for inspection. Batch playback preserves the arrival boundary for observers.

## Alternatives considered

Reconstructing history from rendered cards loses simultaneous changes and sources that have already left. Keeping the last name ever seen for an object risks exposing an identity after a hidden transition. Independently resolving annotations in each component gives the log and animation different interpretations of the same event.

## Consequences

The projection must preserve frame-local identity evidence and handle unknowns. Missing evidence leaves a generic description. The event history retains references only after the visibility check, so loading metadata later can improve a label without granting access to a hidden card. The board may skip animation for a new decision, and reduced motion never changes the underlying fact. Test transitions as well as final positions.
