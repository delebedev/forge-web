import { useEffect, useRef, useState } from 'react'
import { useAccountScope } from '@features/decks/account-scope'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { decksStore } from '@features/decks/decks-store'
import { importedContent } from '@features/decks/deck-value'
import { DeckImportDialog, type ImportedDeck } from '@shared/cards/DeckImportDialog'
import { scryfallUrl, artCropUrl, CARD_BACK_URL } from '@shared/cards/scryfall'
import type { DeckDetail, AiMode } from '@shared/api/contracts'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { GameTypeId } from './game-types'
import { PRECONSTRUCTED_DECKS, COMMANDER_DECKS, pastedDeck } from './preconstructed'
import { deckFitsGameType, pickedDeckPlayable } from './setup-game-start'
import { partitionByDeckSize } from './deck-size'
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
  initialAiMode = 'random',
  onRetryBrowser,
  playerDeck,
  opponentDeck,
  onPickDeck,
  onChooseDeck,
  onStartDefault,
  onGameTypeChange,
  deckError,
  starting = false,
  browserAvailability,
}: {
  initialGameType?: GameTypeId
  initialAiMode?: AiMode
  onRetryBrowser?: () => void
  playerDeck: DeckDetail | null
  opponentDeck: DeckDetail | null
  onPickDeck: (slot: 'player' | 'opponent') => void
  onChooseDeck: (deck: DeckDetail) => void
  onStartDefault: (config: GameStartConfig) => void
  onGameTypeChange?: (type: GameTypeId) => void
  deckError?: string | null
  starting?: boolean
  browserAvailability: { status: 'available' } | { status: 'unavailable'; message: string }
}) {
  const [gameType, setGameType] = useState<GameTypeId>(initialGameType)
  const [importOpen, setImportOpen] = useState(false)
  const [aiMode, setAiMode] = useState<AiMode>(initialAiMode)
  const [fourPlayer, setFourPlayer] = useState(
    () =>
      initialGameType === 'commander' &&
      typeof location !== 'undefined' &&
      new URLSearchParams(location.search).get('pod') === '1',
  )
  const [opponentPicks, setOpponentPicks] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const library = useDecksSnapshot()
  const router = useRouter()
  const importScope = useAccountScope(library.accountId)
  useEffect(() => {
    void decksStore.fetchDecks()
  }, [library.accountId])
  const commander = gameType === 'commander'
  const readyDecks = commander ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
  const playerCommander = playerDeck?.commandZone?.[0]?.name
  const chosen = [0, 1, 2].map((seat) =>
    COMMANDER_DECKS.find((deck) => deck.id === opponentPicks[seat]),
  )
  const recommended = COMMANDER_DECKS.filter(
    (deck) => deck.commandZone?.[0]?.name !== playerCommander,
  )
  const lineup = chosen.map(
    (pick, seat) => pick ?? (!chosen.includes(recommended[seat]) ? recommended[seat] : undefined),
  )
  const alternatives = recommended.filter((deck) => !lineup.includes(deck))
  const podDecks = lineup.map((deck) => deck ?? alternatives.shift()).filter((deck) => deck != null)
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
  const cover =
    playerDeck?.commandZone?.[0] ??
    playerDeck?.cards.find((card) => !/^(Forest|Mountain|Plains|Island|Swamp)$/.test(card.name)) ??
    playerDeck?.cards[0]
  const opponentDeckList = opponentUsable ? deckDetailToGreDeck(opponentDeck) : null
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
      void decksStore.fetchDeckDetail(saved.id).then((deck) => deck && onChooseDeck(deck))
    }
  }, [library.decks, playerDeck, onChooseDeck])

  function startConfig(): GameStartConfig {
    if (fourPlayer) {
      return {
        gameType: 'commander',
        mode: 'play',
        opponentDeckList: podDecks[0]!.content!,
        additionalAiDecks: podDecks.slice(1).map((deck) => deck.content!),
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
    onChooseDeck(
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
      <header className={styles.heading}>
        <div>
          <h1>What are you playing?</h1>
          <p>Choose a deck or bring your own.</p>
        </div>
        <div className={styles.formats} aria-label="Game format">
          {(['commander', 'constructed'] as const).map((type) => (
            <button
              type="button"
              key={type}
              aria-pressed={gameType === type}
              onClick={() => changeGameType(type)}
            >
              {type === 'constructed' ? 'Constructed' : 'Commander'}
            </button>
          ))}
        </div>
      </header>
      <div className={styles.layout}>
        <section className={styles.collection} aria-label="Choose your deck">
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
                    src={
                      deck.coverName
                        ? artCropUrl(scryfallUrl({ name: deck.coverName }))
                        : CARD_BACK_URL
                    }
                    alt=""
                  />
                  <div>
                    <span className={styles.deckName}>{deck.name}</span>
                    <span>{deck.cardCount} cards</span>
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
                    src={
                      deck.coverName
                        ? artCropUrl(scryfallUrl({ name: deck.coverName }))
                        : CARD_BACK_URL
                    }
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
                    <span>{deck.stats.totalCards} cards</span>
                  </div>
                </button>
              ))}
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
        <aside
          className={styles.matchup}
          aria-label="Next game"
          data-four-player={fourPlayer || undefined}
        >
          <h2>Your next game</h2>
          <div className={styles.selectedDeck}>
            {cover && usable ? (
              <img src={scryfallUrl(cover)} alt={cover.name} />
            ) : (
              <div className={styles.emptyCard} aria-hidden="true">
                F
              </div>
            )}
            <div>
              <span className={styles.caption}>Your deck</span>
              <h3>{usable ? playerDeck.name : 'Choose your deck'}</h3>
              <p>
                {usable ? `${playerDeck.stats.totalCards} cards` : 'Pick a deck from the list.'}
              </p>
            </div>
          </div>
          {usable && (
            <details className={styles.deckList}>
              <summary>View deck list</summary>
              {offersCurrentList && (
                <button type="button" onClick={() => choose(selectedStarter, 'starter')}>
                  Play the current starter list
                </button>
              )}
              <pre>{deckDetailToGreDeck(playerDeck)}</pre>
            </details>
          )}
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
            <fieldset className={styles.lineup}>
              <legend>Opposing commanders</legend>
              {podDecks.map((deck, seat) => (
                <label className={styles.opponent} key={seat}>
                  Opponent {seat + 1}
                  <select
                    value={deck.id}
                    onChange={(event) => {
                      const id = event.target.value
                      setOpponentPicks((picks) => ({ ...picks, [seat]: id }))
                    }}
                  >
                    {COMMANDER_DECKS.map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {choice.commandZone?.[0]?.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
          ) : (
            <label className={styles.opponent}>
              AI opponent
              <select value={aiMode} onChange={(e) => setAiMode(e.target.value as AiMode)}>
                <option value="random">A random ready-made deck</option>
                <option value="mirror">Play against the same deck</option>
                <option value="pick">Choose an opponent deck</option>
              </select>
            </label>
          )}
          {!fourPlayer && aiMode === 'pick' && (
            <>
              <button
                type="button"
                className={styles.pickOpponent}
                onClick={() => onPickDeck('opponent')}
              >
                {opponentUsable ? opponentDeck.name : 'Choose opponent deck'}
              </button>
              {opponentDeckList && (
                <details className={styles.deckList} aria-label="Opponent deck list">
                  <summary>View opponent deck list</summary>
                  <pre>{opponentDeckList}</pre>
                </details>
              )}
            </>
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
      </div>
    </div>
  )
}
