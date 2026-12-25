/**
 * The picture of a card in the image index the engine worker loads. A token and a card can share a name, so the index
 * keeps the two kinds apart; it lists dungeons as cards.
 */
export function cardImage(
  images: Record<string, string[]>,
  { name, isToken, types }: { name: string; isToken?: boolean; types?: string },
): string | null {
  const kind = isToken && types !== 'Dungeon' ? 1 : 0
  const key = name
    .replace(/ Token$/, '')
    .trim()
    .toLowerCase()
  return images[`${kind}:${key}`]?.[0] ?? null
}
