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
4. **Wording last.** Format a sentence where it is displayed. Layout may split a text, but no
   price, reason, face or permission is read back out of one.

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

### Exceptions

- `canPair` keeps reading card text. It agrees with Forge on all 3,252 legal pairs and allows
  no others. A check over the whole catalog must fail when they diverge. If that check needs a
  special case, export the partners instead.
- Some code reads rules text or option text because the value is sent nowhere else. None of it
  decides what is legal. It stays until the engine sends the value as a field:
  - costs: whether a mana ability taps its source (`tapForMana`, `manaCandidates`), the cost
    after a dash in `spellVersions`, "Additional cost" in `CastSheet`, and the loyalty costs in
    `casting.tsx`;
  - whether a keyword ability's words already end in its cost (`endsInCost`);
  - effects: the number in `fabricatePresentation`, the room name in `dungeonRoomName` and the
    "can't attack" marker in `modifier`.

Two kinds of reads are not exceptions and go:

- labels that the page built itself, with
  [#855](https://github.com/delebedev/forge-web/issues/855);
- the mana price in `manaCandidates`, with
  [#888](https://github.com/delebedev/forge-web/issues/888). The action's `manaCost` has the
  current one.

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
