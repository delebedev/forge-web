# Review guide

Read the PR and any linked issue. Match completed **Done when** items to the
[PR evidence](CONTRIBUTING.md#pr-evidence). Check that the cited tests or
artifacts cover the reviewed revision and that the author discloses gaps.
Storybook can show a component state. Prove a gameplay claim at the layer
[ADR 013](docs/adr/013-prove-claims-at-the-lowest-layer.md) names. It needs a game
in the browser only when a real start, game or recovery is the claim.

Follow the [owner guides](AGENTS.md#where-to-work). Read the changed files,
their callers, both sides of any shared contract and the relevant tests.

Report only problems the change introduces or exposes. Give one finding per
cause with a file and line, the failing scenario, its consequence and the
smallest fix. If you find none, say so.

## Blocking

- **Behavior.** Trace the promised flow to its result. Flag missing behavior and
  broken pointer actions or shortcuts. Skip focus and screen readers unless they
  break one, the PR or issue covers them, or a test uses the accessible name.
- **Engine authority.** Check that actions come from the engine's offered
  `LegalAction` values and that the UI reads authoritative gameplay state from
  engine frames. Trace transport and game launch to the runtime, each store
  field to one writer, and each GRE mutation to publication through the
  external store. [Architecture constraints](docs/architecture-constraints.md) ·
  [Engine state](client/src/engine/AGENTS.md)
- **Prompt lifetime.** Verify that controls revalidate the interaction and
  offered choices before acting, unsupported prompts remain visible, and late
  work leaves successor prompts intact. For shared lifetime changes, check
  source, expiry, rejection, and publication tests. [Prompt controls](docs/adr/006-family-owned-prompt-controls.md)
- **Compatibility and persistence.** Check that an open tab with the previous
  page code can still use the new worker. Trace both sides of each changed
  codec or HTTP contract, including the shared Zod schemas. Require a new
  migration for schema changes and preserve applied migrations.
  [HTTP contract](docs/http-contract.md) · [Migrations](docs/database-migrations.md)
- **Privacy.** Check tracking and replay changes against the [analytics rules](docs/analytics.md).
  Flag private data in code, logs, PR text or attachments and visible card art
  in screenshots or videos.
- **Proof.** Flag a key claim if its check would pass with the bug present.
  Verify that a Leyline pin change names its effect in Web and includes a
  check on that pin or discloses the gap.

## Should fix

- Trace repeated rules, state transitions, or controls to their existing
  owner. Flag duplicate implementations, parallel paths left by a migration,
  and symptom fixes that leave the shared owner broken. Check board leaves for
  prop-based inputs and public controls for reuse of `client/src/shared/ui/`.
  [Architecture constraints](docs/architecture-constraints.md) ·
  [Match](client/src/features/match/AGENTS.md)
- Flag a new browser test whose fault a lower layer could show.
  [Test layers](docs/adr/013-prove-claims-at-the-lowest-layer.md)
- Name the regression a missing test would catch. Look for stale case lists,
  lost assertions, missing lifecycle or reverse cases, and order-sensitive
  outcomes checked as unordered contents. Use focused logic tests and live
  browser scenarios for their respective claims. [Browser selectors](docs/e2e-selectors.md)
- Flag unrelated changes that add risk, including incidental submodule pins.
  Check changed UI and copy against their guides. Flag documentation the
  change makes inaccurate. [Design](docs/design.md) · [Terminology](docs/terminology.md)

Review handwritten sources and manifests behind generated output and lockfiles.
Focus on desktop unless the PR targets another viewport. Leave formatting,
lint, type checks, generated CSS types, and server parity to CI.
