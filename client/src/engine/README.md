# Between the rules engine and the board

This starts a game, turns the engine’s messages into what the board shows, and sends back what the player chose. [Follow a move](../../../docs/architecture.md#follow-a-move) through both sides.

It is not the rules engine. Forge decides what is legal and how the computer plays, and [browser-engine](../../../browser-engine/README.md) builds it for the browser. Drawing is in [features/match](../features/match/README.md).

**Start here:** [gre-session.ts](runtime/gre-session.ts) starts, resumes and recovers games. [gre-store.ts](runtime/gre-store.ts) holds the running one. GRE, the Game Rules Engine, names the message format. Before changing the state or the stack, read the [state rules](AGENTS.md).

- `worker` runs the engine beside the page and replaces it when it fails.
- `wire` reads and writes the messages. `generated` holds their types: run `bun run gre:proto` instead of editing them.
- `state` works out what the board shows from those messages, and how long each step stays on screen.
- `runtime` runs the match. Its `prompts` own each kind of question: its instruction, the allowed choices and the answer.
- `priority` decides where the game stops for the player.
- `replay` saves replays and plays them back.
- `debug` lets tools drive a game from the browser console during development.
- `testing` is for tests only, with [saved engine messages](../../../docs/saved-engine-messages.md).
