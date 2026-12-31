# Card help

The short explanations ("callouts") in the panel beside a card. One way in: `cardHelp(face, text)` takes a
card face and its rules text and returns the explanations with, where the card prints the same words in
brackets, the position of that reminder. The page then lifts the reminder off the card.

`Cyclonic Rift` prints `Overload {6}{U} (You may cast this spell for ...)`. The player sees
`Overload {6}{U}` on the card and the explanation beside it.

| File                    | Holds                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `CardHelp.kt`           | The way in, and `place`, which finds where a card declares and explains each mechanic |
| `KeywordHelp.kt`        | Keywords a card prints with or without a reminder: Flying, Ward, Kicker               |
| `StandaloneReminder.kt` | Keywords explained only in place of a printed reminder: Cycling, Equip, Saddle        |
| `ActionHelp.kt`         | Goad and Gift, read from the card script's effect                                     |
| `Glossary.kt`           | Rules words explained wherever a card uses them: flying in a sentence, Treasure, mill |
| `ForgeWording.kt`       | Forge's own explanation of a keyword                                                  |

## Rules

- **Every wording lives here, once.** The page (`client/src/shared/cards/card-rules.ts`) knows none. It checks the
  position, merges what a card prints with what it gains during a game, and draws the panel.
- **The script says what a card has; the text says only where.** Costs and numbers come from Forge.
- **A reminder leaves the card only if it equals the explanation, character for character.** If a card words it
  differently, its text stays whole. So a missing wording costs a callout, never a rule.
- **The glossary says what a word means, not what this card has.** So it is true of "loses flying" too. A line whose
  brackets stay on the card gets no glossary: they already explain its words, or change them. During a game the page
  drops the explanation of a keyword the card has lost, but keeps that of a word it only mentions.
- **A bracket that adds a rule stays.** Foretell on `Delayed Blast Fireball` costs {2}, and only its reminder says so.

[ADR 015](../../../../../../../../../docs/adr/015-card-reading-and-cast-choices.md) has the reasons.

## Adding an explanation

A rules word needs one entry in `Glossary.kt`: the term, how cards write it, and its meaning. An explanation with the
card's own cost or number goes in the file for its kind. Add one card that needs it to `CardMechanicHelpTest`.
`StarterDeckReadingTest` reads every card in the Commander starter decks and fails if a new one leaves a keyword's
reminder on the card.
