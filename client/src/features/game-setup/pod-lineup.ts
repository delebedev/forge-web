import type { DeckDetail } from '@shared/api/contracts'

/**
 * The three computer decks of a four-player game. A seat without a pick keeps its default deck, so
 * changing one opponent leaves the others alone, unless that default was picked for another seat.
 */
export function podLineup<Deck extends Pick<DeckDetail, 'id' | 'commandZone'>>(
  decks: Deck[],
  playerCommander: string | undefined,
  picks: Record<number, string>,
): Deck[] {
  const chosen = [0, 1, 2].map((seat) => decks.find((deck) => deck.id === picks[seat]))
  const recommended = decks.filter((deck) => deck.commandZone?.[0]?.name !== playerCommander)
  const lineup = chosen.map(
    (pick, seat) => pick ?? (!chosen.includes(recommended[seat]) ? recommended[seat] : undefined),
  )
  const alternatives = recommended.filter((deck) => !lineup.includes(deck))
  return lineup.map((deck) => deck ?? alternatives.shift()).filter((deck) => deck != null)
}
