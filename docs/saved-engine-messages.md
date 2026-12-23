# Saved engine messages

A page test is only as good as the message it is fed. `bun run engine:messages` plays named
puzzles in the real engine under Node and saves every message the engine sent the page, from the
first to the prompt a test needs. The test then shows the live board at that prompt without an
engine.

| What                                | Where                                                                |
| ----------------------------------- | -------------------------------------------------------------------- |
| Scenarios: puzzle, moves and prompt | `browser-engine/tools/saved-message-scenarios.ts`                    |
| Saved files, one per scenario       | `client/src/engine/testing/saved-messages/`                          |
| Opens a file in a match store       | `openSavedMessages` in `client/src/engine/testing/saved-messages.ts` |
| Mounts the live board on that store | `client/src/features/match/catalogue/SavedMessagesStory.tsx`         |
| Page tests                          | `client/src/features/match/catalogue/EnginePrompts.stories.tsx`      |

## Record and check

The command needs Node 26, because older versions reject the Wasm module, and an engine: build one
with `bun run browser:assets`, or pass `--engine` a folder that holds `wasm/` and `catalog/`.

```sh
bun run engine:messages                      # record every scenario
bun run engine:messages choose-card-type     # record one
bun run engine:messages --check              # compare with the saved files, change nothing
```

The check plays each scenario again and names the file and field that changed. Compared are:

- the prompt kind, its message field by field, and what the page makes of it: options, labels, limits;
- the kinds of message before the prompt and the fields they carry, but not their values or number.

Ids never count. Web CI runs the check when the engine changes ([CI](ci.md)). When it fails, decide
whether the engine meant the change. If so, record again, review the diff and run the page tests.
Never edit a saved file by hand.

## Add a prompt

1. Find a puzzle that reaches the prompt. The browser tests' puzzles are in `e2e/fixtures/`, Leyline's
   in `leyline/data/puzzles/`.
2. Add a scenario. `player` has `cast`, `passUntil` (which passes priority and attacks with nothing) and
   `block`. For any other move, `player.prompt(kind).controls` holds the controls the page's prompt has;
   add a method when a second scenario needs it. The prompt's kind is a `PromptView` kind.
3. Record it. A file ends at one prompt and nothing answers a press, so a state that needs the engine's
   reply, such as a block after its first creature, is a scenario of its own.
4. Add a story to `EnginePrompts.stories.tsx`: `openPrompt` mounts the file and `answers()` returns what the
   board sent. A casting sheet belongs to the card pressed in hand: `castFromHand` opens the file at the
   priority before the prompt, presses the card and then plays
   the engine's reply. Then break the page the way the test guards against and see it fail.
