import type { DeckDetail } from '@shared/api/contracts'

/**
 * The three computer decks of a four-player game. A seat without a pick keeps its default deck, so
 * changing one opponent leaves the others alone, unless that default was picked for another seat.
 */
export function podLineup<Deck extends Pick<DeckDetail, 'id' | 'commandZone'>>(
  decks: Deck[],
  playerCommander: string | undefined,
  picks: Record<number, Deck>,
): Deck[] {
  const chosen = [0, 1, 2].map((seat) => picks[seat])
  const recommended = decks.filter((deck) => deck.commandZone?.[0]?.name !== playerCommander)
  const taken = (deck: Deck | undefined) =>
    chosen.some((pick) => pick && pick.commandZone?.[0]?.name === deck?.commandZone?.[0]?.name)
  const lineup = chosen.map(
    (pick, seat) => pick ?? (!taken(recommended[seat]) ? recommended[seat] : undefined),
  )
  const alternatives = recommended.filter((deck) => !lineup.includes(deck) && !taken(deck))
  return lineup.map((deck) => deck ?? alternatives.shift()).filter((deck) => deck != null)
}
