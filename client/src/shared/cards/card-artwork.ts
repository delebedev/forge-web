/** Saved games and multiplayer messages carry these fields directly on card metadata. */
export type ArtworkFields = { imageUrl?: string | null; artist?: string }

/** Fallbacks select a whole illustration. A credit cannot stand alone. */
export type CardArtwork = Readonly<ArtworkFields & { imageUrl: string }>

type RawArtwork = { [K in keyof ArtworkFields]?: unknown }

/** Explicitly clear stale fields when replacing a printing in saved metadata. */
export function artworkFields(fields?: RawArtwork) {
  const imageUrl = typeof fields?.imageUrl === 'string' && fields.imageUrl ? fields.imageUrl : null
  return {
    imageUrl,
    artist: imageUrl && typeof fields?.artist === 'string' ? fields.artist : undefined,
  }
}

export function artworkFrom(fields?: RawArtwork): CardArtwork | undefined {
  const { imageUrl, artist } = artworkFields(fields)
  return imageUrl ? { imageUrl, artist } : undefined
}

export type CardImages = Record<string, [string | null, string | null]>

function indexedArtwork(images: CardImages, key: string, back = false): CardArtwork | undefined {
  const row = images[key]
  const face = back && row?.[1] ? 1 : 0
  return artworkFrom({ imageUrl: row?.[face], artist: images[`artist:${key}`]?.[face] })
}

function namedArtwork(images: CardImages, title: string, token: boolean, back = false) {
  const preferred = `${token ? 1 : 0}:${title}`
  const fallback = `${token ? 0 : 1}:${title}`
  return indexedArtwork(images, images[preferred] ? preferred : fallback, back)
}

/** Full prints must match the rules. Rebalanced cards have no print of their own. */
export function catalogArtwork(images: CardImages, name: string, back = false) {
  if (name.startsWith('A-')) {
    return undefined
  }
  return namedArtwork(
    images,
    name
      .replace(/ Token$/, '')
      .trim()
      .toLowerCase(),
    name.endsWith(' Token'),
    back,
  )
}

/** Composed engine faces can borrow rebalanced art. A script identifies one exact token. */
export function cardImage(
  images: CardImages,
  { name, tokenScript }: { name: string; tokenScript?: string | null },
) {
  const artwork = tokenScript
    ? indexedArtwork(images, `token:${tokenScript}`)
    : namedArtwork(images, name.trim().toLowerCase(), false)
  return artworkFields(artwork)
}
