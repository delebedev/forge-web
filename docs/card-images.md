# Card images

Artwork is resolved locally. The product server and the browser engine both read
the name index. The browser also loads the available printings. Neither asks
`api.scryfall.com` at request time. Image bytes themselves still load from
`cards.scryfall.io` — this is not an offline image bundle.

## What the index is

`content/card-images.sqlite` holds one row per artwork
identity:

- `card_images(lookup_name, is_token, normal_url, back_url, artist, back_artist)` — the primary key
  is the lower-cased card name plus the token flag, so a card and a token that
  share a name keep separate artwork. `back_url` is set only for the front face
  of a two-faced card.
- `token_images(script, normal_url, artist)` — the picture of each Forge token script.
  Many tokens share a name, so the script decides: among the tokens printed
  under its name, the index takes the one closest in types, then colour and
  size, then rules. A token printed only as a card, such as a dungeon, takes
  the picture of the card, if both have the same card type. `normal_url` is null for a token that was never printed;
  the board then shows its name.
- `metadata(key, value)` — `schema_version`, the Scryfall bulk file's
  `source_uri` and `source_updated_at`, and `generated_at`.

Credits follow the selected image URL. A face with its own image uses its own
artist. Faces sharing an image use the printing's credit. A missing credit
leaves the composed card footer blank.

Scryfall's newest printing of a name wins. Face names are indexed alongside the
combined `Front // Back` name, and a card whose top-level `image_uris` is absent
gets a combined-name row pointing at its first face.

## Imported editions

The browser accepts `1 Sol Ring (CMM) 410`. The first valid set and collector
number for a name apply across that deck's sections. The collector number
stays a string. A missing number, unknown set or different card keeps the
name index's default. Deck rows save the optional `printing` pair. Neither
a catalog slot nor a game ID belongs in a saved deck.

`content/card-printings.json.gz` holds the non-token entries with artwork from
Scryfall Default Cards. The browser build adds `p:SET:number` keys to the image
map. Each value is a pair so older pages still read the map. The first field
is the full card name, prefixed with `split:` for cards that require the full split name at import. The second packs the release slot, Scryfall UUID, front
artist and optional back artist with pipes. The back field is present only for
a separate image. The worker reconstructs the two CDN paths from the UUID.
Existing name and token entries still contain full URLs.

Keep the checked-in file in place when refreshing. Its key order fixes the slots of saved games. New printings append and removed entries leave a vacant slot.

Refresh this file alongside the name index when new printings appear.
Use the gzip-compressed JSON Lines file from the `jsonl_download_uri` in
[Scryfall Default Cards](https://api.scryfall.com/bulk-data/default-cards).

```sh
python3 content/tools/build-printings.py /path/default-cards-20261229220647.jsonl.gz
bun run browser:assets
```

## Where it is used

- **Product server:** `CardImageIndex` in `server/card-images.ts`
  loads the bundled file and resolves a name plus token flag to `normal` or
  `back` artwork. A lookup that misses under the caller's token flag falls back
  to the same name under the other flag; the flag is a hint, not a reason to
  hide artwork the name has. `findArtwork` also borrows the original
  illustration for Arena's `A-` rebalanced names, which Scryfall does not
  publish; only the artwork is borrowed, and the rebalanced face keeps its own
  name, mana cost and rules.
- **Browser engine:** `browser-engine/tools/build-browser-catalog.py` projects the same
  database into `card-images.json.gz` during `bun run browser:assets` (released
  brotli-encoded as `card-images.json.br`), adds the
  same `A-` aliases and `artist:` entries with matching front/back pairs, and the browser release manifest hashes the result. The
  worker verifies and loads it at initialization, then fills each card's
  `imageUrl` from the local map: a token's by its script, a card's by its name.
  Forge card identity and rules metadata remain authoritative — image lookup
  never substitutes a different gameplay card.

- **Product UI:** card surfaces outside gameplay load `card-images.json.br`
  with the static card index (`card-index.json.br`, built by the
  `browser-engine` `cardIndex` task) and verify both against the release
  manifest. Once loaded, `scryfallUrl` resolves artwork from this map; a surface
  that renders before the index loads still uses the server image route.

A missing identity yields no URL and never falls back to the Scryfall API. A
missing or mismatched release asset fails browser engine initialization like
any other engine asset.

## When to refresh

Refresh the index when:

- a set releases and its cards show no artwork,
- Forge adds a token script: `bun run browser:assets`, and so CI, fails and
  names the scripts the index has not looked for, or
- a card was added to the catalog after the index's `source_updated_at`.

The index is built from Scryfall's public `oracle-cards` bulk file, so a card
that Scryfall has not published yet cannot be indexed until it does.

## Refresh command

```bash
bun run cards:index
bun run browser:assets
```

The refresh prints the token scripts that have no picture. That list is
information, not a fault.

`bun run cards:index` downloads the current Oracle bulk file, streams it, and
rewrites `content/card-images.sqlite` atomically. To reuse an
already-downloaded file instead of downloading again, pass `--input` with a
`.jsonl.gz` bulk file or a JSON array of Oracle cards, plus the export's own
publication date:

```bash
bun content/tools/build-card-image-index.ts --input /path/oracle-cards-20261122220157.jsonl.gz \
  --source-updated-at 2026-11-22T22:01:57.207+00:00
```

A local copy's mtime says when the file was written, not when Scryfall published
it, so `--source-updated-at` is required with `--input`, and it must be an ISO
8601 date. Take it from the input export itself: the bulk filename embeds its
publication time (`oracle-cards-20261122220157.jsonl.gz`). Use
`api.scryfall.com/bulk-data/oracle-cards` (`updated_at`) only when its
`jsonl_download_uri` is the file you passed; that endpoint always describes the
current export, so an older local copy would otherwise be dated later than its
data. `--source-uri` records the Scryfall download URI when it differs from the
local path.

`bun run browser:assets` then rebuilds the browser catalog, image map and
release manifest from the new file.

## Verifying a refresh

```bash
bun test ./content/tools/
sqlite3 content/card-images.sqlite \
  "select count(*) from card_images; select * from metadata;"
```

Sanity bounds: the file stays around 6 MB, a set release adds a few hundred
rows, and a five-fold jump means the generator indexed something it should not
have. `source_uri` must name the bulk file that was read, and
`source_updated_at` must move forward. Then load a Browser (Local) match and
confirm the new cards render decoded artwork with no `/api/public/cards/image`
or `api.scryfall.com` requests; a rebalanced card renders its original
illustration beside rebalanced face copy, and a missing identity stays playable
without an image.
