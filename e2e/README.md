# Tests that play in a real browser

These open Forge Web in a browser and use it as a player would: start a game, draft, save a deck, reload halfway.

They are not for card rules or for the look of one component. [Which test proves what](../docs/adr/013-prove-claims-at-the-lowest-layer.md) says where those go. Unit tests sit beside the code they test.

**Start here:** [suites.json](suites.json) lists what each suite runs. [Browser checks](../docs/local-iteration.md#browser-checks) shows how to run one. Read the [test rules](AGENTS.md) before adding any.

- `engine` plays on the real rules engine. `match` tests the same page without it, on prepared messages.
- `product` covers accounts, decks, drafts and starting a game.
- `production` plays one game on the live site after a release.
- `server-parity` checks the server's answers and opens no browser.
- `challenges` solves the public puzzles, and `demo` films the demo reel.
- `fixtures` has positions that other checks load too, including the engine's.
