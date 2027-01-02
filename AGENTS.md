# Forge Web

Make the default experience require fewer clicks, with competitive-level precision available on demand.

Forge and Leyline run in a Web Worker. Forge decides which moves are legal.
The React board submits the exact actions the engine offers. Never infer
legality from card text, mana or board state. Keep [structured facts with their producer](docs/adr/020-card-facts.md#decision).
Format them at display time and never parse them back out of display text.

For a wrong, unclear or missing gameplay question or offer, compare the
[protocol contract](https://github.com/delebedev/leyline/blob/main/docs/protocol/README.md),
the request Leyline sends, and what the page shows before editing the UI.
If the request is wrong, fix it in Leyline, not in a heading or button.
If the contract doesn't cover the exact card, use its request for the same kind of decision
and mark the comparison unproven in the PR; that gap alone doesn't justify keeping or inventing a request.

The Bun server in `server/` handles accounts, decks and replays. It builds
without Leyline and never runs a match.

## Setup

- For UI work without the engine or server, [start Storybook](docs/local-iteration.md#storybook-only).
- For the full app, follow [local setup](docs/local-iteration.md#select-and-start).
  Run `bun run bootstrap` on a fresh checkout and `bun run browser:assets` before
  playing. Rebuild assets after engine or catalog changes.
- Work on a feature branch. `just ws <branch>` creates a ready worktree.
  Run `just ws-rm <branch>` from another checkout.

A game is a game: a change, count or message covers every kind, friends' tables included, unless the
code makes that impossible. Then the PR says why.

**Cutovers.** Prefer a clean cutover. Avoid disruption where cheap, tolerate an occasional
controlled interruption, and avoid migration machinery or long-lived compatibility paths
unless the consequences for players justify them. Protect persistent player data.

## Where to work

Read only the relevant guides. A folder gets a `README.md` if its name misleads,
an `AGENTS.md` if its code can't show a rule.

| Change                                | Read                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| UI and player-facing copy             | [Design](docs/design.md) and [terminology](docs/terminology.md)                          |
| Components, imports, generated types  | [Architecture constraints](docs/architecture-constraints.md)                             |
| State, routes, transports             | [Ownership](docs/architecture.md#ownership) and [route map](docs/frontend-routes.md)     |
| Gameplay prompts                      | [Prompt families and interaction lifetime](docs/adr/006-family-owned-prompt-controls.md) |
| Card facts, cast reasons, deck colors | [Who owns a card fact](docs/adr/020-card-facts.md)                                       |
| Worker, engine build, parity          | [Browser engine](browser-engine/README.md)                                               |
| Leyline submodule changes             | [Coupled fixes](docs/local-iteration.md#coupled-leyline-fixes)                           |
| Server API or storage                 | [HTTP contract](docs/http-contract.md) and [migrations](docs/database-migrations.md)     |
| The running server                    | [Operator routes](server/AGENTS.md)                                                      |
| Settings, restart, serving the pages  | [Running the server](docs/deployment.md)                                                 |
| Releasing a feature to a share first  | [Feature gates](docs/feature-gates.md)                                                   |
| Tracking, logs, replay, privacy       | [Where a signal goes](docs/signals.md) and [analytics](docs/analytics.md)                |
| Choosing a test for a change          | [Which layer proves a claim](docs/adr/013-prove-claims-at-the-lowest-layer.md)           |
| Browser tests                         | [Scenarios](e2e/AGENTS.md) and [selectors](docs/e2e-selectors.md)                        |
| Autonomous play and puzzle generation | [Browser driver](tools/browser-driver/AGENTS.md)                                         |

## Completion

Start with the smallest test that exercises the change.

- For gameplay fixes, use the [lowest test layer](docs/adr/013-prove-claims-at-the-lowest-layer.md)
  that shows the fault. When verifying a game by hand, check the next decision or result.
- For UI changes, inspect the affected flow on desktop unless another viewport
  is requested. Use [local browser checks](docs/local-iteration.md#browser-checks)
  for product flows and [built Storybook checks](docs/storybook.md#storybook-in-ci)
  for stories and their components.

Before pushing, run `bun run ci:local`. It lists checks for **committed changes**
and runs none. Run the relevant [CI lanes](docs/ci.md#local-ci-lanes) with
`bun run ci:local -- <lane>...`. In the PR, name the lanes you ran and explain any skips.

[Review the diff](REVIEW.md) before opening a PR. Follow [PR evidence](CONTRIBUTING.md#pr-evidence)
for screenshots and video. Merge and deployment require separate authorization.
