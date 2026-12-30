import { type ReactNode, useEffect, useRef, useState } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { commanderFormat, deckSizeError, partitionByDeckSize } from '@features/game-setup/deck-size'
import { startersFor } from '@features/game-setup/preconstructed'
import { deckFitsGameType } from '@features/game-setup/setup-game-start'
import { useConstructedDecks } from '@features/game-setup/use-constructed-decks'
import { DECK_SIZES } from './deck-changes'
import type { DeckDetail } from '@shared/api/contracts'
import { ImportDeck, useImport } from './ImportDeck'
import { parseDecklist, validateDecklist, type DecklistChecker } from '@shared/cards/parse-decklist'
import { Button } from '@shared/ui/Button'
import { DeckTile } from './DeckTile'
import { useReadyMadeDecks } from './ready-made-decks'
import { trackDeckImportOpened, type SetupDeckSource } from '@shared/observability/analytics'

import { useRouter } from '@shared/router'
import { useAccountScope } from './account-scope'
import { useDecksSnapshot } from './decks-hooks'
import { decksStore } from './decks-store'
import styles from './DeckTiles.module.css'

const LONGEST_LIST = 100_000

/** Saved copies of the older starters carry this word in front of the name. */
const starterName = (name: string) => name.replace(/^Pauper /, '')

