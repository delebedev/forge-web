# 014. Prepare Limited decks at a private table

Status: Proposed. Extends [invite-only tables](010-invite-only-tables.md).

## Context

Two friends want to play the decks they built, including decks from different
sets. One may already have a list while the other still needs to open packs.
The table owns the invite and the connection. Sending the host to another
page would start the table's 60-second disconnect timer.

## Decision

As a first step, give each player independent deck preparation at the same
two-person table. The player chooses a saved Draft or Sealed deck, imports
a list, opens a Sealed pool or drafts against seven bots. Say that drafts
are separate where players choose how to get a deck.

Keep the table session mounted. Each browser runs its own preparation in
Forge. A temporary pool belongs to the current choice and never writes a
solo run. The builder returns a deck to the seat through the same selection
path as an imported list. Returning to the lobby with a deck keeps the
main deck and sideboard together.

Use **Limited** in the interface. The table sends `draft` to the host worker
for both kinds of pool because Forge's Draft rules support their deck sizes
and duplicate cards. Require at least 40 cards in the main deck. The host
starts the game once the guest is ready. The relay owns seats, submitted
decks and readiness as in ADR 010. It receives no packs or picks.

## Alternatives and consequences

- A shared draft would let friends pass packs to each other. It needs an
  authority for pack order, concurrent picks and recovery. It can supply the
  same deck choice later.
- Sending players through solo play would reuse its persistence, but opening
  the same sets could resume an unrelated run. Temporary preparation lets a
  player try the same sets without changing their saved deck or record.
  Leaving preparation loses unfinished work.
- Allowing pasted lists makes external drafts playable. Friends trust one
  another about which cards they opened. The table checks the submitted decks
  without requiring evidence of a common pool.
