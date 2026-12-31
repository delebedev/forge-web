# Forge Web architecture

**One browser runs the match.** In solo play it is yours. At a friends’ table
it is the host’s. Each board displays its own seat’s view of the game.
The [Bun server](../server/README.md) connects players and keeps
account data. It never decides whether a move is legal.

```mermaid
flowchart LR
    subgraph host [Solo player or table host]
        page([React board]) <--> store[GreStore]
        store <--> worker("Web Worker<br/>Leyline + Forge")
        table[TableHost] <--> worker
    end
    guest([Guest board]) <--> relay["Table relay or<br/>Forge Nearby"]
    relay <--> table
    style host fill:#f8fafc,stroke:#94a3b8,color:#334155
    style page fill:#eef2ff,stroke:#818cf8,color:#312e81
    style guest fill:#eef2ff,stroke:#818cf8,color:#312e81
    style store fill:#4338ca,stroke:#a5b4fc,color:#fff
    style worker fill:#115e59,stroke:#5eead4,color:#fff
    style relay fill:#f1f5f9,stroke:#94a3b8,color:#334155
    style table fill:#4338ca,stroke:#a5b4fc,color:#fff
```

Each guest has a local `GreStore` and starts on the server relay. At a
host-managed table, [Forge Nearby](adr/010-invite-only-tables.md#forge-nearby)
can switch one guest to a direct WebRTC connection when both players opt in.
If the direct link drops, that guest rejoins through the relay.

The host forwards that seat’s messages without passing them through the
host’s board. Account requests travel separately over [HTTP](http-contract.md).

## Ownership

| Change | Start here |
| --- | --- |
| Which page opens and what stays mounted | [App and router](frontend-routes.md), [shell](../client/src/shell/) |
| Setting up a match, choosing a deck or drafting | [Features](../client/src/features/) own the screens and their edits. [Shared code](../client/src/shared/) supplies card data, sign-in and API clients. |
| Running a game | [Browser engine](../browser-engine/README.md) builds Forge and Leyline into WebAssembly. Forge runs the rules and AI. Leyline translates decisions and game state into Game Rules Engine (GRE) messages. |
| Connecting a seat to the game | [Client engine](../client/src/engine/README.md) owns the connection, prompts and board state. [TableRoom](../client/src/features/table/table-room.ts) coordinates a private table. |
| Drawing cards and taking input | [Match UI](../client/src/features/match/README.md) renders the board and its controls. |
| Accounts, shared data and multiplayer connections | [Server entry point](../server/app.ts), [storage](database-migrations.md) and [multiplayer](../server/multiplayer/index.ts) |

## Follow a move

Suppose a player casts Lightning Bolt and chooses the opponent.

1. **Offer.** Forge supplies a cast action. Leyline sends the action for that
   seat. A [frame source](../client/src/engine/runtime/gre-frame-source.ts)
   delivers a batch of messages to [GreStore](../client/src/engine/runtime/gre-store.ts).
   The store applies them in order and publishes the result to React.
2. **Choose.** [GrePlay](../client/src/features/match/GrePlay.tsx) reads the
   displayed snapshot through [hooks](../client/src/engine/runtime/hooks.ts).
   The board submits the offered action. When the game requests a target,
   the [targeting prompt](../client/src/engine/runtime/prompts/targeting.ts)
   supplies the choices and builds the answer.
3. **Answer.** [GreDispatch](../client/src/engine/runtime/gre-dispatch.ts)
   ties the answer to the current request and connection. A click left over
   from an earlier prompt cannot answer the next one. The source carries the
   response back to the worker.
4. **Resolve.** If the spell resolves, the next updates supply damage and
   life totals. The [presentation cursor](../client/src/engine/runtime/presentation-cursor.ts)
   can hold an earlier frame on screen. The board waits to show the next
   prompt until the display catches up.

Analytics, diagnostics and replay collection observe [store events](../client/src/engine/runtime/gre-store-events.ts).
Only the store writes the board state. See [worker messages](../browser-engine/runtime.md#page-to-worker)
and [prompt families](adr/006-family-owned-prompt-controls.md).

## Where the frames come from

| Mode | Connection and lifetime |
| --- | --- |
| Solo game or puzzle | [GreSession](../client/src/engine/runtime/gre-session.ts) starts a [browser match](../client/src/engine/worker/browser-match-source.ts), connects it to the store and handles recovery. A puzzle supplies a starting position and objective. |
| Table host | [TableHost](../client/src/features/table/table-host.ts) runs all seats in one worker. It connects the host’s seat locally and forwards each guest’s frames over their current connection. |
| Table guest | [TableGuest](../client/src/features/table/table-guest.ts) connects a [remote source](../client/src/engine/runtime/remote-match-source.ts) to the same store interface. The guest sends answers to the host and asks its engine for card details. |
| Replay | A [transcript](../client/src/engine/replay/gre-transcript.ts) supplies recorded frames and card metadata. Seeking backwards rebuilds state from earlier frames. Playback needs no live game. |

A new table keeps its [lobby](../client/src/features/table/owned-lobby.ts)
in the host browser. Older tables and duels in a [shared draft](adr/016-shared-draft.md)
use server-managed lobbies. In both cases the host runs the game. The
[route guide](frontend-routes.md#private-tables) covers invitations and rejoining.

## What survives a reload

- **Solo match.** The [tab’s launch configuration](../client/src/engine/runtime/gre-match.ts)
  identifies what to open. The [IndexedDB save](../client/src/engine/runtime/saved-match.ts)
  holds the starting inputs and answers needed to rebuild play. Resume prefers
  the [original engine](../client/src/engine/runtime/game-releases.ts) and
  checks the rebuilt game against a checkpoint before handing back control.
  An optional [engine copy](adr/024-copy-the-engine-beside-a-save.md) shortens
  replay. The inputs remain the fallback. See [recovery checks](../client/src/engine/AGENTS.md)
  and [updates to open tabs](deployment.md#open-pages).
- **Host-managed table.** The host saves the lobby. Guests keep a [ticket for their seat](../client/src/features/table/owned-save.ts).
  The host uses its [game journal](../client/src/engine/worker/host-journal.ts)
  to restore the game before returning guests can act. A guest cannot
  resume the match independently.
- **Decks.** The [deck library](../client/src/features/decks/decks-store.ts) keeps
  guest decks in the browser and account decks on the server. Saved rows use
  card names. The [card index](../client/src/shared/cards/card-index.ts)
  maps names to identifiers for one catalog build.
  Saving edits and checking a deck for play are separate operations.
- **Solo Draft and Sealed.** The [course record](../client/src/shared/api/course-records.ts)
  lives in the browser for guests and on the server for accounts. Draft
  rebuilds the current pack from the pack lineup, seed and pick history. The
  [builder](../client/src/features/limited/course-build.ts) saves unfinished
  edits separately. Only a [submitted deck](../client/src/features/limited/course.ts)
  enters a match. A result advances the course once, even after a retry.

## Gameplay state and explanations

When a board looks wrong, follow one object through a decision. Compare the
same moment on the other seat if visibility matters.

| Question | Evidence |
| --- | --- |
| What is true now? | Read the [live object](../client/src/engine/state/gre-card-view.ts) and [standing effects](../client/src/engine/state/permanent-state.ts). If a 2/2 gets +3/+3, the object already says 5/5. Use the modifier to explain the change, never to add it again. |
| What can I do? | Check the current action or prompt. A missing action alone gives no reason. Use an explicit restriction when the engine supplies one. |
| What caused it? | Match the affected instance to the visible source and ability in that frame. Two copies of the same card can have different effects. |
| What may I remember? | [Game events](../client/src/engine/state/game-events.ts) retain a public reveal for the viewer who saw it. A private search or a later snapshot cannot supply that event. |

If Forge has the wrong answer, start with the rule. If a seat never receives
the fact, check Leyline’s projection. If the message is correct, compare the
[displayed state](adr/017-board-presentation.md) with the [card inspection](design.md#cards-and-inspection)
before changing the UI. The [card facts decision](adr/020-card-facts.md) explains which
values the printed card can supply.
