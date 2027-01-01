import { DeckViewSchema } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'
/**
 * AppShell-hosted `/play/game` — owns the persisted player and duel opponent deck
 * selection (plus the "recent decks" auto-fill) that this route keeps at the app
 * root, since that state belongs to this route, not to chrome.
 */

import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '@shared/api/client'
import {
  loadStoredDeck,
  saveStoredDeck,
  STORAGE_KEY_GAME_OPPONENT,
} from '@engine/runtime/gre-launch'
import { cancelBrowserStart, requestBrowserStart } from '@engine/runtime/browser-start-gate'
import { usePreviousGameNotice } from '@engine/runtime/hooks'
import { localStore } from '@shared/browser-storage'
import { STORAGE_KEY_GAME_PLAYER } from '@shared/home'
import type { DeckDetail } from '@shared/api/contracts'
import { useRouter } from '@shared/router'
import { startersFor } from './preconstructed'
import { decksStore } from '@features/decks/decks-store'
import { useAuthSnapshot } from '@shared/auth/hooks'
import { GameSetup } from './GameSetup'
import type { GameStartConfig } from './setup-game-start'
import {
  asRecentUserDeck,
  isUnavailableDeck,
  type RecentUserDeck,
  recentDeckToDetail,
} from './recent-decks'
import { createGameSetupStarter, restoredSetupDeck } from './setup-game-start'
import { commanderFormat, deckSizeProblem } from './deck-size'
import {
  currentBrowserPreflight,
  reportUnsupportedBrowser,
  type BrowserPreflightFailure,
} from '@engine/worker/browser-support'
import { warmEngine } from './warm-engine'

function isPlayableRecentDeck(deck: RecentUserDeck): boolean {
  return !deckSizeProblem(deck) && !/\b(test|sample|demo|debug)\b/i.test(deck.name)
}

type BrowserAvailability =
  { status: 'available' } | ({ status: 'unavailable' } & BrowserPreflightFailure)

/** Saved and imported decks keep their contents; a bundled selection follows the installed list. */
function rememberedDeck(key: string): DeckDetail | null {
  const stored = loadStoredDeck(key)
  return stored
    ? restoredSetupDeck(stored, startersFor(commanderFormat(stored) ? 'commander' : 'constructed'))
    : null
}

