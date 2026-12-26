import { useEffect, useRef, useState } from 'react'
import { SeatLine } from './SeatLine'
import { PodOpponents, podSeat } from './PodOpponents'
import { DuelOpponentPicker } from './DuelOpponentPicker'
import { SeatsLayout } from '@features/decks/DeckSurface'
import { useOpenDeck } from '@features/decks/open-seat'
import { useAccountScope } from '@features/decks/account-scope'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { decksStore } from '@features/decks/decks-store'
import { importedContent } from '@features/decks/deck-value'
import { DeckImportDialog, type ImportedDeck } from '@shared/cards/DeckImportDialog'
import { cardPicture } from '@shared/cards/card-picture'
import { scryfallUrl, artCropUrl, CARD_BACK_URL } from '@shared/cards/scryfall'
import type { DeckDetail, AiMode } from '@shared/api/contracts'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { GameTypeId } from './game-types'
import { PRECONSTRUCTED_DECKS, COMMANDER_DECKS } from './preconstructed'
import { pastedDeck } from './pasted-deck'
import { podLineup } from './pod-lineup'
import { deckFitsGameType, pickedDeckPlayable } from './setup-game-start'
import { partitionByDeckSize } from './deck-size'
import { Button } from '@shared/ui/Button'
import { Segmented } from '@shared/ui/Segmented'
import { useRouter } from '@shared/router'
import {
  trackDeckImportOpened,
  trackSetupDeckSelected,
  type SetupDeckSource,
} from '@shared/observability/analytics'
import styles from './GameSetup.module.css'

export interface GameStartConfig {
  gameType: GameTypeId
  seed?: number
  format?: string
  mode: 'play'
  deckList?: string
  opponentMode?: AiMode
  opponentDeckList?: string
  additionalAiDecks?: string[]
  deck1List?: string
  deck2List?: string
}

