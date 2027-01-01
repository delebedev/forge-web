import { gameSetupToGreStartConfig } from '@engine/runtime/gre-launch'
import type { GreStartConfig } from '@engine/runtime/start'
import type { DeckDetail } from '@shared/api/contracts'
import type { GameTypeId } from './game-types'
import { isUnavailableDeck } from './recent-decks'
import { commanderFormat, deckDetailSizeProblem, deckSizeError, deckSizeProblem } from './deck-size'

export const ARCHENEMY_SEATS = ['Teammate 1', 'Teammate 2', 'Archenemy']

export type SetupTable = 'duel' | 'pod' | 'teams' | 'archenemy'

export function formatForTable(format: 'commander' | 'constructed', table: SetupTable) {
  if (format === 'commander') {
    if (table === 'archenemy') {
      return 'commander-archenemy'
    }
    if (table === 'teams') {
      return 'commander-2hg'
    }
  }
  return format
}

export interface GameStartConfig {
  gameType: GameTypeId
  twoHeadedGiant?: boolean
  archenemy?: boolean
  seed?: number
  format?: string
  mode: 'play'
  deckList?: string
  opponentDeckList?: string
  opponentPreconId?: string
  additionalAiDecks?: string[]
  savedDecks?: number[]
  deck1List?: string
  deck2List?: string
}

const SELECTED_DECK_ERROR =
  'The selected deck has cards unavailable in the local card database. Choose another deck or paste a decklist.'

/**
 * A Commander game needs a deck with a commander; any other game needs one without. Either
 * way the deck must be a legal size for its format.
 */
export function deckFitsGameType(deck: DeckDetail | null, gameType: string): deck is DeckDetail {
  return (
    deck != null &&
    commanderFormat(deck) === (gameType === 'commander') &&
    !deckDetailSizeProblem(deck)
  )
}

/** Where setup opens with this deck's format. On its own it opens on Commander. */
export function setupPath(deck: DeckDetail, fourPlayers = false): string {
  if (!commanderFormat(deck)) {
    return '/play/game?format=constructed'
  }
  return fourPlayers ? '/play/game?players=4' : '/play/game'
}

/** Replaces a retired ready-made pick, never an account or pasted deck. */
export function restoredSetupDeck(
  stored: DeckDetail,
  installed: readonly DeckDetail[],
): DeckDetail | null {
  if (stored.userOwned || !stored.id.startsWith('precon:')) {
    return stored
  }
  return installed.find(({ id }) => id === stored.id) ?? installed[0] ?? null
}

/**
 * The picked deck can start a game of this type. A pick remembered from an earlier visit
 * may predate edits in Decks, so the library's current count wins when it holds the deck.
 */
export function pickedDeckPlayable(
  deck: DeckDetail | null,
  gameType: string,
  library: readonly { id: string; cardCount: number; hasCommander?: boolean }[],
): deck is DeckDetail {
  const current = deck && library.find((saved) => saved.id === deck.id)
  return deckFitsGameType(deck, gameType) && !(current && deckSizeProblem(current))
}

type StartResult = { ok: true } | { ok: false; error: string; clearPlayerDeck?: true }

/**
 * Starts a game from setup. Pasted lists were checked on import and starter decks are trusted.
 * The match checks saved decks as it starts, and shows a refusal on its own screen.
 */
export function createGameSetupStarter({
  start,
  onStarting = () => undefined,
}: {
  start: (config: GreStartConfig) => void
  onStarting?: (starting: boolean) => void
}) {
  let starting = false
  return (config: GameStartConfig, playerDeck: DeckDetail | null): StartResult | undefined => {
    if (starting) {
      return undefined
    }
    starting = true
    onStarting(true)
    try {
      const startConfig = gameSetupToGreStartConfig(config, playerDeck)
      if (config.mode === 'play' && !config.deckList?.trim() && isUnavailableDeck(playerDeck)) {
        const sizeError = playerDeck && deckSizeError(playerDeck)
        return { ok: false, error: sizeError ?? SELECTED_DECK_ERROR, clearPlayerDeck: true }
      }
      start(startConfig)
      return { ok: true }
    } finally {
      starting = false
      onStarting(false)
    }
  }
}
