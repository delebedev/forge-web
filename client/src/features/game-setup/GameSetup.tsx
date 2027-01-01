import { useInstallPlatform } from '@shared/pwa/install'
import { InstallGuide, requestInstall } from '@shared/pwa/InstallGuide'
import { tableInvite } from '@shared/table-invite'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DeckBracket } from '@features/decks/DeckBracket'
import { DeckSeat } from '@features/decks/DeckSeat'
import { SeatsLayout, SeatsPanel, SurfaceHeader } from '@features/decks/DeckSurface'
import { DeckTiles } from '@features/decks/DeckTiles'
import { MovedDecks } from '@features/decks/MovedDecks'
import { closeSeat, useOpenDeck, type SeatDeck } from '@features/decks/open-seat'
import { useAccountScope } from '@features/decks/account-scope'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { decksStore } from '@features/decks/decks-store'

import type { DeckDetail } from '@shared/api/contracts'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { browserHint } from '@engine/worker/browser-support'
import type { GameTypeId } from './game-types'
import { COMMANDER_DECKS, startersFor } from './preconstructed'
import { pickDuelOpponent, type DuelOpponent } from './random-opponent'
import { playablePicks, podLineup } from './pod-lineup'
import { pickedDeckPlayable } from './setup-game-start'
import { canWarmEngine } from './warm-engine'
import { useFriendAvailability } from '@features/friends/use-friend-availability'
import { useGreSessionSnapshot, useBoardSnapshot } from '@engine/runtime/hooks'
import { Button } from '@shared/ui/Button'
import { PreviewLabel } from '@shared/ui/PreviewLabel'
import { Segmented } from '@shared/ui/Segmented'
import {
  trackFriendClick,
  trackSetupAction,
  trackSetupDeckSelected,
  type SetupDeckSource,
} from '@shared/observability/analytics'
import styles from './GameSetup.module.css'

const MIRROR = 'The same deck as yours'
const RANDOM = 'A random deck'
const ARCHENEMY_SEATS = ['Teammate 1', 'Teammate 2', 'Archenemy']

export type SetupTable = 'duel' | 'pod' | 'teams' | 'archenemy'

