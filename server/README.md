# Accounts, saved decks and private tables

The server signs players in, keeps their decks, drafts and replays, and connects friends at a private table.

It never runs a game. The engine plays in the player's browser ([browser-engine](../browser-engine/README.md)), and at a private table in the host's. It doesn't serve the web pages either: see [Running the server](../docs/deployment.md).

**Start here:** [main.ts](main.ts) starts it and [app.ts](app.ts) lists its routes. Each feature is a file at the top level, such as `decks.ts` or `tables.ts`. A table seats people for a game; a pod seats them for a shared draft.

- `contract` describes every request and answer. The website imports it too: [HTTP contract](../docs/http-contract.md).
- `platform` is what every feature uses: settings, database, HTTP, logs and rate limits.
- `replays` receives replays, limits their size and archives them. Storage there imports nothing from the HTTP layer.
- `migrations` changes the database: [how to add one](../docs/database-migrations.md).
