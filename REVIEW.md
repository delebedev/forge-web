# Review guide

Read the PR and any linked issue. Match completed **Done when** items to the
[PR evidence](CONTRIBUTING.md#pr-evidence). Check that it covers the reviewed
revision and discloses gaps.

Follow the [owner guides](AGENTS.md#where-to-work). Read the changed files,
their callers, both sides of any shared contract and the relevant tests.

Report only problems the change introduces or exposes. Name what goes wrong
today: the command, input, card or flow and the wrong result. A reachable
failure counts even if nobody has hit it yet. 'Could drift', 'may mislead' and
'could also assert' alone are not findings. Give one finding per cause with a
file and line and the smallest fix. If you find none, say so.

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
  For a wrong, unclear or missing gameplay question or offer, look for three
  PR lines: contract, we send, page shows. Flag labels or controls that leave
  the request out of contract. For an invented request, the PR must say the
  contract has no request for that kind of decision.
- **Prompt lifetime.** Verify that controls revalidate the interaction and
  offered choices before acting, unsupported prompts remain visible, and late
  work leaves successor prompts intact. For shared lifetime changes, check
  source, expiry, rejection, and publication tests. [Prompt controls](docs/adr/006-family-owned-prompt-controls.md)
- **Compatibility and persistence.** Follow [Cutovers](AGENTS.md#setup). A wrong
  or stale label, heading, or similar minor, temporary issue in a game, tab, or
  table still on the previous version is not a finding. Do not ask for version
  checks or compatibility code for it.
  Block on a lost or broken game, a lost save, a wrong move sent for a player,
  or an open tab the new worker cannot serve. Trace both sides of each changed
  codec or HTTP contract, including shared Zod schemas, and block on breaks.
  Require a new migration for schema changes and preserve applied migrations.
  Suggest the smallest fix: use a clean cutover if it suffices; don't ask for a
  new capability across layers if a simpler fix exists.
  [HTTP contract](docs/http-contract.md) · [Migrations](docs/database-migrations.md)
- **Privacy.** Check tracking, logging and replay changes against [where a signal goes](docs/signals.md)
  and the [observability rules](client/src/shared/observability/AGENTS.md).
  Flag private data in code, logs, PR text or attachments and visible card art
  in screenshots or videos.
- **Proof.** Flag a key claim if its check would pass with the bug present.
  Verify that a Leyline pin change names its effect in Web and includes a
  check on that pin or discloses the gap.

## Should fix

- Flag copies that already give different answers, symptom fixes that leave the
  shared owner broken, client and server duplication that breaks a boundary, and
  orphaned code as one finding. [Architecture constraints](docs/architecture-constraints.md) ·
  [Match](client/src/features/match/AGENTS.md)
- Flag a new browser test whose fault a lower layer could show.
  [Test layers](docs/adr/013-prove-claims-at-the-lowest-layer.md)
- Flag a changed player path no check runs, or a concrete uncovered risk of a
  game ending, a leak, lost work or a lost choice.
- Flag a wrong `Closes` and player-visible changes the description omits. Claims
  wider than their proof are one finding: ask to narrow them, unless a gap above
  is what is missing.
- Flag incidental submodule pins, harmful false instructions and broken protocol
  statements. Check UI and copy against their guides. Ask for no test, claim or
  picture of [changed wording](CONTRIBUTING.md#pr-evidence).
  [Design](docs/design.md) · [Terminology](docs/terminology.md)

Review handwritten sources and manifests behind generated output and lockfiles.
Focus on desktop unless the PR targets another viewport. Leave formatting,
lint, type checks, generated CSS types, and server parity to CI.
