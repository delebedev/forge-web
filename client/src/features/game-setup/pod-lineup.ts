import type { DeckDetail } from '@shared/api/contracts'
import { pickedDeckPlayable } from './setup-game-start'

type Picks = Record<number, DeckDetail>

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

/** A seat whose deck an edit left unfinished plays another until the deck fits again. */
export function playablePicks(
  picks: Picks,
  library: Parameters<typeof pickedDeckPlayable>[2],
): Picks {
  return Object.fromEntries(
    Object.entries(picks).filter(([, deck]) => pickedDeckPlayable(deck, 'commander', library)),
  )
}

/** Gives the edited deck to every seat that holds it. */
export function replacePick(picks: Picks, edited: DeckDetail): Picks {
  return Object.fromEntries(
    Object.entries(picks).map(([seat, deck]) => [seat, deck.id === edited.id ? edited : deck]),
  )
}
