/**
 * The picture of a card in the image index the engine worker loads. A token has its own entry under the Forge script
 * that defines it, since tokens can share a name with each other and with a card.
 */
export function cardImage(
  images: Record<string, string[]>,
  { name, tokenScript }: { name: string; tokenScript?: string | null },
): string | null {
  const key = tokenScript ? `token:${tokenScript}` : `0:${name.trim().toLowerCase()}`
  return images[key]?.[0] ?? null
}