export function GameSetup({
  initialGameType = 'commander',
  onRetryBrowser,
  playerDeck,
  opponentDeck,
  onBrowseOpponentDecks,
  onChooseOpponentDeck,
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
  opponentDeck: DeckDetail | null
  onBrowseOpponentDecks: () => void
  onChooseOpponentDeck: (deck: DeckDetail) => void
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
  const [importOpen, setImportOpen] = useState(false)
  const [aiMode, setAiMode] = useState<AiMode>('random')
  const [fourPlayer, setFourPlayer] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const library = useDecksSnapshot()
  const router = useRouter()
  const importScope = useAccountScope(library.accountId)
  const [pod, setPod] = useState<{ scope: number; picks: Record<number, DeckDetail> }>({
    scope: importScope,
    picks: {},
  })
  const opponentPicks = pod.scope === importScope ? pod.picks : {}
  useEffect(() => {
    void decksStore.fetchDecks()
  }, [library.accountId])
  const commander = gameType === 'commander'
  const readyDecks = commander ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
  const playerCommander = playerDeck?.commandZone?.[0]?.name
  const podDecks = podLineup(COMMANDER_DECKS, playerCommander, opponentPicks)
  const isReadyMade = (name: string) =>
    readyDecks.some((deck) => deck.name === name.replace(/^Pauper /, ''))
  const librarySizes = partitionByDeckSize(
    library.decks.filter((deck) => Boolean(deck.hasCommander) === commander),
  )
  const visibleDecks = librarySizes.playable.sort(
    (a, b) => Number(isReadyMade(a.name)) - Number(isReadyMade(b.name)),
  )
  const bundledDecks = readyDecks.filter(
    (deck) => !visibleDecks.some((saved) => saved.name.replace(/^Pauper /, '') === deck.name),
  )
  const usable = pickedDeckPlayable(playerDeck, gameType, library.decks)
  const selectedStarter =
    commander && playerDeck?.userOwned
      ? COMMANDER_DECKS.find((deck) => deck.name === playerDeck.name)
      : undefined
  const offersCurrentList =
    selectedStarter &&
    selectedStarter.content?.trim().replace(/\n+/g, '\n') !==
      playerDeck?.content?.trim().replace(/\n+/g, '\n')
  const opponentUsable = deckFitsGameType(opponentDeck, gameType)
  const open = useOpenDeck([
    { seat: 'mine', owner: 'Your deck', deck: usable ? playerDeck : null },
    ...(fourPlayer
      ? podDecks.map(podSeat)
      : aiMode === 'pick'
        ? [
            {
              seat: 'opponent',
              owner: 'Opponent’s deck',
              deck: opponentUsable ? opponentDeck : null,
            },
          ]
        : []),
  ])
  const cover =
    playerDeck?.commandZone?.[0] ??
    playerDeck?.cards.find((card) => !/^(Forest|Mountain|Plains|Island|Swamp)$/.test(card.name)) ??
    playerDeck?.cards[0]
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
    const random = readyDecks[Math.floor(Math.random() * readyDecks.length)]!
    return {
      gameType,
      mode: 'play',
      opponentMode: aiMode,
      ...(aiMode === 'random' ? { opponentDeckList: random.content! } : {}),
    }
  }

  function choose(deck: DeckDetail, source: SetupDeckSource) {
    formatSelections.current[gameType] = deck
    trackSetupDeckSelected({ source, format: gameType, deckId: deck.id })
    onChooseDeck(deck)
    setError(null)
    setNotice(null)
  }

  async function chooseDeckDetail(deckId: string): Promise<void> {
    const deck = await decksStore.fetchDeckDetail(deckId)
    if (deck) {
      choose(deck, 'saved')
    }
  }

  function changeGameType(type: GameTypeId) {
    if (usable) {
      formatSelections.current[gameType] = playerDeck
    }
    setGameType(type)
    setFourPlayer(false)
    setAiMode('random')
    onGameTypeChange?.(type)
    onShowDeck(
      formatSelections.current[type] ??
        (type === 'commander' ? COMMANDER_DECKS[0]! : PRECONSTRUCTED_DECKS[0]!),
    )
    setError(null)
    setNotice(null)
    setImportOpen(false)
  }

  async function importDeck({ name, deck }: ImportedDeck): Promise<void> {
    if (!library.accountId) {
      choose(pastedDeck(name, deck), 'imported')
      setImportOpen(false)
      setNotice('Ready for this game. Sign in to save decks to your library.')
      return
    }
    const saved = await decksStore.saveDeck(
      decksStore.draft(importedContent(name, deck, commander ? 'Commander' : 'Timeless')),
    )
    if (!saved) {
      throw new Error('Your account changed. Import this deck again.')
    }
    choose(saved, 'imported')
    setImportOpen(false)
    setNotice('Imported and saved to your library.')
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
          value={commander ? 'commander' : 'constructed'}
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
        main={
          <section aria-label="Choose your deck">
            <div className={styles.library}>
              {library.loading && <p role="status">Loading your decks…</p>}
              {library.error && (
                <p role="alert">
                  {library.error}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      void decksStore.fetchDecks(true)
                    }}
                  >
                    Try again
                  </button>
                </p>
              )}
              <div className={styles.deckGrid}>
                <button
                  type="button"
                  className={styles.importTile}
                  onClick={() => {
                    setError(null)
                    setImportOpen(true)
                    trackDeckImportOpened('setup')
                  }}
                  aria-label="Import a deck"
                >
                  <span aria-hidden="true">+</span>Import deck
                </button>
                {visibleDecks.map((deck) => (
                  <button
                    type="button"
                    key={deck.id}
                    className={styles.deckTile}
                    disabled={library.loadingDetail}
                    aria-label={`${deck.name} ${deck.cardCount} cards`}
                    aria-pressed={
                      playerDeck?.id === deck.id ||
                      (playerDeck?.userOwned === false &&
                        playerDeck.name === deck.name.replace(/^Pauper /, ''))
                    }
                    onClick={() => void chooseDeckDetail(deck.id)}
                  >
                    <img
                      src={artCropUrl(
                        deck.coverName ? scryfallUrl({ name: deck.coverName }) : CARD_BACK_URL,
                      )}
                      alt=""
                    />
                    <div>
                      <span className={styles.deckName}>{deck.name}</span>
                      {!commander && <span>{deck.cardCount} cards</span>}
                    </div>
                  </button>
                ))}
                {librarySizes.unplayable.map(({ deck, problem }) => (
                  <div
                    key={deck.id}
                    className={`${styles.deckTile} ${styles.unplayable}`}
                    role="group"
                    aria-label={`${deck.name} can't be played yet: ${problem}`}
                  >
                    <img
                      src={artCropUrl(
                        deck.coverName ? scryfallUrl({ name: deck.coverName }) : CARD_BACK_URL,
                      )}
                      alt=""
                    />
                    <div>
                      <span className={styles.deckName}>{deck.name}</span>
                      <span>Can’t play yet · {problem}</span>
                      <a
                        href={`/decks/${encodeURIComponent(deck.id)}`}
                        aria-label={`Open ${deck.name} in Decks`}
                        onClick={(event) => {
                          if (
                            event.button ||
                            event.metaKey ||
                            event.ctrlKey ||
                            event.shiftKey ||
                            event.altKey
                          ) {
                            return
                          }
                          event.preventDefault()
                          router.navigate(event.currentTarget.getAttribute('href')!)
                        }}
                      >
                        Open in Decks
                      </a>
                    </div>
                  </div>
                ))}
                {bundledDecks.map((deck) => (
                  <button
                    type="button"
                    key={deck.id}
                    className={styles.deckTile}
                    aria-label={`${deck.name} ${deck.stats.totalCards} cards`}
                    aria-pressed={playerDeck?.id === deck.id}
                    onClick={() => choose(deck, 'starter')}
                  >
                    <img
                      src={artCropUrl(scryfallUrl(deck.commandZone?.[0] ?? deck.cards[0]!))}
                      alt=""
                    />
                    <div>
                      <span className={styles.deckName}>{deck.name}</span>
                      {!commander && <span>{deck.stats.totalCards} cards</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
            {importOpen && (
              <DeckImportDialog
                key={importScope}
                source="setup"
                format={commander ? 'Commander' : 'Timeless'}
                destination="play"
                onClose={() => setImportOpen(false)}
                onImport={importDeck}
              />
            )}
            {!importOpen && error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className={styles.notice} role="status">
                {notice}
              </p>
            )}
          </section>
        }
      >
        <aside
          className={styles.matchup}
          aria-label="Next game"
          data-four-player={fourPlayer || undefined}
        >
          <h2>Your next game</h2>
          <div className={styles.seat}>
            <div className={styles.selectedDeck}>
              {cover && usable ? (
                <img src={cardPicture(scryfallUrl(cover))} alt={cover.name} />
              ) : (
                <div className={styles.emptyCard} aria-hidden="true">
                  F
                </div>
              )}
              <div>
                <span className={styles.caption}>Your deck</span>
                <h3>{usable ? playerDeck.name : 'Choose your deck'}</h3>
                {!usable && <p>Pick a deck from the list.</p>}
                {usable && !commander && <p>{playerDeck.stats.totalCards} cards</p>}
              </div>
            </div>
            {usable && (
              <SeatLine
                seat="mine"
                owner="Your deck"
                deck={playerDeck}
                compare={fourPlayer || (aiMode === 'pick' && opponentUsable)}
              />
            )}
          </div>
          {commander && (
            <label className={styles.opponent}>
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
          {fourPlayer ? (
            <PodOpponents
              key={importScope}
              decks={podDecks}
              hasSavedDecks={librarySizes.playable.length > 0}
              onChoose={(seat, deck) =>
                setPod({ scope: importScope, picks: { ...opponentPicks, [seat]: deck } })
              }
            />
          ) : (
            <DuelOpponentPicker
              mode={aiMode}
              onModeChange={setAiMode}
              readyMade={readyDecks}
              selected={opponentUsable ? opponentDeck : null}
              hasSavedDecks={librarySizes.playable.length + librarySizes.unplayable.length > 0}
              onChoose={onChooseOpponentDeck}
              onBrowse={onBrowseOpponentDecks}
            />
          )}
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
              library.loadingDetail ||
              (!fourPlayer && aiMode === 'pick' && !opponentUsable)
            }
            aria-describedby={
              browserAvailability.status === 'unavailable' ? 'browser-availability' : undefined
            }
            onClick={() => {
              setError(null)
              onStartDefault(startConfig())
            }}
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
        </aside>
      </SeatsLayout>
    </div>
  )
}
