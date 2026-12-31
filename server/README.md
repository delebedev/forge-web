# Accounts, saved decks and private tables

The server signs players in, keeps their decks, drafts and replays, and connects friends at a private table.

The [browser engine](../browser-engine/README.md) runs the match. Private tables [start on the server relay](../docs/architecture.md) and can switch individual guests to Forge Nearby. For serving the web pages, see [Running the server](../docs/deployment.md).

**Start here:** [main.ts](main.ts) starts the server and [app.ts](app.ts) assembles its product routes.

- `contract` describes every request and answer. The website imports it too: [HTTP contract](../docs/http-contract.md).
- `platform` provides shared settings, database, HTTP, logs and rate limits.
- [`multiplayer`](multiplayer/index.ts) runs friends discovery, private tables and draft pods. It dispatches HTTP and socket traffic, reports running draft games and coordinates planned restarts. [ADR 022](../docs/adr/022-one-multiplayer-server-module.md) describes the interface.
- `replays` receives replays, limits their size and archives them. Storage there imports nothing from the HTTP layer.
- `migrations` changes the database: [how to add one](../docs/database-migrations.md).
