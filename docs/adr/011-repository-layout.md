# 011. Put build inputs beside the code that uses them

Status: accepted

## Context

Three builds share one checkout. Vite builds the React app, Bun compiles
the product server, and Gradle builds the browser engine. The old top-level
`src/` and `public/` belonged to Vite. The engine read its card image index
from the server, and finding the build step for any of the three meant
searching `scripts/`.

## Decision

- `client/` is the Vite root. It owns the HTML entry point, public files,
  UI, worker and generators for its TypeScript sources.
- `server/` owns the HTTP contract, migrations and Bun executable.
- `browser-engine/` owns the Wasm build, catalog, release assembly and parity checks.
- `content/` holds inputs used by multiple builds. The client, tests and
  development seed script share starter decks. The server and catalog share the card image index.
- `e2e/` exercises the assembled app. `tools/` holds development, CI,
  browser automation and release commands that span these directories.

## Alternatives and consequences

Keeping Vite at the root would leave the app spread across the checkout.
Separate packages would give each build a dependency manifest, but the
client and server share types and ship from the same revision. One lockfile
and one set of root commands still suffice.

The client still builds to `dist/` at the root. The server builds without
the engine checkout. Changes to embedded content require a server release.
