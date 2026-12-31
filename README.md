# Forge Web

Play Magic in your browser. Bring a deck or pick a starter, then face
[Forge](https://github.com/Card-Forge/forge)’s AI or invite a friend to a
private table. Solo games need no account.

**[Play a game](https://forgeweb.app/play/game)** · [Solve a puzzle](https://forgeweb.app/challenge/bolt-at-three-v1)

![Four-player Commander with Negate above Blasphemous Act on the stack](https://github.com/user-attachments/assets/a02ad528-46c1-4cf4-976a-cf84cb6c9e24)

## ⚡ Inside the browser

[TeaVM](https://teavm.org/) compiles Forge’s rules engine and AI to WebAssembly.
Your browser runs the game in a Web Worker. At a private table, the host’s
browser runs it for everyone.

```mermaid
flowchart LR
    board([React board])
    subgraph worker [Web Worker]
        runtime("Leyline<br/>Match runtime") <--> engine("Forge<br/>Rules and AI")
    end
    board -->|Your move| runtime
    runtime -->|Board updates| board

    style board fill:#eef2ff,stroke:#818cf8,color:#312e81
    style worker fill:#f8fafc,stroke:#94a3b8,color:#334155
    style runtime fill:#4338ca,stroke:#a5b4fc,stroke-width:2px,color:#ffffff
    style engine fill:#115e59,stroke:#5eead4,stroke-width:2px,color:#ffffff
```

Forge decides which moves are legal. [Leyline](https://github.com/delebedev/leyline)
shows those choices on the [board](client/) and sends your move back to Forge.

[Browser engine](browser-engine/README.md) · [Architecture](docs/architecture.md)

## 🛠️ Development

[Run locally](docs/local-iteration.md#select-and-start) · [Explore the UI in Storybook](docs/local-iteration.md#storybook-only) · [Contributing](CONTRIBUTING.md)

## License

Forge Web is an unofficial project, independent of Wizards of the Coast.
Original code is licensed under [GPL-3.0-only](LICENSE). See [NOTICE](NOTICE)
for credits and third-party rights, including card text, artwork and symbols.
