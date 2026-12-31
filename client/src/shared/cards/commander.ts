/** What a commander allows: the colors of its deck and the second commander it can have. */
import type { DraftCard } from '@shared/api/contracts'
import type { CardIndex } from './card-index'
import { indexDraftCard } from './catalog'

const REMINDER = /\([^)]*\)/g

/** What Forge lets a deck of these commanders have: a card within their colors, or one on a list. */
export interface CommanderColors {
  identity: ReadonlySet<string>
  /** Names of cards outside the identity that a commander's own rule allows. */
  also: ReadonlySet<string>
  /** Names of the cards that can still join a lone commander, whatever their colors. */
  partners: ReadonlySet<string>
}

/**
 * Null when Add cards must not narrow by color: there is no commander, the index lacks a fact about
 * one, or its colors depend on the rest of the deck. A filter only; Forge checks the deck.
 */
export function commanderColors(
  commanders: { name: string }[],
  index: CardIndex | null,
): CommanderColors | null {
  const identity = new Set<string>()
  const also = new Set<string>()
  for (const { name } of commanders) {
    const card = index?.card(name)
    const listed = card && index!.offIdentityCards(card)
    if (!card?.colorIdentity || !listed) {
      return null
    }
    card.colorIdentity.forEach((color) => identity.add(color))
    listed.forEach((other) => also.add(other))
  }
  return commanders.length ? { identity, also, partners: partnersOf(commanders, index!) } : null
}

function partnersOf(commanders: { name: string }[], index: CardIndex): ReadonlySet<string> {
  if (commanders.length !== 1) {
    return new Set()
  }
  const first = indexDraftCard(index.card(commanders[0]!.name)!)
  return new Set(
    index.cards
      .filter((card) => card.canBeCommander && canPair(first, indexDraftCard(card)))
      .map((card) => card.name),
  )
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
