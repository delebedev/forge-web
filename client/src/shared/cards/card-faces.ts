import { normalizeRulesText } from './card-rules'
import type { CardFaceView, CardView } from '@engine/state/gre-view-types'
import type { ComposedCardBodyModel, PlaneswalkerCardBody } from './ComposedCardBody'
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
  if (body.layout === 'split' && hasSideSpell(body.mode) && body.faces[0]) {
    const { rulesText, powerToughness } = body.faces[0]
    return { ...body, layout: 'ordinary', rulesText, powerToughness }
  }
  return body
}

export function printedFace(
  body: ComposedCardBodyModel,
  part: CardFaceView,
): ComposedCardBodyModel {
  const base = {
    ...part,
    ...cardFrame(part),
    stateLabels: [],
    artwork: part.artwork ?? body.artwork,
  }
  return /\bPlaneswalker\b/i.test(part.typeLine)
    ? { ...base, layout: 'planeswalker', abilities: parsePlaneswalkerRulesText(part.rulesText) }
    : { ...base, layout: 'ordinary' }
}

export function hasSideSpell(layout?: string | null) {
  return /^(Adventure|Omen)$/i.test(layout ?? '')
}

export function parsePlaneswalkerRulesText(rulesText: string): PlaneswalkerCardBody['abilities'] {
  return normalizeRulesText(rulesText)
    .split('\n')
    .flatMap((raw) => {
      const line = raw.trim()
      const match = line.match(/^\[?([+−-]?(?:\d+|X))\]?:\s*(.+)$/)
      // A static or triggered line has no loyalty cost, and keeps its place among the others.
      return match
        ? [{ label: match[1]!.replace('-', '−'), text: match[2]! }]
        : line
          ? [{ label: '', text: line }]
          : []
    })
}
