# forge-web

React 19 browser UI over the pinned Leyline runtime, which runs in a Web Worker
compiled to WasmGC (`browser-engine/`), and a Bun product server (`server/`) for
accounts, decks, courses and replays that builds without Leyline.
Bootstrap fresh clones with `bun run bootstrap`. From the desired base
checkout, create ready sibling worktrees with `just ws <branch>`.

## Routing

Read only the rows your change touches; a link with a section names the part to read.

- **Product language or player-facing copy:** `CONTEXT.md`.
- **Public journey, visual structure, form controls or dialogs:** `DESIGN.md`;
  reuse `src/shared/ui/` controls (Actions and fields section) and keep gameplay
  controls feature-local.
- **Product scope:** `docs/catalog.yaml`.
- **Components, stores, generated types or imports:** `docs/architecture-constraints.md`.
- **Routes, state ownership, navigation or transports:** `docs/architecture.md`, and
  `docs/frontend-routes.md` for the route and store map.
- **Prompts:** [ADR-006](docs/adr/006-family-owned-prompt-controls.md). Keep request
  rules and drafts in the family; prove shared lifetime changes through central
  expiry, source, rejection and publication tests.
- **The engine, its worker, the release manifest or the parity gate** (`browser-engine/`,
  `src/engine/worker/`): `browser-engine/README.md`.
- **Starting servers, worktrees, seeding decks:**
  [local iteration](docs/local-iteration.md#select-and-start); sharing a preview:
  [remote feedback](docs/local-iteration.md#remote-browser-feedback). Changes spanning
  this repo and its Leyline submodule: [coupled fixes](docs/local-iteration.md#coupled-leyline-fixes).
- **Stories, interaction checks or visual coverage:** `docs/storybook.md`.
- **Browser tests:** `e2e/AGENTS.md` and `docs/e2e-selectors.md`; scripted debug-bridge
  tests: `src/engine/debug/gre-debug-bridge.ts`.
- **Autonomous gameplay or puzzle candidates:** `tools/browser-driver/AGENTS.md`.
- **Workflows, proof selection or publication:** `docs/ci.md`.
- **Reviewing a change:** `REVIEW.md` (what blocks a merge, what not to report). Authors
  self-review against it before opening the pull request; Andon then posts one thread
  per finding as `andon-review[bot]` and the check `andon / review`.
- **Tracking, replay or privacy:** `docs/analytics.md`.
- **One area each:** `docs/seo.md` (public HTML, metadata), `docs/challenges.md`,
  `docs/card-images.md`, `docs/release-notes.md` (daily notes, What's new),
  [ADR-005](docs/adr/005-load-visible-card-art-eagerly.md) (card image priority).

## Delivery authority

- **Delivery authority.** Implementation requests authorize task branches/worktrees, scoped commits, non-destructive pushes, PR creation, and in-scope CI repair. Ordinary implementation ends at a review-ready PR; reviews and audits remain read-only unless fixes are requested.
- **Merge authority.** “Ship it”, “land it”, or “fix and merge” authorizes merging the identified task after required checks and review findings are handled. An explicitly authorized recurring workflow may grant the same authority. “Let me look”, “prepare a PR”, or another review hold blocks merging and auto-merge until explicitly released. Silence is never approval; deliver the PR without repeatedly asking to merge.
- **Decision boundaries.** Resolve routine implementation choices. Ask for materially different product outcomes, scope or access expansion, destructive loss of work/data, or unapproved spending/operational impact. Shared state alone is not a blocker. Preserve unrelated work; isolate it rather than stopping.
- **Deployment.** Merge authority does not imply production deployment authority. Check automatic release/deployment effects before merging and proceed only when covered by the request or standing service policy.

## Completion

Start with focused tests. At the PR boundary run:

```bash
bun run check
bun run build
bun run server:check
bun run runtime:check
bun run server:parity
```

UI changes require visual verification at the affected viewport, on desktop
unless mobile or tablet is asked for; `bun run product:smoke` covers the product
path. After changing a story or its component, run its `play` checks and judge
its Chromatic diffs ([storybook.md](docs/storybook.md#visual-review-with-chromatic)).
Work on a feature branch and merge through a PR; keep `main` releasable. Media in
a pull request follows [PR evidence](CONTRIBUTING.md#pr-evidence).
