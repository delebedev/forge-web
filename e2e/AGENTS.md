# Browser scenario boundary

Most bug fixes need no browser test. [ADR 013](../docs/adr/013-prove-claims-at-the-lowest-layer.md) lists which layer proves which claim; use the first one that can show the fault.

Add a Playwright case only when the browser itself must prove the claim: a player uses a control or route, and the product reaches a visible or persisted result. State in the test or its file header the fault it catches for a player and why no lower layer can show it.

When you change code that a match browser test (`match/gre-*.spec.ts`) covers, move that test to a story fed by [saved engine messages](../docs/saved-engine-messages.md) and delete it here.

The `engine` suite only shrinks. While it still holds tests outside the ADR's list, a new test replaces one of those. After that it replaces a listed test or moves down a layer.

For gameplay action completion, read the module headers in [gre-actions.ts](support/gre-actions.ts), [gre-action-completion.ts](support/gre-action-completion.ts) and [action-completion.ts](support/action-completion.ts) before authoring or changing resolution waits.

Read the answer of an async page call that waits on the engine or the network with [pageAnswer](../tools/browser-driver/page-answer.ts), not `page.evaluate`: Chromium can drop such an answer during garbage collection and blame a navigation that never happened.

At default priority the engine can resolve and advance before the browser stops at
the next decision. If a named card was absent from our hand at resolution and
later drawn into our hand before the next decision, the journal can corroborate
that one transient absence. All other facts still require the live board. Pass
controls answer only the request observed with a nonempty stack. A following
prompt remains open for the scenario.

## Layout

- `challenges/` — browser checks and video tooling for bundled puzzles.
- `match/` — GRE gameplay and match-route specs.
- `engine/` — browser-engine and catalog specs.
- `product/` — account, deck, course, challenge, replay and screenshot journeys.
- `production/` — the smoke Publish Forge Web plays against the deployed site, and its release-object checks (dedicated `production` config).
- `support/` — shared helpers and their unit tests.
- `fixtures/` — puzzles and other scenario inputs.
- `server-parity/` — the HTTP contract suite against the product server.

`suites.json` lists the specs of each CI suite. A new spec joins one suite there, or the dedicated-config list in `tools/ci/ci-browser-selection.test.mjs`; otherwise the manifest check fails.

## In scope

- Player journeys crossing UI, product API, or GRE boundaries: import and save, sign-in and navigation, gameplay action and board update, reconnect and recovery.
- Browser-owned behavior: pointer input, focus, accessibility, responsive layout, client storage, and error placement.
- Distinct branches of a journey with different player actions or outcomes. Assert the action and result; for rejection, assert that the flow does not advance.

## Outside the suite

- More card names, validation messages, or API failures that take an already-covered browser path to the same visible result. Keep one representative browser case for that path.
- The same action and assertion repeated in a feature spec and `product/product-smoke.spec.ts`. Check suite membership in `suites.json`; those specs may run together.
- A full match when the claim ends at import, save, or setup. A single browser probe or screenshot used to inspect a change does not itself require a permanent spec.

Put a single-feature journey in its feature spec. Keep public navigation and shell checks in `product-smoke.spec.ts` and deck selection in `play-setup.spec.ts` without starting games. Use `game-starts.spec.ts` for Play journeys that need a real match, `challenge-routes.spec.ts` for launcher and puzzle page recovery, and the matching GRE or Browser Local suite for game behavior. Follow [browser selector guidance](../docs/e2e-selectors.md). A new case is complete when it fails for the named browser regression and passes through the player-facing path it claims to protect.
