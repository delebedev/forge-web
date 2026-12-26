/** What a commander allows: the colors of its deck and the second commander it can have. */
import type { DraftCard } from '@shared/api/contracts'
import { LAND_COLORS, LAND_PIPS } from './deck-builder'

type Printed = Pick<DraftCard, 'manaCost' | 'typeLine' | 'rulesText' | 'linkedFaces'>

const REMINDER = /\([^)]*\)/g
const SYMBOL = /\{([^}]+)\}/g

const symbols = (text: string | null | undefined) =>
  [...(text ?? '').replace(REMINDER, '').matchAll(SYMBOL)].map(([, symbol]) => symbol!).join('')

/** The colors a card brings into a Commander deck, in WUBRG order. */
export function colorIdentity(card: Printed): string[] {
  const faces = card.linkedFaces ?? []
  const text = [card, ...faces]
    .map((face) => symbols(face.manaCost) + symbols(face.rulesText))
    .join('')
  const types = [card.typeLine, ...faces.map((face) => face.subtypes)].join(' ')
  return LAND_COLORS.filter(
    (land) => text.includes(LAND_PIPS[land]!) || new RegExp(`\\b${land}\\b`).test(types),
  ).map((land) => LAND_PIPS[land]!)
}

/**
 * The colors Add cards narrows to for these commanders, or null when they cannot be told: a face
 * without a mana cost may carry a color indicator, which the page does not know. A hint only; the
 * engine says what is legal.
 */
export function identityHint(commanders: Printed[]): Set<string> | null {
  const hidden = commanders.some((card) => card.linkedFaces?.some((face) => !face.manaCost))
  return !commanders.length || hidden ? null : new Set(commanders.flatMap(colorIdentity))
}

/** The lines of a card that say whom it can share the command zone with. */
function pairing(card: DraftCard) {
  const lines = (card.rulesText ?? '')
    .split('\n')
    .map((line) => line.replace(REMINDER, '').trim().toLowerCase())
  const type = card.typeLine ?? ''
  return {
    /** Partner, or Partner with a word for one group of cards. */
    group: lines.find((line) => /^(partner($|—)|friends forever$)/.test(line)),
    named: lines.flatMap((line) => /^partner with (.+)$/.exec(line)?.[1] ?? [])[0],
    choosesBackground: lines.includes('choose a background'),
    background: /\bBackground\b/.test(type),
    companion: lines.includes('doctor’s companion') || lines.includes("doctor's companion"),
    doctor: /— Time Lord Doctor$/.test(type),
  }
}

/** Whether two cards can lead a deck together. Forge has the last word when the deck is checked. */
export function canPair(a: DraftCard, b: DraftCard): boolean {
  if (a.name === b.name) {
    return false
  }
  const [one, two] = [pairing(a), pairing(b)]
  const either = (test: (x: typeof one, y: typeof one) => boolean) =>
    test(one, two) || test(two, one)
  return (
    (one.group !== undefined && one.group === two.group) ||
    (one.named === b.name.toLowerCase() && two.named === a.name.toLowerCase()) ||
    either((x, y) => x.choosesBackground && y.background) ||
    either((x, y) => x.companion && y.doctor)
  )
}
