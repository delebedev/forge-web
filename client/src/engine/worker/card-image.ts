export type CardImages = Record<string, [string | null, string | null]>

/** Image and credit pairs use the same lookup key and face position. */
export function artwork(images: CardImages, key: string, back = false) {
  const row = images[key]
  const face = back && row?.[1] ? 1 : 0
  return {
    imageUrl: row?.[face] ?? null,
    artist: images[`artist:${key}`]?.[face] ?? undefined,
  }
}

/** Token scripts distinguish printings that share a name. */
export function cardImage(
  images: CardImages,
  { name, tokenScript }: { name: string; tokenScript?: string | null },
) {
  if (tokenScript) {
    return artwork(images, `token:${tokenScript}`)
  }
  // Supplemental cards such as emblems can have only a token printing.
  const title = name.trim().toLowerCase()
  return artwork(images, images[`0:${title}`] ? `0:${title}` : `1:${title}`)
}
