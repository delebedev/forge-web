# Add a draft guide

Copy [RAV.json](RAV.json) into this folder under the uppercase set code from the draft picker, for example `MIR.json` for Mirage. The filename is the key. The catalog discovers it automatically.

- **description** - Give one or two sentences of advice for the first pack.
- **mechanics** - List the set’s main mechanics. Players can search for these names.
- **archetypes** - List the decks the set supports in display order. Use two or three distinct letters from `WUBRG` for each `pair`. Use each color combination once. Give the deck a short name, a concrete drafting tip and one or two signposts with exact card names from the set.

One archetype from [NEO.json](NEO.json) shows the intended level of detail.

```json
{
  "pair": "UB",
  "name": "Ninjas",
  "strategy": "Get through with a cheap flier, then use ninjutsu to return a creature worth replaying.",
  "signposts": ["Silver-Fur Master", "Moon-Circuit Hacker"]
}
```

From the project root, run `bun run draft:check` to check the files, set codes, color groups and signposts against Forge. Review the advice yourself. To preview the guide, run `bun run browser:assets` and open the set in Draft.

## Optional background

Add an original wide WebP to [the art folder](../../client/src/features/limited/art) with the same uppercase code, such as `MIR.webp`. Aim for 1920 × 640. Keep the subject near the right third and leave room for text on the left. The banner crops to fit the screen.

Sets with both a guide and their own art join the daily rotation for new players. Other sets use `fallback.webp` when they have no artwork. Vite fingerprints the files so replacing one changes its URL.
