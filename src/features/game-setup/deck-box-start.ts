/**
 * Starts the deck box's games, so the box itself never launches one. The box loads
 * this module on its first focus or click.
 */

import { saveStoredDeck, STORAGE_KEY_GAME_PLAYER } from '@engine/runtime/gre-launch'
import { greSession } from '@engine/runtime/gre-session'
import { currentBrowserPreflight, reportUnsupportedBrowser } from '@engine/worker/browser-support'
import type { ParseDecklistResponse } from '@shared/api/contracts'
import { trackDeckBoxReadyMade } from '@shared/observability/analytics-deck-import'
import { COMMANDER_DECKS, PRECONSTRUCTED_DECKS, pastedDeck } from './preconstructed'
import { pastedDeckGame, pastedDeckName, readyMadeGame, type DeckBoxGame } from './deck-box-game'
import { createGameSetupStarter } from './setup-game-start'

export type DeckBoxStart = { ok: true } | { ok: false; error: string }

const startGame = createGameSetupStarter({ start: (config) => greSession.startBrowser(config) })

export { warmEngine } from './warm-engine'

/** Why this browser cannot start a game, or null when it can. */
export function unavailableMessage(): string | null {
  const unsupported = currentBrowserPreflight()
  if (unsupported) {
    reportUnsupportedBrowser(unsupported)
  }
  return unsupported?.message ?? null
}

/** Plays a checked pasted list against a random ready-made deck of its type. */
export function playPastedDeck(
  deck: ParseDecklistResponse,
  gameType: 'commander' | 'constructed',
): DeckBoxStart {
  const opponents = gameType === 'commander' ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
  const player = pastedDeck(pastedDeckName(deck), deck)
  return play(pastedDeckGame(deck, gameType, player, opponents, Math.random))
}

/** Plays a random ready-made Constructed deck against another. */
export function playReadyMadeDeck(source: 'home' | 'setup'): DeckBoxStart {
  const unavailable = unavailableMessage()
  if (unavailable) {
    return { ok: false, error: unavailable }
  }
  trackDeckBoxReadyMade(source)
  return play(readyMadeGame(PRECONSTRUCTED_DECKS, Math.random))
}

function play({ config, player }: DeckBoxGame): DeckBoxStart {
  saveStoredDeck(STORAGE_KEY_GAME_PLAYER, player)
  const result = startGame(config, player, null)
  return result?.ok === false ? { ok: false, error: result.error } : { ok: true }
}
