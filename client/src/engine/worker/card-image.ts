/**
 * The picture of a card in the image index the engine worker loads. A token has its own entry under the Forge script
 * that defines it, since tokens can share a name with each other and with a card.
 */
export function cardImage(
  images: Record<string, string[]>,
  { name, tokenScript }: { name: string; tokenScript?: string | null },
): string | null {
  if (tokenScript) {
    return images[`token:${tokenScript}`]?.[0] ?? null
  }
  // Supplemental cards such as emblems can have only a token printing.
  const title = name.trim().toLowerCase()
  return images[`0:${title}`]?.[0] ?? images[`1:${title}`]?.[0] ?? null
}
