import { useEffect, useRef, useState } from 'react'
import { DeckBracket } from '@features/decks/DeckBracket'
import { DeckSeat } from '@features/decks/DeckSeat'
import { SeatsLayout, SeatsPanel } from '@features/decks/DeckSurface'
import { DeckTiles } from '@features/decks/DeckTiles'
import { closeSeat, useOpenDeck, type SeatDeck } from '@features/decks/open-seat'
import { useAccountScope } from '@features/decks/account-scope'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { decksStore } from '@features/decks/decks-store'
import type { DeckDetail } from '@shared/api/contracts'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { GameTypeId } from './game-types'
import { COMMANDER_DECKS, startersFor } from './preconstructed'
import { podLineup } from './pod-lineup'
import { pickedDeckPlayable } from './setup-game-start'
import { canWarmEngine } from './warm-engine'
import { Button } from '@shared/ui/Button'
import { Segmented } from '@shared/ui/Segmented'
import { trackSetupDeckSelected, type SetupDeckSource } from '@shared/observability/analytics'
import styles from './GameSetup.module.css'

/** What the computer plays in a duel: a deck chosen for it, or one of these. */
type DuelOpponent = 'random' | 'mirror' | DeckDetail

const MIRROR = 'The same deck as yours'
const RANDOM = 'A random deck'

export interface GameStartConfig {
  gameType: GameTypeId
  seed?: number
  format?: string
  mode: 'play'
  deckList?: string
  opponentDeckList?: string
  additionalAiDecks?: string[]
  deck1List?: string
  deck2List?: string
}