export function GameSetupRoute() {
  const auth = useAuthSnapshot()
  const router = useRouter()
  const previousGameNotice = usePreviousGameNotice()
  const { query } = router
  const [format] = useState<'commander' | 'constructed'>(() =>
    query.get('format') === 'constructed' ? 'constructed' : 'commander',
  )
  const teams = query.get('teams')
  const [playerDeck, setPlayerDeck] = useState<DeckDetail | null>(() => {
    const stored = rememberedDeck(STORAGE_KEY_GAME_PLAYER)
    return stored && commanderFormat(stored) === (format === 'commander')
      ? stored
      : startersFor(format)[0]!
  })
  const [rememberedOpponent] = useState(() => rememberedDeck(STORAGE_KEY_GAME_OPPONENT))
  // Decks the player chose, as opposed to ones setup offered. Showing a Commander one again
  // remembers it again; a Constructed one must not replace it, since Play opens on Commander.
  const pickedIds = useRef(new Set([loadStoredDeck(STORAGE_KEY_GAME_PLAYER)?.id]))
  const [deckSelectionError, setDeckSelectionError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [browserAvailability, setBrowserAvailability] = useState<BrowserAvailability>(() => {
    const unsupported = currentBrowserPreflight()
    return unsupported ? { status: 'unavailable', ...unsupported } : { status: 'available' }
  })
  const [recentDecksLoaded, setRecentDecksLoaded] = useState(false)
  const seedParam = query.get('seed')
  const requestedSeed = seedParam == null ? Number.NaN : Number(seedParam)
  const seed = Number.isSafeInteger(requestedSeed) && requestedSeed >= 0 ? requestedSeed : undefined
  const [startBrowserGame] = useState(() =>
    createGameSetupStarter({
      start: (config) => void requestBrowserStart(config),
      onStarting: setStarting,
    }),
  )

  useEffect(() => {
    if (browserAvailability.status === 'unavailable') {
      reportUnsupportedBrowser(browserAvailability)
    }
  }, [browserAvailability])

  useEffect(() => {
    const controller = new AbortController()
    warmEngine(controller.signal)
    return () => controller.abort()
  }, [])

  // The auto-fill below resolves after an await, by which point the user may
  // have picked a deck themselves. It reads the selection through this ref so
  // it decides against what is on screen now rather than what was there when
  // the request went out.
  const selectionRef = useRef(playerDeck)
  useEffect(() => {
    selectionRef.current = playerDeck
  }, [playerDeck])

  useEffect(() => {
    if (!auth.isAuthenticated || recentDecksLoaded) {
      return
    }
    const playerId = auth.player?.id
    if (!playerId) {
      return
    }
    setRecentDecksLoaded(true)
    let cancelled = false

    void (async () => {
      try {
        const res = await apiFetch(`/api/decks?playerId=${encodeURIComponent(playerId)}`)
        if (!res.ok) {
          return
        }
        const raw = await readJson(res, DeckViewSchema.array())
        if (!Array.isArray(raw)) {
          return
        }
        const decks = raw
          .map(asRecentUserDeck)
          .filter((deck): deck is RecentUserDeck => deck != null)
          .filter(isPlayableRecentDeck)
        const launchableDecks = decks.map(recentDeckToDetail)
        if (launchableDecks.length === 0 || cancelled) {
          return
        }
        if (isUnavailableDeck(selectionRef.current)) {
          setPlayerDeck(launchableDecks[0]!)
        }
      } catch {
        /* ignore */
      }
    })()

    return () => {
      cancelled = true
    }
  }, [auth.isAuthenticated, auth.player?.id, recentDecksLoaded])

  function handleDefaultGameStart(config: GameStartConfig): void {
    setDeckSelectionError(null)
    const unsupported = currentBrowserPreflight()
    if (unsupported) {
      setBrowserAvailability({ status: 'unavailable', ...unsupported })
      return
    }
    setBrowserAvailability({ status: 'available' })
    const result = startBrowserGame({ ...config, ...(seed == null ? {} : { seed }) }, playerDeck)
    if (result && !result.ok) {
      setDeckSelectionError(result.error)
    }
  }

  return (
    <>
      {previousGameNotice && (
        <p role="status">{previousGameNotice} Start a new local game below.</p>
      )}
      <GameSetup
        initialGameType={format}
        initialTable={
          format !== 'commander' || query.get('players') !== '4'
            ? 'duel'
            : teams === 'archenemy'
              ? 'archenemy'
              : teams === '2'
                ? 'teams'
                : 'pod'
        }
        onTableChange={(value) => {
          const next = new URL(window.location.href)
          if (value === 'teams' || value === 'archenemy') {
            next.searchParams.set('players', '4')
            next.searchParams.set('teams', value === 'teams' ? '2' : 'archenemy')
          } else {
            next.searchParams.delete('teams')
            if (value === 'duel') {
              next.searchParams.delete('players')
            }
          }
          if (next.href !== window.location.href) {
            router.navigate(next.pathname + next.search, true)
          }
        }}
        onRetryBrowser={() => {
          const failure = currentBrowserPreflight()
          setBrowserAvailability(
            failure ? { status: 'unavailable', ...failure } : { status: 'available' },
          )
        }}
        playerDeck={playerDeck}
        onChooseDeck={(deck) => {
          pickedIds.current.add(deck.id)
          selectionRef.current = deck
          setPlayerDeck(deck)
          setDeckSelectionError(null)
          saveStoredDeck(STORAGE_KEY_GAME_PLAYER, deck)
        }}
        onShowDeck={(deck) => {
          selectionRef.current = deck
          setPlayerDeck(deck)
          // The deck may have moved to the account since it was picked.
          const same = (id: string | undefined) => !!id && decksStore.currentId(id) === deck.id
          if (
            same(loadStoredDeck(STORAGE_KEY_GAME_PLAYER)?.id) ||
            (deck.hasCommander && [...pickedIds.current].some(same))
          ) {
            saveStoredDeck(STORAGE_KEY_GAME_PLAYER, deck)
          }
        }}
        rememberedOpponent={rememberedOpponent}
        onChooseOpponent={(deck) => {
          if (deck) {
            saveStoredDeck(STORAGE_KEY_GAME_OPPONENT, deck)
          } else {
            localStore.removeItem(STORAGE_KEY_GAME_OPPONENT)
          }
        }}
        onStartDefault={handleDefaultGameStart}
        onSetupChange={cancelBrowserStart}
        onGameTypeChange={(type) => {
          setDeckSelectionError(null)
          // A reload opens the format on screen with the deck remembered for it.
          const next = new URL(window.location.href)
          next.searchParams.delete('players')
          next.searchParams.delete('teams')
          if (type === 'commander') {
            next.searchParams.delete('format')
          } else {
            next.searchParams.set('format', 'constructed')
          }
          router.navigate(next.pathname + next.search, true)
        }}
        deckError={deckSelectionError}
        starting={starting}
        browserAvailability={browserAvailability}
      />
    </>
  )
}
