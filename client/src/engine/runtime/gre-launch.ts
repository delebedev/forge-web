import { DeckDetailSchema, type DeckDetail } from '@shared/api/contracts'
import { withoutPastedName } from '@shared/cards/pasted-deck-id'
import { localStore } from '@shared/browser-storage'
import {
  DEFAULT_GRE_OPPONENT_DECK,
  DEFAULT_GRE_PLAYER_DECK,
  deckDetailToGreDeck,
} from './gre-match'
import type { GreStartConfig } from './start'

export const STORAGE_KEY_GAME_OPPONENT = 'forge:game:opponentDeck'

export type GreLaunchGameStartConfig = {
  gameType: GreStartConfig['gameType']
  mode: 'play'
  seed?: number
  deckList?: string
  opponentDeckList?: string
  opponentPreconId?: string
  twoHeadedGiant?: boolean
  archenemy?: boolean
  additionalAiDecks?: string[]
  savedDecks?: number[]
  deck1List?: string
  deck2List?: string
}

export function loadStoredDeck(key: string): DeckDetail | null {
  try {
    const raw = localStore.getItem(key)
    if (!raw) {
      return null
    }
    const parsed = DeckDetailSchema.safeParse(JSON.parse(raw))
    return parsed.success
      ? { ...parsed.data, id: withoutPastedName(parsed.data.id, parsed.data.content ?? '') }
      : null
  } catch {
    return null
  }
}

/** Stores the deck's schema fields only, so cards persist by name without runtime ids. */
export function saveStoredDeck(key: string, deck: DeckDetail): void {
  localStore.setItem(key, JSON.stringify(DeckDetailSchema.parse(deck)))
}

export function gameSetupToGreStartConfig(
  config: GreLaunchGameStartConfig,
  playerDeck: DeckDetail | null,
): GreStartConfig {
  const seat1Deck = config.deckList?.trim() || deckDetailToGreDeck(playerDeck)
  const seat2Deck = config.opponentDeckList?.trim()

  return {
    ...(seat1Deck ? { seat1Deck } : {}),
    ...(seat2Deck ? { seat2Deck } : {}),
    ...(config.opponentPreconId ? { opponentPreconId: config.opponentPreconId } : {}),
    ...(config.twoHeadedGiant && { twoHeadedGiant: true }),
    ...(config.archenemy && { archenemy: true }),
    ...(config.additionalAiDecks ? { additionalAiDecks: config.additionalAiDecks } : {}),
    ...(config.savedDecks?.length ? { savedDecks: config.savedDecks } : {}),
    ...(!config.deckList?.trim() && playerDeck?.id ? { deckId: playerDeck.id } : {}),
    gameType: config.gameType,
    ...(config.seed == null ? {} : { seed: config.seed }),
  }
}

export function puzzleToGreStartConfig(
  filename: string,
  context?: { name: string; objective: string },
): GreStartConfig {
  return {
    challengeId: filename,
    gameType: 'puzzle',
    returnPath: '/challenges',
    label: context?.name ?? filename,
    ...(context ? { objective: context.objective } : {}),
  }
}

export function challengeToGreStartConfig(challenge: {
  id: string
  name: string
  objective: string
}): GreStartConfig {
  return {
    challengeId: challenge.id,
    gameType: 'puzzle',
    returnPath: '/challenges',
    label: challenge.name,
    objective: challenge.objective,
  }
}

export function devDefaultGreStartConfig(deckText?: string): GreStartConfig {
  return {
    seat1Deck: deckText?.trim() || DEFAULT_GRE_PLAYER_DECK,
    seat2Deck: DEFAULT_GRE_OPPONENT_DECK,
    gameType: 'constructed',
  }
}