export function GameSetup({
  initialGameType = 'commander',
  onRetryBrowser,
  playerDeck,
  onChooseDeck,
  onShowDeck,
  onStartDefault,
  onGameTypeChange,
  deckError,
  starting = false,
  browserAvailability,
}: {
  initialGameType?: GameTypeId
  onRetryBrowser?: () => void
  playerDeck: DeckDetail | null
  onChooseDeck: (deck: DeckDetail) => void
  /** Selects a deck the player did not pick: a format's own, or a remembered pick's new contents. */
  onShowDeck: (deck: DeckDetail) => void
  onStartDefault: (config: GameStartConfig) => void
  onGameTypeChange?: (type: GameTypeId) => void
  deckError?: string | null
  starting?: boolean
  browserAvailability: { status: 'available' } | { status: 'unavailable'; message: string }
}) {
  const [gameType, setGameType] = useState<GameTypeId>(initialGameType)
  const [duel, setDuel] = useState<DuelOpponent>('random')
  const [fourPlayer, setFourPlayer] = useState(false)
  const library = useDecksSnapshot()
  const accountScope = useAccountScope(library.accountId)
  const [pod, setPod] = useState<{ scope: number; picks: Record<number, DeckDetail> }>({
    scope: accountScope,
    picks: {},
  })
  const opponentPicks = pod.scope === accountScope ? pod.picks : {}
  const commander = gameType === 'commander'
  const format = commander ? 'commander' : 'constructed'
  const starters = startersFor(format)
  const playerCommander = playerDeck?.commandZone?.[0]?.name
  const podDecks = podLineup(COMMANDER_DECKS, playerCommander, opponentPicks)
  const usable = pickedDeckPlayable(playerDeck, gameType, library.decks)
  const selectedStarter =
    commander && playerDeck?.userOwned
      ? COMMANDER_DECKS.find((deck) => deck.name === playerDeck.name)
      : undefined
  const offersCurrentList =
    selectedStarter &&
    selectedStarter.content?.trim().replace(/\n+/g, '\n') !==
      playerDeck?.content?.trim().replace(/\n+/g, '\n')
  const mine: SeatDeck = {
    seat: 'mine',
    owner: 'Your deck',
    deck: usable ? playerDeck : null,
    change: 'page',
  }
  const opponents: SeatDeck[] = fourPlayer
    ? podDecks.map((deck, seat) => ({
        seat: `opponent-${seat + 1}`,
        owner: `Opponent ${seat + 1}’s deck`,
        deck,
        change: 'tiles',
      }))
    : [
        {
          seat: 'opponent',
          owner: 'Opponent’s deck',
          deck: typeof duel === 'string' ? null : duel,
          change: 'tiles',
        },
      ]
  const open = useOpenDeck([mine, ...opponents])
  // Visiting Play alone must not start the engine; opening a deck checks its bracket.
  const compare = opponents.some(({ deck }) => deck) && canWarmEngine()
  const formatSelections = useRef<Partial<Record<GameTypeId, DeckDetail>>>({})
  const refreshedPick = useRef<string | null>(null)
  useEffect(() => {
    // A pick remembered from an earlier visit may predate edits made in Decks.
    const saved = playerDeck && library.decks.find((deck) => deck.id === playerDeck.id)
    const key = saved && `${saved.id}:${saved.cardCount}`
    if (!saved || !key || saved.cardCount === playerDeck.stats.totalCards) {
      return
    }
    if (refreshedPick.current !== key) {
      refreshedPick.current = key
      void decksStore.fetchDeckDetail(saved.id).then((deck) => deck && onShowDeck(deck))
    }
  }, [library.decks, playerDeck, onShowDeck])

  function startConfig(): GameStartConfig {
    if (fourPlayer) {
      return {
        gameType: 'commander',
        mode: 'play',
        opponentDeckList: deckDetailToGreDeck(podDecks[0])!,
        additionalAiDecks: podDecks.slice(1).map((deck) => deckDetailToGreDeck(deck)!),
      }
    }
    const opponent =
      duel === 'random'
        ? starters[Math.floor(Math.random() * starters.length)]!
        : duel === 'mirror'
          ? playerDeck
          : duel
    return { gameType, mode: 'play', opponentDeckList: deckDetailToGreDeck(opponent)! }
  }

  function choose(deck: DeckDetail, source: SetupDeckSource) {
    formatSelections.current[gameType] = deck
    trackSetupDeckSelected({ source, format: gameType, deckId: deck.id })
    onChooseDeck(deck)
  }

  function chooseDuel(opponent: DuelOpponent) {
    setDuel(opponent)
    closeSeat()
  }

  function chooseOpponent(deck: DeckDetail) {
    if (!fourPlayer) {
      chooseDuel(deck)
      return
    }
    const seat = opponents.findIndex((opponent) => opponent.seat === open?.seat)
    setPod({ scope: accountScope, picks: { ...opponentPicks, [seat]: deck } })
    closeSeat()
  }

  function changeGameType(type: GameTypeId) {
    if (usable) {
      formatSelections.current[gameType] = playerDeck
    }
    setGameType(type)
    setFourPlayer(false)
    setDuel('random')
    onGameTypeChange?.(type)
    onShowDeck(
      formatSelections.current[type] ??
        startersFor(type === 'commander' ? type : 'constructed')[0]!,
    )
  }

  return (
    <div className={styles.lobby}>
      <header className={styles.heading} hidden={open !== null}>
        <div>
          <h1>What are you playing?</h1>
          <p>Choose a deck or bring your own.</p>
        </div>
        <Segmented
          label="Game format"
          value={format}
          options={{ commander: 'Commander', constructed: 'Constructed' }}
          onChange={changeGameType}
        />
      </header>
      <SeatsLayout
        bracket
        open={open}
        back="All decks"
        actions={
          open?.seat === 'mine' &&
          offersCurrentList && (
            <Button
              variant="secondary"
              size="compact"
              onClick={() => choose(selectedStarter, 'starter')}
            >
              Play the current starter list
            </Button>
          )
        }
        tiles={
          open?.choosing && (
            <DeckTiles
              format={format}
              chosen={open.deck}
              others={
                fourPlayer
                  ? []
                  : [
                      {
                        label: RANDOM,
                        chosen: duel === 'random',
                        onChoose: () => chooseDuel('random'),
                      },
                      {
                        label: MIRROR,
                        chosen: duel === 'mirror',
                        onChoose: () => chooseDuel('mirror'),
                      },
                    ]
              }
              onChoose={chooseOpponent}
            />
          )
        }
        main={
          <section aria-label="Choose your deck">
            <DeckTiles key={format} format={format} chosen={playerDeck} onChoose={choose} />
          </section>
        }
      >
        <SeatsPanel label="Next game">
          <h2>Your next game</h2>
          <DeckSeat {...mine} empty="Choose your deck">
            {compare && mine.deck && <DeckBracket deck={mine.deck} quiet />}
          </DeckSeat>
          {commander && (
            <label className={styles.table}>
              Commander table
              <select
                value={fourPlayer ? 'pod' : 'duel'}
                onChange={(event) => setFourPlayer(event.target.value === 'pod')}
              >
                <option value="duel">Duel · one computer opponent</option>
                <option value="pod">Four players · three computer opponents</option>
              </select>
            </label>
          )}
          {opponents.map((opponent) => (
            <DeckSeat key={opponent.seat} {...opponent} empty={duel === 'mirror' ? MIRROR : RANDOM}>
              {compare && opponent.deck && <DeckBracket deck={opponent.deck} quiet />}
            </DeckSeat>
          ))}
          <p className={styles.rules}>
            {fourPlayer
              ? 'Commander · 40 life · Four players'
              : commander
                ? 'Commander · 40 life · Head-to-head'
                : 'Constructed · 20 life · 60+ cards'}
          </p>
          {deckError && (
            <p role="alert" className={styles.error}>
              {deckError}
            </p>
          )}
          {fourPlayer && (
            <div className={styles.phonePod}>
              <p role="status">Open Forge Web on a desktop to play four-player Commander.</p>
              <button type="button" className="public-primary" onClick={() => setFourPlayer(false)}>
                Set up a duel
              </button>
            </div>
          )}
          <button
            type="button"
            className="public-primary"
            disabled={
              browserAvailability.status === 'unavailable' ||
              !usable ||
              (fourPlayer && podDecks.length !== 3) ||
              starting ||
              library.loadingDetail
            }
            aria-describedby={
              browserAvailability.status === 'unavailable' ? 'browser-availability' : undefined
            }
            onClick={() => onStartDefault(startConfig())}
          >
            {starting
              ? 'Preparing game…'
              : browserAvailability.status === 'unavailable'
                ? 'Browser unavailable'
                : 'Start game'}
          </button>
          {browserAvailability.status === 'unavailable' && (
            <p id="browser-availability" className={styles.browserAvailability} role="status">
              {browserAvailability.message}
              {onRetryBrowser && (
                <button type="button" onClick={onRetryBrowser}>
                  Check browser again
                </button>
              )}
            </p>
          )}
        </SeatsPanel>
      </SeatsLayout>
    </div>
  )
}
