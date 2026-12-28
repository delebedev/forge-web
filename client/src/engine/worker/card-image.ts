export type CardImages = Record<
  string,
  [normal: string | null, back: string | null, artist?: string | null, backArtist?: string | null]
>

export function artwork(row: CardImages[string] | undefined, back = false) {
  const [normal, reverse, artist, backArtist] = row ?? []
  return back && reverse
    ? { imageUrl: reverse, artist: backArtist ?? undefined }
    : { imageUrl: normal ?? null, artist: artist ?? undefined }
}

/** Token scripts distinguish printings that share a name. */
export function cardImage(
  images: CardImages,
  { name, tokenScript }: { name: string; tokenScript?: string | null },
) {
  if (tokenScript) {
    return artwork(images[`token:${tokenScript}`])
  }
  // Supplemental cards such as emblems can have only a token printing.
  const title = name.trim().toLowerCase()
  return artwork(images[`0:${title}`] ?? images[`1:${title}`])
}
