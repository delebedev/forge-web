# Forge Web

[Forge](https://github.com/Card-Forge/forge), a Java implementation of Magic, running in your browser.

Bring a deck or pick a starter and play against Forge's AI. No account required.

**[Play a game](https://forgeweb.app/play/game)** · [Solve a puzzle](https://forgeweb.app/challenge/bolt-at-three-v1) · [Watch a match](https://forgeweb.app/watch)

## Inside the browser

[TeaVM](https://teavm.org/) compiles the rules engine and AI to WebAssembly.
They run in a Web Worker alongside [Leyline](https://github.com/delebedev/leyline),
which translates between Forge and the [React board](client/).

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

## Development

[Run locally](docs/local-iteration.md#select-and-start) · [Explore the UI in Storybook](docs/local-iteration.md#storybook-only) · [Contributing](CONTRIBUTING.md)

## License

Forge Web is an unofficial project, independent of Wizards of the Coast.
Original code is licensed under [GPL-3.0-only](LICENSE). See [NOTICE](NOTICE)
for credits and third-party rights, including card text, artwork and symbols.
