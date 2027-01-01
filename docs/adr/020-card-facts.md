# 020. Keep a card fact with its source

Status: accepted

## Context

Forge knows what a card is called right now, why a cast is offered and which cards a
commander allows. The page sometimes shows something else.
[#853](https://github.com/delebedev/forge-web/issues/853) collects the cases. They fail in
two places.

**The page has the fact and mixes or flattens it.**

- `cardViewForAction` combines the rules text of the offered face with the type line and
  power and toughness of the face the object shows
  ([#578](https://github.com/delebedev/forge-web/issues/578)).
- A renamed permanent carries its new title in the object's `name`. The page takes the name
  from the printed card ([#780](https://github.com/delebedev/forge-web/issues/780)).
- A cast's reason and price are written into one label. `offerOf` and `actionCostSuffix`
  then search that label for them. A granted flashback becomes "Alt cost", and casts that two
  permanents allow read the same ([#747](https://github.com/delebedev/forge-web/issues/747)).

**The fact never leaves the engine.** The card index has no colors or color identity, so Add
cards derives them from mana symbols
([#729](https://github.com/delebedev/forge-web/issues/729)). Compared with Forge over the
whole catalog (Web `4a7d1aef6`, Leyline `2f597f6b576`, Forge `a0c9d4a4d2d`):

- The derived identity is wrong for 49 of 33,939 cards.
- Of 3,983 commanders, 91 get no color filter and 21 get a wrong one.
- Commanders whose own rule admits cards outside their identity lose those cards. Daxiver,
  Izzet Electromancer loses 4,418.

## Decision

1. **One owner.** Forge owns game and deck facts, Leyline binds them to an object or an
   offer, and the page owns wording. The page does not work a fact out from card text.
2. **Whole values.** Choose the source first, such as a face or an offer, then take every
   related field from it.
3. **Unknown is not empty.** Colorless is a known value. A missing color is not. When a fact
   is missing, show less or use the neutral wording. Never fill the gap with a guess.
4. **Wording last.** Carry structured facts through to the view and format them at display time.
   Keep complete labels when the producer supplies only text. Never recover a price, reason,
   face, permission or identity from that wording. Card faces may lay out their own rules text
   for reading.

Definitions supply printed facts keyed by face and ability ID. An engine request supplies
the current choices, fee and payment options. The page can group and label those choices
while keeping every offered action and source reachable.

### Cards in a match

`gre-card-view.ts` decides which face the view describes. When that is the face the object
shows, live characteristics win over printed ones. When an offer describes another face, the
name, type line, colors, power and toughness, rules and artwork all come from that face.
Compare with the definition the object shows, which a copy effect can change, and not with
`object.grpId` alone.

`object.name` is a title ID, and ordinary cards send it too. A permanent is renamed when that
title is not the `titleId` of the definition it shows. A missing or zero title is not a rename,
and neither is the title of a Room, which names its open door. The page keeps `titleId` in its
card metadata for this comparison. One lookup resolves the name for the board, the inspector and
every prompt that names the object. Rules, artwork and keywords stay those of the permanent.
When either title is unknown, the printed name stays.

The card reader follows the catalog's face links directly: a whole Room has subtype `Room`
and links both doors in order, while each half links only its sibling.

### Ways to cast

`LegalAction` carries the reason for an alternative cast and its mana cost as separate
fields. The reason comes from the first of these that applies:

| Evidence                                                                                                      | Shown                                        |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| The offered ID is a known keyword's own ID, or its ability row names one                                      | The keyword                                  |
| A `DynamicAbility` row for this card and this ability ID                                                      | The keyword of its `base_grpid`              |
| The offer names another object, or the visible cards in play that print the offered ability all have one name | That card's name and the text of the ability |
| Only the ability's text is known                                                                              | The text                                     |
| None of these                                                                                                 | The generic alternative-cost wording         |

Several keywords can share an ID: every face-down cast from hand sends 307, whether the card has
Morph, Megamorph or Disguise. The offered card's own keywords then decide, as in
`castKeywordName` today. If they do not settle it, use the generic wording.

An empty mana cost alone does not mean free. A price other than mana, such as life or a
discarded card, is stated by the text of the granting ability until Forge supplies it as a
fact. Action identity, order, keys and replies do not change.

`actionLabel` and the cast chooser format these fields. `offerOf`, `actionCostSuffix`,
`actionLabelWithFace` and the color choice in `ManaAbilities` stop reading labels.

### Commander colors

The index build asks Forge and adds:

- the color identity of every card and the colors of every face;
- for a commander, the cards outside its identity that Forge accepts in a deck of only the
  two. This covers printed deck rules and the basic lands of a colorless commander.

Add cards offers a card when its identity fits the commanders or it is on either commander's
list. For The Prismatic Piper, Faceless One and Clara Oswald the answer depends on the rest of
the deck, so the build marks them and Add cards does not narrow by color.

Beside a lone commander it also offers every card `canPair` accepts as the second one, whatever its colors.

This is a filter. It may show a card that the finished deck cannot hold, but must not hide one
that Forge would accept. Forge still checks the deck. `colorIdentity` and `identityHint` go.
A missing field turns color narrowing off.

### Payment offers and their labels

Reviewing [#1118](https://github.com/delebedev/forge-web/pull/1118) exposed two different
problems with mana choices.

**The page loses a choice it already has.** Two Forests each carry Utopia Sprawl. One
Sprawl names blue and the other red. Grouping the Forests by button text, ability ID and
attachment names loses a source ([#1120](https://github.com/delebedev/forge-web/issues/1120)).
At `059cbbacb` the casting list keeps both. The optional payment list groups them, then
hides the only group because it assumes Pay will make the same choice.

Keep each offered source reachable in casting, attack and optional payments. A compact group
can expand to the individual permanents. Highlight the one being spent. Keep the default Pay
shortcut separate from choosing a particular source. A single visible row does not establish
that automatic payment will make the same choice.

The [payment family](../../client/src/engine/runtime/prompts/payment.ts) owns the binding
to the current request, original action and selected mana option. A single permanent can
offer both `MakePayment` and `ActivateMana`. For Sol Ring, helping with improvise pays one
generic while activating it makes two colorless. Web can show that difference from the
offered mana options. It must receive both actions before it can offer both paths.

**The offer lacks a fact the player needs.** Heart of Ramos has two abilities with the same
effect. In separate runs from the same position, one left Heart tapped and the other put it
in the graveyard. Both returned to priority. The engine sent distinct ability IDs with identical
effect text. Matching the effect to a line of printed rules cannot recover which cost belongs
to which ID ([#1119](https://github.com/delebedev/forge-web/issues/1119)). Neutral wording
avoids a false promise but still leaves the player guessing between these two actions.

#### What Web can simplify on its own

| Existing text read | Fallback when the producer lacks a structured fact |
| --- | --- |
| Attachment warnings inferred from rules text | Show the engine’s attachment link and allow inspection of its text. |
| `distributedUnit` derives a damage or counter label from the effect | Read the unit from the prompt when supplied, otherwise say “amount”. |

Cast comparisons and payment choices preserve the full supplied option label and its ID when
the request supplies only text. This includes additional-cost options whose descriptions mix
the effect and the cost. The labels can be longer, and their wording does not bind the reply.
The next prompt uses its own message.

#### Where an activation gets its label

Start with the **ability definition**. The [GRE schema](../../client/src/engine/generated/gre.ts)
defines `Action.costs`, `TapSelf` and `SacSelf`. A mana offer can omit the costs at priority
and during payment. Arena can identify an ability by `abilityGrpId` and look up a complete
description, including the cost. That explains how the information can be available. The
schema alone says nothing about which words Arena puts on a button.

Our Forge catalog often keeps only `SpellDescription`, the effect. For Heart both entries
say “Add {R}.” Forge can also describe the activation as “{T}: Add {R}.” or “Sacrifice
Heart of Ramos: Add {R}.” The ID already tells us which entry to use. Adding a cost list to
each GRE action for this label would repeat a fact we can supply once.

**Prototype.** With Web `059cbbacb`, Leyline `74d8eb490` and Forge `f87256034`, build the
scripted activations on the JVM with Forge's `AbilityFactory`. Join them by ID to the reopened
catalog's ability text. Of 2,838 mana rows, 370 token entries tied to a particular creator
had no matching text in this lookup. The remaining **2,468** include token scripts and
granted abilities. The counts measure catalog coverage. Intrinsic basic land abilities and
abilities created only during play are outside this count.

| Display data added to the catalog | Rows | Extra bytes, Brotli quality 6 |
| --- | ---: | ---: |
| Full Forge mana descriptions | 2,468 | 17,863 |
| Printed non-mana cost only, for common costs | 2,298 | 7,350 |

For the smaller version, take a copy of Forge's cost and remove its mana part before
formatting. Accept only combinations of tapping the source, sacrificing it, paying life,
discarding and paying mana, with no custom or alternate cost. Another 29 rows cost only
mana. Together these cover **2,327 of 2,468** rows (94%). This includes all 203 rows that
sacrifice the source. The 141 others include all 31 that require a sacrifice without
specifying the source. Keep the effect, output and fee available. Use neutral wording for
any missing cost. Forge's full wording needs review too. It can show `Creature.Other` or
repeat “untapped” on Relic of Legends.

Six faces repeat a mana effect within their own abilities. The smaller version distinguishes
all five Ramos pairs. Relic's second ability taps a legendary creature and still needs a
better label. With synthetic offers in either order, the Web priority and payment controls
distinguished Heart's two costs and the payment replies kept their original actions.
The two Forests in [#1120](https://github.com/delebedev/forge-web/issues/1120) still
collapsed. That fix belongs in the page's grouping of permanents.

**Implementation.** Leyline keeps optional display fields in the ability definition.
[Web projects them with the card metadata](../../browser-engine/src/main/kotlin/forge/web/browser/cards/CardProjector.kt)
and joins them to the engine's offers by ability ID. The original effect text remains available.
The browser can display a mana activation's source tap and supported printed non-mana cost,
including on a granted ability. A known intrinsic mana ability ID describes a tap even when
its source gains a basic land type in play. Unknown costs use neutral wording. No extra GRE field or
catalog download is needed for these labels.

- **Loyalty.** Carry the printed cost and the shown face's ordered list of loyalty IDs. Compare
  those rows by ID with the current offers, including generic unavailable rows for unoffered
  abilities. A printed cost cannot explain why an activation is unavailable or say what it
  will spend now. Show any additional mana fee from the offer separately.
- **Dungeon rooms.** Use Forge's room name for the choice and the dungeon marker. An older
  definition can supply the full text in place of a name.
- **Keywords.** Use a cost-free title when the definition provides one, and add the current
  offer's mana fee. The choice still shows the supplied ability description in the card
  rules. When the title is unknown, retain the supplied words in the label.
- **Fabricate.** Use the amount from Forge's printed or granted keyword declaration. Keep
  the explicit counters and Servos labels until the request supplies its outcomes. Without
  an amount, use the generic optional-action labels.
- **Modes.** Use the mode's supplied effect and title. Use the live mode cost for a surcharge.
  Preserve whole labels when more detailed fields are missing. Punctuation in a label carries
  no information about the mode, its price, or whether it can be selected.

Use `Action.manaCost` for the current activation fee, `manaPaymentOptions` for predicted
output and `PayCostsReq.manaCost` for the amount still owed. If the engine needs to say what
an activation will actually spend after a change in play, its live offer or prompt owns that
answer. Preserve the original offer and response binding throughout.

The mana chooser can suppress a redundant visible color name when the effect already
renders the matching glyph and every offer has that single output. The accessible name
keeps the color. Comparing rendered symbols here only formats the label. The output
still comes from the offer.

Whether **Done** can pay the remainder is a separate question. In a convoke payment,
Forge can pay with a source the manual prompt cannot offer. Both that case and a shortfall
can have no auto-tap solution. If the page needs to promise success, expose Forge's answer
for this request. A list of activation costs cannot answer that question.

#### Checks for a change

- Change or omit the card wording and reverse the offer order. Check the actual tabletop
  controls and their replies. Both Forests must remain selectable by instance, and both
  roles of Sol Ring must retain their action and mana option.
- For an engine change, play each Heart ability from the same position. Check its cost
  before choosing, then the permanent's zone, tapped state and next decision. Include
  Treasure and a mana ability with an adjusted fee as controls.
- Check a paying guest as well as the host and solo player. A test that calls the binding
  directly cannot show whether the player could find the button.

### Exceptions

`canPair` keeps reading card text. It agrees with Forge on all 3,252 legal pairs and allows
no others. A check over the whole catalog must fail when they diverge. If that check needs a
special case, export the partners instead.

Two earlier fixes show how to remove a read. Keep a cast's reason and price separate
when building its label ([#855](https://github.com/delebedev/forge-web/issues/855)).
Take the current mana fee from the action's `manaCost` in `manaCandidates`
([#888](https://github.com/delebedev/forge-web/issues/888)).

Do not add new reads of any kind.

### Stored data

Message, metadata and index fields stay flat, and new ones are optional. An open tab with the
previous page code ignores them. Saved games, replays and friends' tables without them use the
fallbacks above.

## Alternatives

- **Fix the four bugs only.** Fastest, but prices and reasons would still be read from labels,
  so new wording could break them again.
- **One card model for the match, decks, draft and replay.** This would change stored metadata
  and its multiplayer and replay readers, and delay the fixes. The faults do not need it.
- **Send finished sentences from the engine.** Each wording change would need an engine
  release, and the page could not lay out the price separately.
- **Ask the engine while a deck is edited.** Exact, but it would start Wasm on a page that does
  not need it.
- **Read Forge's deck rules on the page.** This moves Forge's card filters into a second
  implementation.

## Consequences

Match cards and cast reasons need only the page and can ship separately. Commander colors need
an engine release.

Exact colors and the commander lists add about 36 KB to an index of 1.2 MB, both
Brotli-compressed, in a compact column layout. Repeating the fields on each card costs more
than twice as much for colors alone. Measure the index and the time to the first search result
before and after.

The rules above are proven at the [lowest layer](013-prove-claims-at-the-lowest-layer.md) that
shows them: projection tests for faces, names and reasons, and a comparison with Forge over the
whole catalog for identity, commander lists and pairs.

This extends [ADR 019](019-card-artwork.md) from artwork to the other facts of a card. It
supplies facts to [cast comparisons](015-card-reading-and-cast-choices.md) and does not change
the layout of the chooser.
