import { gameSetupToGreStartConfig } from '@engine/runtime/gre-launch'
import type { GreStartConfig } from '@engine/runtime/start'
import type { DeckDetail } from '@shared/api/contracts'
import type { GameStartConfig } from './GameSetup'
import { isUnavailableDeck } from './recent-decks'
import { deckDetailSizeProblem, deckSizeError, deckSizeProblem } from './deck-size'

const SELECTED_DECK_ERROR =
  'The selected deck has cards unavailable in the local card database. Choose another deck or paste a decklist.'

const OPPONENT_FORMAT_ERROR = 'Choose an opponent deck for this format.'

/**
 * A Commander game needs a deck with a commander; any other game needs one without. Either
 * way the deck must be a legal size for its format.
 */
export function deckFitsGameType(deck: DeckDetail | null, gameType: string): deck is DeckDetail {
  return (
    deck != null &&
    Boolean(deck.hasCommander) === (gameType === 'commander') &&
    !deckDetailSizeProblem(deck)
  )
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

function opponentDeckError(deck: DeckDetail | null, gameType: string): string | null {
  if (!deck || Boolean(deck.hasCommander) !== (gameType === 'commander')) {
    return OPPONENT_FORMAT_ERROR
  }
  return deckSizeError(deck)
}

type StartResult = { ok: true } | { ok: false; error: string; clearPlayerDeck?: true }

/**
 * Starts a game from setup. Decks reach setup already checked: library decks on save,
 * pasted lists on import, and starter and bot decks are trusted. The engine's own start
 * rejects anything else through the match screen's launch failure and retry.
 */
export function createGameSetupStarter({
  start,
  onStarting = () => undefined,
}: {
  start: (config: GreStartConfig) => void
  onStarting?: (starting: boolean) => void
}) {
  let starting = false
  return (
    config: GameStartConfig,
    playerDeck: DeckDetail | null,
    opponentDeck: DeckDetail | null,
  ): StartResult | undefined => {
    if (starting) {
      return undefined
    }
    starting = true
    onStarting(true)
    try {
      const startConfig = gameSetupToGreStartConfig(config, playerDeck, opponentDeck)
      if (config.mode === 'play' && !config.deckList?.trim() && isUnavailableDeck(playerDeck)) {
        const sizeError = playerDeck && deckSizeError(playerDeck)
        return { ok: false, error: sizeError ?? SELECTED_DECK_ERROR, clearPlayerDeck: true }
      }
      // A remembered opponent deck may come from the other format or no longer be a legal
      // size; the engine would reject it.
      const opponentError =
        config.opponentMode === 'pick' && !config.opponentDeckList?.trim()
          ? opponentDeckError(opponentDeck, config.gameType)
          : null
      if (opponentError) {
        return { ok: false, error: opponentError }
      }
      start(startConfig)
      return { ok: true }
    } finally {
      starting = false
      onStarting(false)
    }
  }
}
