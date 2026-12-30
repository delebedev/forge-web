import type { Printing } from '@contract/wire-schemas'
import { artworkFrom, type CardArtwork, type ArtworkFields } from './card-artwork'
import { loadedCardIndex } from './card-index'
import { cardPicture } from './card-picture'

type ScryfallCard = {
  printing?: Printing
  name: string
  setCode?: string | null
  collectorNumber?: string | null
  lang?: string | null
  isTransformed?: boolean
  isFaceDown?: boolean
}

export const CARD_BACK_URL = 'https://cards.scryfall.io/back.png'

/**
 * The landscape art crop of a card image — the illustration alone, without the
 * frame, name, or rules text. Battlefield cards use it so a permanent reads as
 * an object at a glance; the full card is what the hover preview is for.
 *
 * Handles both image forms in play: the CDN path (`/normal/` → `/art_crop/`)
 * and the image route (`version=normal` → `version=art_crop`). Anything else
 * keeps its address, so a non-Scryfall URL degrades to the full image.
 *
 * The result already went through `cardPicture`, so it is a blank picture while card art is hidden.
 */
export function artCropUrl(imageUrl: string): string {
  return cardPicture(cropped(imageUrl), 626, 457)
}

function cropped(imageUrl: string): string {
  if (imageUrl.includes('/normal/')) {
    return imageUrl.replace('/normal/', '/art_crop/')
  }
  if (imageUrl.includes('version=normal')) {
    return imageUrl.replace('version=normal', 'version=art_crop')
  }
  return imageUrl
}

/** Artwork from the loaded card index; the image route serves surfaces that render before it loads. */
export function scryfallUrl(card: ScryfallCard): string {
  return cardArtwork(card).imageUrl
}

export function cardArtwork(card: ScryfallCard): CardArtwork {
  if (card.isFaceDown) {
    return { imageUrl: CARD_BACK_URL }
  }
  const index = loadedCardIndex()
  if (index) {
    const selected = card.printing && index.printing(card.name, card.printing, card.isTransformed)
    return selected ?? index.artwork(card.name, card.isTransformed) ?? { imageUrl: CARD_BACK_URL }
  }
  const face = card.isTransformed ? '&face=back' : ''
  return {
    imageUrl: `/api/public/cards/image?name=${encodeURIComponent(card.name)}&version=normal${face}`,
  }
}

/** Legacy API links select a printing again, so its credit must come from the same lookup. */
export function replayArtwork(name: string | null, fields: ArtworkFields) {
  const saved = artworkFrom(fields)
  if (name && saved?.imageUrl.startsWith('https://api.scryfall.com/')) {
    return cardArtwork({ name, isTransformed: saved.imageUrl.includes('face=back') })
  }
  return saved
}
