# Forge Web

[Forge](https://github.com/Card-Forge/forge), a Java implementation of Magic, running in your browser.

Bring a deck or pick a starter and play against Forge's AI. No account required.

**[Play a game](https://forgeweb.app/play/game)** · [Solve a puzzle](https://forgeweb.app/challenge/bolt-at-three-v1) · [Watch a match](https://forgeweb.app/watch)

## Inside the browser

[TeaVM](https://teavm.org/) compiles the rules engine and AI to WebAssembly.
They run in a Web Worker alongside [Leyline](https://github.com/delebedev/leyline),
which translates between Forge and the React board.

```mermaid
flowchart LR
    board[React board]
    subgraph worker [Web Worker]
        leyline[Leyline] <--> forge[Forge]
    end
    board -->|player choices| leyline
    leyline -->|game updates| board
```

Forge decides which moves are legal. The board sends back the exact move the
player picked. The [Bun server](server/) handles accounts, saved decks and
replays. It never runs a match.

[Building the browser engine](browser-engine/README.md) · [How the board works](docs/architecture.md)

## Resuming a game

To [resume a match](e2e/engine/resume.spec.ts) after you close the tab, the
browser needs the original random seed, your decisions and a little information
about the clock.

Forge gives the AI a time limit. On a faster machine it can look further ahead
and pick a different move. The engine records where each search ran out of
time so it can stop at the same point during replay.

The [replay test](scripts/engine/wasm-ai-replay.ts) plays two games from the
same seed, one with the AI's clock running 200 times faster. The test fails if
the games are identical. It then swaps the clocks and replays each game.
This time every frame must match its original.

## Development

[Run locally](docs/local-iteration.md#select-and-start) · [Explore the UI in Storybook](docs/local-iteration.md#storybook-only) · [Agent instructions](AGENTS.md) · [Contributing](CONTRIBUTING.md)

Take the [test position for Ponder](e2e/fixtures/optional-shuffle.pzl).
You have an Island in play and two cards in hand, Ponder and a Swamp.
The [browser test](e2e/match/gre-optional-shuffle.spec.ts) casts Ponder, orders
the top three cards and tries both answers to “Shuffle the library?” in separate
runs. After checking the draw, it plays the Swamp to prove the game can continue.

[Send feedback](https://forgeweb.app/about) · [Report a vulnerability](SECURITY.md)

## License

Forge Web is an unofficial project, independent of Wizards of the Coast.
Original code is licensed under [GPL-3.0-only](LICENSE). See [NOTICE](NOTICE)
for credits and third-party rights, including card text, artwork and symbols.
