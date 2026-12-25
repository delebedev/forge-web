import { useEffect, useRef, useState } from 'react'
import { DeckBracket } from '@features/decks/DeckBracket'
import { DeckEditor } from '@features/decks/DeckEditor'
import { DeckSeat } from '@features/decks/DeckSeat'
import { SeatsLayout, SeatsPanel } from '@features/decks/DeckSurface'
import { DeckTiles } from '@features/decks/DeckTiles'
import {
  closeSeat,
  currentSeat,
  openSeat,
  useOpenDeck,
  type SeatDeck,
} from '@features/decks/open-seat'
import { useAccountScope, useEditSignIn } from '@features/decks/account-scope'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { decksStore } from '@features/decks/decks-store'
import type { DeckDraft, SavedDeck } from '@features/decks/deck-value'
import type { DeckDetail } from '@shared/api/contracts'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { GameTypeId } from './game-types'
import { COMMANDER_DECKS, startersFor } from './preconstructed'
import { playablePicks, podLineup, replacePick } from './pod-lineup'
import { deckFitsGameType, pickedDeckPlayable } from './setup-game-start'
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
  savedDecks?: number[]
  deck1List?: string
  deck2List?: string
}

/** A pick remembered from an earlier visit may predate edits made in Decks. */
function useCurrentList(deck: DeckDetail | null, show: (deck: DeckDetail) => void) {
  const library = useDecksSnapshot()
  const refreshed = useRef<string | null>(null)
  const latest = useRef(deck)
  useEffect(() => {
    latest.current = deck
  }, [deck])
  useEffect(() => {
    const saved = deck && library.decks.find(({ id }) => id === deck.id)
    const key = saved && JSON.stringify([saved.id, saved.name, saved.content])
    // The library loads one deck at a time.
    if (
      !key ||
      (saved.name === deck.name && saved.content === deck.content) ||
      refreshed.current === key ||
      decksStore.snapshot().loadingDetail
    ) {
      return
    }
    refreshed.current = key
    void decksStore.fetchDeckDetail(saved.id).then((current) => {
      // The player may have chosen another deck since.
      if (current && current.id === latest.current?.id) {
        show(current)
      }
    })
  }, [library.decks, library.loadingDetail, deck, show])
}

