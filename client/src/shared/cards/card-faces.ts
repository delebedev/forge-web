import type { CardFaceView, CardView } from '@engine/state/gre-view-types'
import type { ComposedCardBodyModel, OrdinaryCardBody } from './ComposedCardBody'
import { cardColors } from './card-colors'

type CardAffinity = 'white' | 'blue' | 'black' | 'red' | 'green' | 'multicolor' | 'colorless'
type CardMaterial = 'ordinary' | 'artifact' | 'land'
const AFFINITIES = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' } as const

/** The frame of a card, or of one of its faces drawn as a card of its own. */
export function cardFrame(card: CardView | CardFaceView): {
  frame: CardAffinity
  material: CardMaterial
} {
  return { frame: cardAffinity(card), material: cardMaterial(card.typeLine) }
}

function cardAffinity(card: CardView | CardFaceView): CardAffinity {
  const [color, ...others] = cardColors(card)
  if (others.length > 0) {
    return 'multicolor'
  }
  return color ? AFFINITIES[color] : 'colorless'
}

function cardMaterial(typeLine: string): CardMaterial {
  if (/\bland\b/i.test(typeLine)) {
    return 'land'
  }
  if (/\bartifact\b/i.test(typeLine)) {
    return 'artifact'
  }
  return 'ordinary'
}

// Keep the cost and live state of the displayed object. A linked face has its own text.
export function currentFace(body: ComposedCardBodyModel): ComposedCardBodyModel {
  if (body.layout === 'two-faced' && body.reverseFace) {
    return { ...body, layout: 'ordinary' }
  }
  if (body.layout === 'split' && body.mode === 'Adventure' && body.faces[0]) {
    const { rulesText, powerToughness } = body.faces[0]
    return { ...body, layout: 'ordinary', rulesText, powerToughness }
  }
  return body
}

export function printedFace(body: ComposedCardBodyModel, part: CardFaceView): OrdinaryCardBody {
  return {
    ...part,
    ...cardFrame(part),
    layout: 'ordinary',
    stateLabels: [],
    artwork: part.artwork ?? body.artwork,
  }
}
