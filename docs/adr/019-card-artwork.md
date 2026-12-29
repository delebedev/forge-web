# 019. Select a card illustration and its credit together

Status: accepted

## Context

Adding illustrator credits in [#846](https://github.com/delebedev/forge-web/pull/846)
required each card projection to copy a URL and an artist. A cast can show
another face, an ability can borrow its source's picture, and a replay can
replace a legacy image link. Selecting those fields independently can credit
the wrong printing.

## Decision

[Card artwork](../../client/src/shared/cards/card-artwork.ts) owns the image
index keys, face selection and conversion between flat metadata and an
optional, immutable artwork value. A view selects that value as a whole.
Only the renderer reads the credit. A missing illustration has no credit.

The catalog can use a token name hint and request the reverse of a full
print. The engine uses an exact token script when it has one and can borrow
the original illustration for rebalanced rules. Both select the credit from
the same row and face as the picture.

## Alternatives and consequences

Keeping separate view fields would leave every fallback responsible for
matching them. Nesting artwork in stored metadata too would change the
messages read by existing multiplayer clients and saved games. Keep their
flat fields and the [image index](../card-images.md) format stable.

New illustration metadata needs an importer, a decoder and a consumer.
Intermediate card views pass the same value through. URL-only surfaces
such as seat portraits can still read just the image.
