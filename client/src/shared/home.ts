/**
 * Where Home leads. `/` introduces Forge Web to someone new; an installed app or a browser that has picked a deck or
 * started a game goes straight to Play instead.
 */

import { installed } from '@shared/pwa/install'
import { localStore } from './browser-storage'

/** The deck picked in game setup. Browsers that played before the mark below existed hold only this. */
export const STORAGE_KEY_GAME_PLAYER = 'forge:game:playerDeck'
const PLAYED_KEY = 'forge:played'

/** A game started here, with a picked deck or the one setup offers. */
export function markPlayed(): void {
  localStore.setItem(PLAYED_KEY, 'true')
}

/** The path to open for `path`: Play in place of `/` for installed apps and returning players. */
export function homePath(path: string): string {
  const played = () =>
    [PLAYED_KEY, STORAGE_KEY_GAME_PLAYER].some((key) => localStore.getItem(key) != null)
  return /^\/(\?|$)/.test(path) && (installed() || played()) ? `/play/game${path.slice(1)}` : path
}

/** Moves a page that opened on `/` to Play without adding a history entry, so Back still leaves. */
export function settleHome(): void {
  const path = location.pathname + location.search
  const home = homePath(path)
  if (home !== path) {
    history.replaceState(null, '', home + (location.hash ?? ''))
    window.forgeWebSkippedLanding = true
  }
}
