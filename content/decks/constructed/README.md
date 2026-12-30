# Constructed challenge decks

These 60-card decks are available to either seat in the Constructed picker.
Each started as a publicly published tournament main deck. The events span
different formats and years; the decks play under Forge Web's Constructed rules,
not the ban lists of their source formats. No sideboards are bundled.

`sources.json` records the public deck, event date, import date and SHA-256.
`adaptations.json` records card substitutions, if any. The source-main hash is
over the normalized `count Name` lines with LF line endings and a final newline;
the bundled hash is over the exact bytes of the packaged list.

The card lists load only when opening a Constructed picker. New players still see
the Pauper starters first. A random opponent uses the starter pool against a
starter and the challenge pool otherwise. It skips the last built-in opponent
when picking a new game from setup. Play Again is a rematch against the same deck.
