# 015. Share one card reading model and explain exact cast offers

Status: accepted

## Context

A player should be able to read a card once and recognize it in draft, their
deck, a match and a replay. When an offered cast changes what the spell does,
the player should be able to compare the change and the offered cost.
[#764](https://github.com/delebedev/forge-web/issues/764) shows both failure
modes of mechanic help: Bothersome Quasit keeps its Goad reminder inline but
does not explain Goad separately; Parting Gust displays both its printed
reminder and an unresolved Gift template with the wrong timing.
[#769](https://github.com/delebedev/forge-web/issues/769) covers consistent
reading and cast comparison.

On Web `225bda121`, Leyline `c5a68a8a620` and Forge `32621b6806b`, six of 20
named fixture faces produced different rules bodies through the compact index
and live metadata paths. Nineteen headless cases exercised actual offers and
committed casts: 12 single-optional branches, three Archangel of Wrath
choices, two Storyweave modes and two Eaten Alive payment choices. These are
fixture results, not browser or catalog-wide coverage.

Forge prose is not a reliable cast-preview contract. Before targeting, Burst
Lightning returns the same conditional description for both offers; even
after commitment, Parting Gust describes the delayed return on the promised
branch, and Torch the Tower describes scry on the unbargained branch.
Creature spell descriptions omit the relevant enters triggers and
replacement effects. Describing Cache Grab also advances the game RNG;
copying a spell ability does not isolate its host or game. A description that
looks usable for one spell is not a safe general API.

## Decision

### One reading preview

Reuse `cardRulesPresentation` and `ComposedCardBody` for the reading preview
in draft, deck, match and replay. Keep the original printed rules and their
order, including costs, conditions, modes and linked-face boundaries. Put one
passive mechanic panel beside the card where space permits, or below it in
the same reading region. Use one reachable vertical scroll region at a
readable size. On the desktop board, keep the hover frame at printed size.
Shrink dense rules to 12px, then scroll them inside the frame. Wheel and
keyboard input reach both the rules and any overflow in the surrounding
inspection through one named focus target. The panel has no mechanic buttons or separate disclosure.
Make inspection stable for keyboard and pointer, with focus return; opening
or reading it must not pick a draft card or edit a deck. Existing pick and
edit actions stay available.

Extend `CardProjector.cardPresentation` with sparse, validated, face-local
help. Reuse the compact `BrowserCardIndex`, live `CardMeta` and the embedded
replay card map. The same projection feeds both catalog and worker metadata;
the deck preview does not start Wasm. Each entry carries the mechanic or
action, its parameters and explanation, and, only for a removable reminder,
an exact anchor in that face's printed text. An exact match locates the
span; it does not establish that the span is only a reminder. Validate its
meaning against the contributing keyword or ability before emitting it.
Deduplicate within a face by mechanic and parameters, not by name alone.
Distinguish a Goad action from a rule about goaded creatures, and a Gift on
an instant from one on a permanent.

Remove a reminder only when its exact source and complete, accurate
explanation are present and the panel can be read. Otherwise keep the full
visible wording and omit unverified help. Apply current face, visibility,
grants and explicit removals before applying static help. Missing metadata
is not an ability removal. Never apply a parent's help to a linked face or
fill in hidden or changed objects from the current catalog. If a replay did
not retain its text, say details are unavailable.

The wording has one owner, the projector's
[`cards/help`](../../browser-engine/src/main/kotlin/forge/web/browser/cards/help/README.md)
folder. The page checks only the position: words leave the card when the
explanation stands at its anchor, character for character and up to the end
of the line. Otherwise the full text stays and that explanation is not
shown. This holds for the card index, a live game and a replay alike.
The page first kept its own copy of every accepted wording, to distrust
edited replay files. It was removed: such a file can already change the
rules text itself, help renders as plain text, and each new explanation had
to be written twice.

Keep full ability definitions out of the index. In a deterministic sample
of 531 catalog IDs, 226 had raw help. Adding those unvalidated help rows
inline added 2,616 Brotli bytes to a 40,116-byte compact sample. This is a
shape comparison, not a release budget. Measure whole-release transfer,
decode and time to first readable inspection on cold and warm paths, plus
replay size and compatibility. Start with the existing index and embedded
metadata; do not add a lazy asset or service without a separate decision
based on those measurements.

### Explain the offered choice, not a predicted resolution

1. **Forge owns effect facts.** Use only supported facts that can be read
   without running the game: for example, literal quantities for a fixed
   modifier, an independently identified conditional action, or an
   unambiguous enters trigger or replacement. No generic description or
   amount evaluator, ability clone, simulation, state or RNG probe in the
   production path. Do not infer rules from printed wording or add card-name
   switches. If a fact needs a target, recipient, chosen value or subsequent
   game state, leave it absent.
2. **Leyline binds those facts to the offer.** Freeze them when materializing
   the actual Forge choice. `DeferredCastCostPlanMaterializer` handles
   priority casts; `MatchResolutionCastCostRuntime` builds a separate offer
   for casts during resolution, including free casts. In
   `CastingTimeOptionsBuilder`, add optional, versioned presentation
   parameters to the existing `ForgeText` request row when needed, separate
   from `Cost`. Use the current request, source and exact offered row, with
   the nested choice identity where applicable. Neither `ctoId` nor `grpId`
   alone identifies what an option buys: row IDs repeat, zero can be the
   actual Done offer, and a row's group can name another ability. Do not
   change native requests, option availability, ordering, admission or replies.
3. **Web owns display and keeps existing controls.** Project typed facts in
   the casting prompt family under [ADR 006](006-family-owned-prompt-controls.md).
   Show a small accurate delta beside the offer and its supplied cost, while
   keeping the full substantive rules rather than removing conditional or
   shared clauses. Reuse the offered mode labels and linked faces. A payment
   method is not a different effect: keep the same body and existing payment
   behavior. A fallback mode label is not rules text. Do not synthesize a
   total from printed mana plus a cost label, invent a Done row or add a
   choice of recipient. Unknown, ambiguous, dynamic, multi-payment and
   unproven alternate choices retain full wording and offered labels.
   Replace speculative cast text rewrites with this fallback.
4. **Keep facts within their lifetime.** New, replaced or cancelled requests
   do not inherit the prior delta. A free cast may have printed mana on its
   request but owe only the chosen addition. Neither an offer nor an answer
   is proof of a paid cost or a committed effect. Render historical deltas
   only from valid historical rows through the read-only `PromptDock` path.
   Share presentation, not live `CastSheet` bindings. Absent fields, unknown
   versions or ambiguous source bindings do not affect delivery and do not
   block older clients or replays.

### Implementation slices

1. **Web: reading first.** Reuse the existing preview and help components,
   wire all four reading surfaces through the same presentation, and add
   sparse metadata only where validated. Fix Quasit and Parting Gust, with a
   permanent Gift and ordinary keyword controls. Leave other faces whole
   until proven. The work does not depend on cast metadata.
2. **Forge semantics, Leyline transport, Web comparison.** Begin with
   single optional choices with a genuine Done row and prove more than one
   mechanic. Prioritize fixed damage on Burst Lightning and the damage/scry
   change on Torch the Tower, with their full target restrictions and other
   instructions visible. Add Into the Roil's draw, Goblin Bushwhacker's
   enters trigger, Skyclave Shade's counters and Parting Gust's promised
   effect only as each shape earns proof. Preserve Archangel's full wording:
   the tested request offers black, red or Done, not a combined payment.
   Keep Storyweave and Eaten Alive as mode and payment controls. If Forge
   does not already expose a needed fact through a safe read, bring a
   separately scoped, tested Forge API change for approval or defer that
   family. Do not widen payment, targeting or mechanic behavior to get
   display coverage.

## Acceptance and demos

Follow [ADR 013](013-prove-claims-at-the-lowest-layer.md).

- **Same readable face:** Projector and component tests compare compact,
  live and historical inputs. Check draft, deck, match and replay on desktop
  with Quasit, Parting Gust and a permanent Gift. Show that inspection
  preserves pick/edit and returns focus.
- **Readable and safe fallback:** Test absent or malformed help, no panel,
  linked faces with distinct Ward costs, mixed parentheticals, live grants
  and removals, and hidden or old replay objects. Inspect a crowded card such
  as Ice Cauldron and read both the first and last instructions.
- **Accurate cast differences:** Use genuine request fixtures plus a sibling
  or negative case for each shape. Exercise both branches of Burst and Torch
  through built Wasm; check the next prompt, reply, payment and outcome. For
  Gift coverage, check both branches through the next end step, not just the
  first resolution. Demo Storyweave, Eaten Alive and full wording for
  Archangel.
- **Unchanged replies and lifetime:** Compare submitted messages with and
  without facts. Test repeated row IDs, cancel/reselect, older or unknown
  metadata and replay without executable controls. Exercise cascade/discover
  materialization; a fixture with free Burst must distinguish no added mana
  from the offered four, including after cancellation.

Report inspected faces and genuine offered choices by supported shape,
fallback and reason. Count missing facts, unsupported shapes and unavailable
offers separately; do not count static script matches or fallback as
specialized coverage. Include the release measurements and identify demos
not yet run. This decision establishes no browser outcome by itself.

## Alternatives and consequences

- **Display assembled or stack prose.** This seems cheap, but descriptions
  can omit, repeat or misstate branch effects and have game side effects.
- **Rewrite rules in the browser.** Recognizing keywords or matching
  sentences cannot prove option semantics, target restrictions or payment
  conditions. Individual card fixes would not make the next card safer.
- **Keep all help inline or behind buttons.** Inline is the safe fallback.
  Repeating explanations across a full preview wastes reading space, while
  a second action makes help harder to reach.

The chosen approach keeps one UI and the engine's authority. It adds small
optional data to existing paths and deliberately gives some casts no delta.
New shapes earn coverage independently without changing gameplay or requiring
a new catalog service.