/** Every way to choose a seat's deck: saved and ready-made decks, and a pasted list. */
export function DeckTiles({
  format,
  chosen,
  controls,
  savedTiles,
  importTile = false,
  others = [],
  checkDeck,
  onChecking,
  onChoose,
}: {
  controls?: ReactNode
  savedTiles?: (choose: (deck: DeckDetail) => void) => ReactNode
  importTile?: boolean
  format: 'commander' | 'constructed' | 'draft'
  chosen: DeckDetail | null
  /** Choices that are not decks, such as a random one. */
  others?: { label: string; chosen: boolean; onChoose: () => void }[]
  /**
   * How a friend's table checks a list. A deck pasted there is for the table only, and links must
   * not leave the page.
   */
  checkDeck?: DecklistChecker
  /** Says when a chosen deck is being checked, so nothing starts with the one before it. */
  onChecking?: (checking: boolean) => void
  /** Takes the deck, or says why it cannot. */
  onChoose: (deck: DeckDetail, source: SetupDeckSource) => string | void
}) {
  const container = useRef<HTMLDivElement>(null)
  const importSource = checkDeck ? null : 'setup'
  const { paste, anchor, open: showImport } = useImport(importSource, true, container)
  const tile = useRef<HTMLButtonElement>(null)
  const [tileVisible, setTileVisible] = useState(false)
  useEffect(() => {
    if (!tile.current || paste !== null) {
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => setTileVisible(entry!.intersectionRatio >= 0.6),
      { threshold: 0.6 },
    )
    observer.observe(tile.current)
    return () => observer.disconnect()
  }, [importTile, paste])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  function showChecking(now: boolean) {
    setChecking(now)
    onChecking?.(now)
  }
  useEffect(() => () => onChecking?.(false), [onChecking])
  const library = useDecksSnapshot()
  const importScope = useAccountScope(library.accountId)
  const router = useRouter()
  // A deck that finishes loading or saving late must not undo a newer choice or one left behind.
  const pick = useRef(0)
  useEffect(() => () => void pick.current++, [])
  const take = useRef(onChoose)
  useEffect(() => {
    take.current = onChoose
  })
  useEffect(() => {
    if (format !== 'draft') {
      void decksStore.fetchDecks()
    }
  }, [library.accountId, format])
  const chosenId = chosen && decksStore.currentId(chosen.id)
  const commander = format === 'commander'
  const draft = format === 'draft'
  const bundled = useReadyMadeDecks(undefined).decks
  const starters = startersFor(format)
  const challenges = useConstructedDecks(format === 'constructed')
  const isStarter = (name: string) => starters.some((deck) => deck.name === starterName(name))
  const { playable, unplayable } = partitionByDeckSize(
    draft ? [] : library.decks.filter((deck) => commanderFormat(deck) === commander),
  )
  const saved = playable.sort((a, b) => Number(isStarter(a.name)) - Number(isStarter(b.name)))
  const readyMade = starters.filter(
    (deck) => !saved.some(({ name }) => starterName(name) === deck.name),
  )

  function startImport(method: 'button' | 'tile') {
    setError(null)
    if (paste !== null) {
      history.back()
      return
    }
    showImport()
    if (importSource) {
      trackDeckImportOpened(importSource, method)
    }
  }

  function problem(deck: DeckDetail): string | null {
    if (commanderFormat(deck) !== commander) {
      return commander ? 'Choose a deck with a commander.' : 'Choose a deck without a commander.'
    }
    if (format === 'draft') {
      if (deck.stats.totalCards < DECK_SIZES.limited) {
        return `Limited decks need at least ${DECK_SIZES.limited} main-deck cards.`
      }
    } else if (!deckFitsGameType(deck, format)) {
      return deckSizeError(deck)
    }
    const list = deckDetailToGreDeck(deck)
    return !list || list.length > LONGEST_LIST
      ? 'This list is empty or too long. Choose another deck.'
      : null
  }

  /** Leaves behind a choice still loading or being checked. */
  function newPick(): number {
    showChecking(false)
    return ++pick.current
  }

  function choose(deck: DeckDetail, source: SetupDeckSource, says: string | null = null) {
    newPick()
    const wrong = problem(deck) ?? take.current(deck, source) ?? null
    setError(wrong)
    setNotice(wrong ? null : says)
  }

  function readyMadeGroup(title: string, decks: DeckDetail[], descriptions = false) {
    return decks.length ? (
      <>
        <h2 className={styles.group}>{title}</h2>
        <div className={styles.deckGrid}>
          {decks.map((deck) => {
            const full = bundled.find((d) => d.id === deck.id)
            return (
              <DeckTile
                key={deck.id}
                name={deck.name}
                cardCount={deck.stats.totalCards}
                colors={full?.colors ?? deck.colors}
                cover={(deck.commandZone?.[0] ?? full?.cards[0] ?? deck.cards[0])?.name}
                about={
                  commander
                    ? 'Commander'
                    : (descriptions && deck.description) || `${deck.stats.totalCards} cards`
                }
                chosen={chosen?.id === deck.id}
                onChoose={() => choose(deck, 'starter')}
              />
            )
          })}
        </div>
      </>
    ) : null
  }

  async function chooseSaved(id: string): Promise<void> {
    const mine = newPick()
    const deck = await decksStore.fetchDeckDetail(id)
    if (!deck || mine !== pick.current) {
      return
    }
    await checkSaved(deck, mine)
  }

  async function checkSaved(deck: DeckDetail, mine: number) {
    // Decks save with any card. A solo game checks them as it starts, a table as they are chosen.
    if (checkDeck && !problem(deck)) {
      setError(null)
      setNotice(null)
      showChecking(true)
      // Resolve a Limited list like a paste. The ordinary saved-deck check infers
      // Constructed copy limits for lists without a commander.
      const text = deckDetailToGreDeck(deck)!
      let errors: string[]
      if (draft) {
        const read = await parseDecklist(text, checkDeck, 'Limited')
        errors = read.ok ? read.problems : read.errors
      } else {
        const checked = await validateDecklist(text, format, checkDeck)
        errors = checked.ok ? [] : checked.errors
      }
      if (mine !== pick.current) {
        return
      }
      showChecking(false)
      if (errors.length) {
        setError(errors[0]!)
        return
      }
    }
    choose(deck, 'saved')
  }

  return (
    <div ref={container} className={styles.library}>
      <div className={styles.tools}>
        {controls}
        {!tileVisible && (
          <Button
            ref={anchor}
            aria-expanded={paste !== null}
            aria-haspopup="dialog"
            variant="secondary"
            size="compact"
            onClick={() => startImport('button')}
          >
            Import deck
          </Button>
        )}
      </div>
      <div className={styles.collection}>
        {!draft && library.loading && (
          <span className={styles.loading} role="status">
            Loading your decks…
          </span>
        )}
        {checking && <p role="status">Checking this deck…</p>}
        {!draft && library.error && (
          <p role="alert">
            {library.error}{' '}
            <button type="button" onClick={() => void decksStore.fetchDecks(true)}>
              Try again
            </button>
          </p>
        )}
        {paste === null && error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}
        {others.length > 0 && (
          <div className={styles.choices}>
            {others.map((other) => (
              <button
                key={other.label}
                type="button"
                className={styles.plainTile}
                aria-pressed={other.chosen}
                onClick={() => {
                  newPick()
                  other.onChoose()
                }}
              >
                {other.label}
              </button>
            ))}
          </div>
        )}
        {(savedTiles || importTile || saved.length > 0 || unplayable.length > 0) && (
          <>
            <h2 className={styles.group}>Your decks</h2>
            <div className={styles.deckGrid}>
              {savedTiles?.((deck) => void checkSaved(deck, newPick()))}
              {saved.map((deck) => (
                <DeckTile
                  key={deck.id}
                  name={deck.name}
                  cover={deck.coverName}
                  printing={deck.coverPrinting}
                  colors={deck.colors}
                  cardCount={deck.cardCount}
                  about={commander ? 'Commander' : `${deck.cardCount} cards`}
                  disabled={library.loadingDetail}
                  chosen={
                    chosenId === deck.id ||
                    (chosen?.userOwned === false && chosen.name === starterName(deck.name))
                  }
                  onChoose={() => void chooseSaved(deck.id)}
                />
              ))}
              {unplayable.map(({ deck, problem }) => (
                <DeckTile
                  key={deck.id}
                  name={deck.name}
                  cover={deck.coverName}
                  printing={deck.coverPrinting}
                  colors={deck.colors}
                  cardCount={deck.cardCount}
                  unfinished
                  about={problem}
                  onChoose={() => {
                    const url = '/decks/' + encodeURIComponent(deck.id)
                    if (checkDeck) {
                      window.open(url, '_blank', 'noopener')
                    } else {
                      router.navigate(url)
                    }
                  }}
                />
              ))}
              {importTile && (
                <button
                  ref={tile}
                  type="button"
                  className={`${styles.deckTile} ${styles.importTile}`}
                  aria-haspopup="dialog"
                  aria-expanded={paste !== null && tileVisible}
                  onClick={() => startImport('tile')}
                >
                  <svg aria-hidden="true" width="40" height="40" viewBox="0 0 40 40">
                    <path
                      d="M20 4v32M4 20h32"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  Import deck
                </button>
              )}
            </div>
          </>
        )}
        {readyMadeGroup('Ready-made decks', readyMade)}
        {challenges.status === 'ready' && readyMadeGroup('Challenge decks', challenges.decks, true)}
      </div>
      {paste !== null && (
        <ImportDeck
          anchor={tileVisible ? tile : anchor}
          initial={paste}
          key={importScope}
          back={checkDeck ? 'Table' : 'Play'}
          source={importSource}
          checker={checkDeck}
          format={commander ? 'Commander' : draft ? 'Limited' : 'Timeless'}
          onPlay={(deck) => choose(deck, 'imported')}
        />
      )}
    </div>
  )
}
