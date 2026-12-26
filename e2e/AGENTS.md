# Browser tests

Use the [lowest layer that can show the fault](../docs/adr/013-prove-claims-at-the-lowest-layer.md).
Web CI starts games only in the six scenarios listed there. Do not add a game for
a card rule, responsive layout, error notice or another branch of an existing path.

`suites.json` owns `product`, `engine` and `transport` membership.
`tools/ci/ci-browser-selection.test.mjs` checks the boundary, including specs
with their own config or a manual entry point.

Name the player-visible fault. Drive the control or route and assert the visible
or persisted result. Follow the [selector guide](../docs/e2e-selectors.md).

## Gameplay waits

For gameplay action completion, read the module headers in [gre-actions.ts](support/gre-actions.ts), [gre-action-completion.ts](support/gre-action-completion.ts) and [action-completion.ts](support/action-completion.ts) before authoring or changing resolution waits.

Read the answer of an async page call that waits on the engine or the network with [pageAnswer](../tools/browser-driver/page-answer.ts), not `page.evaluate`: Chromium can drop such an answer during garbage collection and blame a navigation that never happened.

At default priority the engine can resolve and advance before the browser stops at
the next decision. If a named card was absent from our hand at resolution and
later drawn into our hand before the next decision, the journal can corroborate
that one transient absence. All other facts still require the live board. Pass
controls answer only the request observed with a nonempty stack. A following
prompt remains open for the scenario.