export function GameSetup({
  initialGameType = 'commander',
  onRetryBrowser,
  playerDeck,
  onChooseDeck,
  onShowDeck,
  rememberedOpponent = null,
  onChooseOpponent,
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
  /** The duel opponent's deck from an earlier visit. */
  rememberedOpponent?: DeckDetail | null
  /** Takes the duel opponent's deck, or null when it is not a chosen one. */
  onChooseOpponent?: (deck: DeckDetail | null) => void
  onStartDefault: (config: GameStartConfig) => void
  onGameTypeChange?: (type: GameTypeId) => void
  deckError?: string | null
  starting?: boolean
  browserAvailability: { status: 'available' } | { status: 'unavailable'; message: string }
}) {
  const [gameType, setGameType] = useState<GameTypeId>(initialGameType)
  const [picked, setPicked] = useState<DuelOpponent>(rememberedOpponent ?? 'random')
  const [pickedHere, setPickedHere] = useState(false)
  const [fourPlayer, setFourPlayer] = useState(false)
  const library = useDecksSnapshot()
  const accountScope = useAccountScope(library.accountId)
  const [pod, setPod] = useState<{ scope: number; picks: Record<number, DeckDetail> }>({
    scope: accountScope,
    picks: {},
  })
  const podPicks = pod.scope === accountScope ? pod.picks : {}
  const opponentPicks = playablePicks(podPicks, library.decks)
  const commander = gameType === 'commander'
  const format = commander ? 'commander' : 'constructed'
  const starters = startersFor(format)
  const playerCommander = playerDeck?.commandZone?.[0]?.name
  const podDecks = podLineup(COMMANDER_DECKS, playerCommander, opponentPicks)
  const usable = pickedDeckPlayable(playerDeck, gameType, library.decks)
  // A deck of the other format waits for its own; one deleted in Decks is gone.
  const duel: DuelOpponent =
    typeof picked === 'string' ||
    (pickedDeckPlayable(picked, gameType, library.decks) &&
      !(picked.userOwned && library.loaded && !library.decks.some(({ id }) => id === picked.id)))
      ? picked
      : 'random'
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
  /** The open seat's deck while the player edits it. */
  const [draft, setDraft] = useState<DeckDraft | null>(null)
  const [editError, setEditError] = useState<{ seat: string; message: string } | null>(null)
  const open = useOpenDeck([mine, ...opponents], draft?.accountId === library.accountId)
  useEditSignIn(open?.view === 'edit' && draft !== null)
  const editable = library.decks.some(({ id }) => id === open?.deck?.id)
  // Visiting Play alone must not start the engine; opening a deck checks its bracket.
  const compare =
    (fourPlayer || pickedHere) && opponents.some(({ deck }) => deck) && canWarmEngine()
  const formatSelections = useRef<Partial<Record<GameTypeId, DeckDetail>>>({})
  useCurrentList(playerDeck, onShowDeck)
  useCurrentList(typeof picked === 'string' ? null : picked, rememberDuel)

  /** The seats, from 1, of decks the player saved, also while the library is loading. */
  const savedSeats = (decks: (DeckDetail | null)[]) =>
    decks.flatMap((deck, index) => (deck?.userOwned ? [index + 1] : []))

  function startConfig(): GameStartConfig {
    if (fourPlayer) {
      return {
        gameType: 'commander',
        mode: 'play',
        opponentDeckList: deckDetailToGreDeck(podDecks[0])!,
        additionalAiDecks: podDecks.slice(1).map((deck) => deckDetailToGreDeck(deck)!),
        savedDecks: savedSeats([playerDeck, ...podDecks]),
      }
    }
    const opponent =
      duel === 'random'
        ? starters[Math.floor(Math.random() * starters.length)]!
        : duel === 'mirror'
          ? playerDeck
          : duel
    return {
      gameType,
      mode: 'play',
      opponentDeckList: deckDetailToGreDeck(opponent)!,
      savedDecks: savedSeats([playerDeck, opponent]),
    }
  }

  function choose(deck: DeckDetail, source: SetupDeckSource) {
    formatSelections.current[gameType] = deck
    trackSetupDeckSelected({ source, format: gameType, deckId: deck.id })
    onChooseDeck(deck)
  }

  function rememberDuel(opponent: DuelOpponent) {
    setPicked(opponent)
    onChooseOpponent?.(typeof opponent === 'string' ? null : opponent)
  }

  function setDuel(opponent: DuelOpponent) {
    rememberDuel(opponent)
    setPickedHere(true)
  }

  /** Gives the open opponent's seat this deck. */
  function setOpponent(deck: DeckDetail) {
    if (!fourPlayer) {
      setDuel(deck)
      return
    }
    const seat = opponents.findIndex((opponent) => opponent.seat === open?.seat)
    setPod({ scope: accountScope, picks: { ...podPicks, [seat]: deck } })
  }

  /** Gives the edited deck to every seat that holds it. */
  function takeEdited(deck: SavedDeck) {
    if (playerDeck?.id === deck.id) {
      onChooseDeck(deck)
    }
    if (typeof picked !== 'string' && picked.id === deck.id) {
      setDuel(deck)
    }
    setPod({ scope: accountScope, picks: replacePick(podPicks, deck) })
  }

  async function edit({ seat, deck }: SeatDeck) {
    setEditError(null)
    // A remembered deck may lack its sideboard or its latest changes.
    const saved = await decksStore.fetchDeckDetail(deck!.id)
    if (currentSeat() !== seat) {
      return
    }
    const { error } = decksStore.snapshot()
    if (!saved && error) {
      setEditError({ seat, message: error })
    } else if (saved) {
      setDraft(decksStore.draft(saved))
      openSeat(seat, 'edit')
    }
  }

  function changeGameType(type: GameTypeId) {
    if (usable) {
      formatSelections.current[gameType] = playerDeck
    }
    setGameType(type)
    setFourPlayer(false)
    setPicked((opponent) => (opponent === 'mirror' ? 'random' : opponent))
    onGameTypeChange?.(type)
    onShowDeck(
      formatSelections.current[type] ??
        startersFor(type === 'commander' ? type : 'constructed')[0]!,
    )
  }

  if (open?.view === 'edit' && draft && draft.accountId === library.accountId) {
    return (
      <DeckEditor
        initialDeck={draft}
        onSaved={(deck) => {
          takeEdited(deck)
          // An unfinished deck cannot stay on an opponent's seat. The choices say what it lacks.
          const unfinished = open.seat !== mine.seat && !deckFitsGameType(deck, gameType)
          openSeat(open.seat, unfinished ? 'choice' : 'deck')
        }}
        onCancel={() => openSeat(open.seat)}
      />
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
        note={editError && editError.seat === open?.seat && <p role="alert">{editError.message}</p>}
        actions={
          <>
            {open?.seat === 'mine' && offersCurrentList && (
              <Button
                variant="secondary"
                size="compact"
                onClick={() => choose(selectedStarter, 'starter')}
              >
                Play the current starter list
              </Button>
            )}
            {open && editable && (
              <Button
                variant="secondary"
                size="compact"
                disabled={library.loadingDetail || library.mutating}
                onClick={() => void edit(open)}
              >
                Edit
              </Button>
            )}
          </>
        }
        tiles={
          open?.view === 'choice' && (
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
                        onChoose: () => (setDuel('random'), closeSeat()),
                      },
                      {
                        label: MIRROR,
                        chosen: duel === 'mirror',
                        onChoose: () => (setDuel('mirror'), closeSeat()),
                      },
                    ]
              }
              onChoose={(deck) => {
                setOpponent(deck)
                closeSeat()
              }}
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
