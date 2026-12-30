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
  {
    name,
    tokenScript,
    setCode,
    collectorNumber,
  }: {
    name: string
    tokenScript?: string | null
    setCode?: string | null
    collectorNumber?: string | null
  },
) {
  if (!tokenScript && setCode && collectorNumber) {
    const selected = printedFace(images, name, setCode, collectorNumber, false, true)
    if (selected) {
      return selected.artwork
    }
  }
  const artwork = tokenScript
    ? indexedArtwork(images, `token:${tokenScript}`)
    : namedArtwork(images, name.trim().toLowerCase(), false)
  return artworkFields(artwork)
}

/** Release-local slot and the art of one Scryfall printing. Only the parent can select it. */
export function printedFace(
  images: CardImages,
  name: string,
  setCode: string,
  number: string,
  back = false,
  linked = false,
) {
  const [label, data] = images[`p:${setCode}:${number}`] ?? []
  if (!label || !data) {
    return undefined
  }
  const split = label.startsWith('split:')
  const title = split ? label.slice(6) : label
  if (split && !linked && title !== name) {
    return undefined
  }
  const [front, reverse] = title.split(' // ')
  const other = linked && reverse === name && front !== name
  if (title !== name && front !== name && !other) {
    return undefined
  }
  const [slot, id, artist, backArtist] = data.split('|')
  if (!id) {
    return undefined
  }
  const side = (back || other) && backArtist !== undefined ? 'back' : 'front'
  const imageUrl = `https://cards.scryfall.io/normal/${side}/${id[0]}/${id[1]}/${id}.jpg`
  return {
    slot: Number(slot),
    artwork: { imageUrl, artist: (side === 'back' ? backArtist : artist) || undefined },
  }
}
