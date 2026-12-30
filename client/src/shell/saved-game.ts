import { gameCard } from '../../../content/decks/starter-decks'
import type { GreStartConfig } from '@engine/runtime/start'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'
import { decksStore } from '@features/decks/decks-store'

/** Setup may already show a different deck. Only use a remembered name for the same list. */
export function savedGame(config: GreStartConfig, turn: number, picked: DeckDetail | null) {
  const { gameType, challengeId, label, deckId, seat1Deck } = config
  const format = challengeId
    ? 'Puzzle'
    : gameType
      ? gameType[0]!.toUpperCase() + gameType.slice(1)
      : 'Game'
  const line = /\[Commander\]\s*\d+\s+([^\r\n]+)/i.exec(seat1Deck ?? '')?.[1]?.trim()
  const { cardName: commander, printing } = gameCard(line ?? '')
  // Either may still have the id from before the deck moved to the account.
  const samePick =
    picked && deckId && decksStore.currentId(picked.id) === decksStore.currentId(deckId)
  const name = deckId?.startsWith('precon:')
    ? deckId.slice(7)
    : samePick && deckDetailToGreDeck(picked) === seat1Deck
      ? picked.name
      : undefined
  const title = challengeId ? label : name || commander
  return {
    title: title || format,
    detail: [title ? format : '', turn > 0 ? 'Turn ' + turn : 'In progress']
      .filter(Boolean)
      .join(' · '),
    commander: challengeId ? undefined : commander || undefined,
    ...(!challengeId && printing && { printing }),
  }
}