function formatForTable(format: 'commander' | 'constructed', table: SetupTable) {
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

/** A pick remembered from an earlier visit may predate edits made in Decks, or a move to the account. */
function useCurrentList(deck: DeckDetail | null, show: (deck: DeckDetail) => void) {
  const library = useDecksSnapshot()
  const refreshed = useRef<string | null>(null)
  const latest = useRef(deck)
  useEffect(() => {
    latest.current = deck
  }, [deck])
  useEffect(() => {
    const moved = deck && decksStore.current(deck)
    if (moved && moved !== deck) {
      show(moved)
      return
    }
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
  initialTable = 'duel',
  onTableChange,
  onRetryBrowser,
  playerDeck,
  onChooseDeck,
  onShowDeck,
  rememberedOpponent = null,
  onChooseOpponent,
  onStartDefault,
  onSetupChange,
  onGameTypeChange,
  deckError,
  starting = false,
  browserAvailability,
}: {
  initialGameType?: GameTypeId
  initialTable?: SetupTable
  onTableChange?: (value: SetupTable) => void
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
  onSetupChange?: () => void
  onGameTypeChange?: (type: GameTypeId) => void
  deckError?: string | null
  starting?: boolean
  browserAvailability: { status: 'available' } | { status: 'unavailable'; message: string }
}) {
  const [gameType, setGameType] = useState<GameTypeId>(initialGameType)
  const [chosenOpponent, setPicked] = useState<DuelOpponent>(rememberedOpponent ?? 'random')
  const [checkingBrackets, checkBrackets] = useState(false)
  const session = useGreSessionSnapshot()
  const board = useBoardSnapshot()
  const friends = useFriendAvailability(
    !tableInvite && !(session.config?.matchId && board.connected && !board.gameOver),
  )
  const [table, setTable] = useState<SetupTable>(initialTable)
  const library = useDecksSnapshot()
  const accountScope = useAccountScope(library.accountId)
  const picked =
    typeof chosenOpponent === 'string' ? chosenOpponent : decksStore.current(chosenOpponent)
  const [pod, setPod] = useState<{ scope: number; picks: Record<number, DeckDetail> }>({
    scope: accountScope,
    picks: {},
  })
  useLayoutEffect(() => {
    onSetupChange?.()
  }, [accountScope, chosenOpponent, gameType, onSetupChange, playerDeck, pod, table])
  const podPicks = Object.fromEntries(
    Object.entries(pod.scope === accountScope ? pod.picks : {}).map(([seat, deck]) => [
      seat,
      decksStore.current(deck),
    ]),
  )
  const opponentPicks = playablePicks(podPicks, library.decks)
  const commander = gameType === 'commander'
  const fourPlayer = commander && table !== 'duel'
  const teams = fourPlayer && table === 'teams'
  const archenemy = fourPlayer && table === 'archenemy'
  const [installOpen, setInstallOpen] = useState(false)
  const installPlatform = useInstallPlatform()
  const hint = browserHint(fourPlayer ? 'four-player' : 'duel')
  const format = commander ? 'commander' : 'constructed'
  const matchFormat = formatForTable(format, table)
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
        owner: archenemy
          ? ARCHENEMY_SEATS[seat]!
          : teams && seat === 0
            ? 'Your teammate'
            : `Opponent ${teams ? seat : seat + 1}`,
        deck,
        change: 'tiles',
      }))
    : [
        {
          seat: 'opponent',
          owner: 'Opponent',
          deck: typeof duel === 'string' ? null : duel,
          change: 'tiles',
        },
      ]
  const open = useOpenDeck([mine, ...opponents], playerDeck?.userOwned ? playerDeck : null)
  // Visiting Play alone must not start the engine; opening a deck checks its bracket.
  useEffect(() => {
    if (open?.view === 'deck') {
      checkBrackets(true)
    }
  }, [open?.view])
  const compare = checkingBrackets || (fourPlayer && canWarmEngine())
  function bracket(deck: DeckDetail | null) {
    if (!commander || !deck) {
      return null
    }
    return compare ? (
      <DeckBracket deck={deck} />
    ) : (
      <button
        type="button"
        className={styles.check}
        onClick={() => {
          trackSetupAction('check-bracket')
          checkBrackets(true)
        }}
      >
        Check bracket
      </button>
    )
  }
  const formatSelections = useRef<Partial<Record<GameTypeId, DeckDetail>>>({})
  useCurrentList(playerDeck, onShowDeck)
  useCurrentList(typeof chosenOpponent === 'string' ? null : chosenOpponent, rememberDuel)

  /** The seats, from 1, of decks the player saved, also while the library is loading. */
  const savedSeats = (decks: (DeckDetail | null)[]) =>
    decks.flatMap((deck, index) => (deck?.userOwned ? [index + 1] : []))

  function startConfig(): GameStartConfig {
    if (fourPlayer) {
      return {
        gameType: 'commander',
        ...(teams && { twoHeadedGiant: true }),
        ...(archenemy && { archenemy: true }),
        mode: 'play',
        opponentDeckList: deckDetailToGreDeck(podDecks[0])!,
        additionalAiDecks: podDecks.slice(1).map((deck) => deckDetailToGreDeck(deck)!),
        savedDecks: savedSeats([playerDeck, ...podDecks]),
      }
    }
    const { opponent, opponentPreconId } = pickDuelOpponent(duel, playerDeck, starters, !commander)
    return {
      gameType,
      mode: 'play',
      opponentDeckList: deckDetailToGreDeck(opponent)!,
      ...(opponentPreconId && { opponentPreconId }),
      savedDecks: savedSeats([playerDeck, opponent]),
    }
  }

  function choose(deck: DeckDetail, source: SetupDeckSource) {
    checkBrackets(true)
    formatSelections.current[gameType] = deck
    trackSetupDeckSelected({ source, format: gameType, deckId: deck.id })
    onChooseDeck(deck)
  }

  function rememberDuel(opponent: DuelOpponent) {
    setPicked(opponent)
    onChooseOpponent?.(typeof opponent === 'string' ? null : opponent)
  }

  function setDuel(opponent: DuelOpponent) {
    trackSetupAction('opponent-selected', {
      choice: typeof opponent === 'string' ? opponent : 'deck',
      players: 2,
    })
    rememberDuel(opponent)
    checkBrackets(true)
  }

  /** Gives the open opponent's seat this deck. */
  function setOpponent(deck: DeckDetail) {
    if (!fourPlayer) {
      setDuel(deck)
      return
    }
    trackSetupAction('opponent-selected', { choice: 'deck', players: 4 })
    const seat = opponents.findIndex((opponent) => opponent.seat === open?.seat)
    setPod({ scope: accountScope, picks: { ...podPicks, [seat]: deck } })
  }

  function changeGameType(type: GameTypeId) {
    if (usable) {
      formatSelections.current[gameType] = playerDeck
    }
    setGameType(type)
    setTable('duel')
    setPicked((opponent) => (opponent === 'mirror' ? 'random' : opponent))
    onGameTypeChange?.(type)
    const last = formatSelections.current[type]
    onShowDeck(
      last
        ? decksStore.current(last)
        : startersFor(type === 'commander' ? type : 'constructed')[0]!,
    )
  }

  return (
    <div className={styles.lobby}>
      <MovedDecks />
      <SeatsLayout
        onPlay={(deck) => choose(deck, 'saved')}
        open={open}
        back="Play"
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
          open?.view === 'choice' && (
            <DeckTiles
              controls={
                <SurfaceHeader
                  back="Play"
                  phoneBack
                  title={`Choose for ${open.owner}`}
                  about={null}
                />
              }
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
            <DeckTiles
              controls={
                <Segmented
                  label="Game format"
                  value={format}
                  options={{ commander: 'Commander', constructed: 'Constructed' }}
                  onChange={changeGameType}
                />
              }
              importTile
              key={format}
              format={format}
              chosen={playerDeck}
              onChoose={choose}
            />
          </section>
        }
      >
        <SeatsPanel label="Next game">
          <div className={styles.matchupScroll}>
            <div className={styles.matchup} data-duel={!fourPlayer ? '' : undefined}>
              {commander && (
                <Segmented
                  label="Matchup"
                  value={table}
                  options={{
                    duel: 'Duel',
                    pod: 'Four players',
                    teams: <PreviewLabel>2 vs 2</PreviewLabel>,
                    archenemy: <PreviewLabel>Archenemy</PreviewLabel>,
                  }}
                  onChange={(value) => {
                    trackSetupAction('change-table', {
                      format: formatForTable(format, value),
                      players: value === 'duel' ? 2 : 4,
                    })
                    setTable(value)
                    onTableChange?.(value)
                  }}
                />
              )}
              <DeckSeat matchup {...mine} empty="Choose your deck">
                {bracket(mine.deck)}
              </DeckSeat>
              {opponents.map((opponent) => (
                <DeckSeat
                  matchup
                  key={opponent.seat}
                  {...opponent}
                  empty={duel === 'mirror' ? MIRROR : RANDOM}
                >
                  {bracket(opponent.deck)}
                </DeckSeat>
              ))}
            </div>
            <div className={styles.setupNotes}>
              <p className={styles.rules}>
                {archenemy ? (
                  '3 vs 1 · 60 life per side'
                ) : teams ? (
                  'Two-Headed Giant · 60 life per team'
                ) : (
                  <>
                    {' '}
                    {commander ? '40 life' : '20 life'} ·{' '}
                    {fourPlayer ? '3 computer opponents' : '1 computer opponent'}
                  </>
                )}
              </p>
              {deckError && (
                <p role="alert" className={styles.error}>
                  {deckError}
                </p>
              )}
              {browserAvailability.status === 'available' && hint && (
                <p className={`${styles.browserAvailability} ${styles.hint}`}>{hint}</p>
              )}
              {fourPlayer &&
                !tableInvite &&
                browserAvailability.status === 'available' &&
                installPlatform && (
                  <button
                    className={styles.install}
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => {
                      void requestInstall('four-player-setup', installPlatform, () =>
                        setInstallOpen(true),
                      )
                    }}
                  >
                    Add to Home Screen for more board space
                  </button>
                )}
              {installOpen && installPlatform && (
                <InstallGuide platform={installPlatform} onClose={() => setInstallOpen(false)} />
              )}
            </div>
          </div>
          <div className={styles.launch}>
            <button
              type="button"
              className="public-primary"
              disabled={
                !!tableInvite ||
                browserAvailability.status === 'unavailable' ||
                !usable ||
                (fourPlayer && podDecks.length !== 3) ||
                starting ||
                library.loadingDetail
              }
              aria-describedby={
                browserAvailability.status === 'unavailable' ? 'browser-availability' : undefined
              }
              onClick={() => {
                trackSetupAction('start', { format: matchFormat, players: fourPlayer ? 4 : 2 })
                onStartDefault(startConfig())
              }}
            >
              {tableInvite
                ? 'Leave the table to start a solo game'
                : starting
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
            {friends && (
              <a
                onClick={() => trackFriendClick('setup')}
                className={styles.friends}
                href={'/play/friends?format=' + matchFormat}
              >
                Play with a friend
              </a>
            )}
          </div>
        </SeatsPanel>
      </SeatsLayout>
    </div>
  )
}
