import { useEffect, useRef, useState } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { deckSizeError, partitionByDeckSize } from '@features/game-setup/deck-size'
import { pastedDeck } from '@features/game-setup/pasted-deck'
import { startersFor } from '@features/game-setup/preconstructed'
import { deckFitsGameType } from '@features/game-setup/setup-game-start'
import type { DeckDetail } from '@shared/api/contracts'
import { DeckImportDialog, type ImportedDeck } from '@shared/cards/DeckImportDialog'
import { validateDecklist, type DecklistChecker } from '@shared/cards/parse-decklist'
import { artCropUrl, CARD_BACK_URL, scryfallUrl } from '@shared/cards/scryfall'
import { trackDeckImportOpened, type SetupDeckSource } from '@shared/observability/analytics'
import { cx } from '@shared/react/cx'
import { useRouter } from '@shared/router'
import { useAccountScope } from './account-scope'
import { importedContent } from './deck-value'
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
  others = [],
  checkDeck,
  onChecking,
  onChoose,
}: {
  format: 'commander' | 'constructed'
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
  const [importOpen, setImportOpen] = useState(false)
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
    void decksStore.fetchDecks()
  }, [library.accountId])
  const commander = format === 'commander'
  const starters = startersFor(format)
  const isStarter = (name: string) => starters.some((deck) => deck.name === starterName(name))
  const { playable, unplayable } = partitionByDeckSize(
    library.decks.filter((deck) => Boolean(deck.hasCommander) === commander),
  )
  const saved = playable.sort((a, b) => Number(isStarter(a.name)) - Number(isStarter(b.name)))
  const readyMade = starters.filter(
    (deck) => !saved.some(({ name }) => starterName(name) === deck.name),
  )

  function problem(deck: DeckDetail): string | null {
    if (Boolean(deck.hasCommander) !== commander) {
      return commander ? 'Choose a deck with a commander.' : 'Choose a deck without a commander.'
    }
    if (!deckFitsGameType(deck, format)) {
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

  async function chooseSaved(id: string): Promise<void> {
    const mine = newPick()
    const deck = await decksStore.fetchDeckDetail(id)
    if (!deck || mine !== pick.current) {
      return
    }
    // Decks save with any card. A solo game checks them as it starts, a table as they are chosen.
    if (checkDeck && !problem(deck)) {
      setError(null)
      setNotice(null)
      showChecking(true)
      const checked = await validateDecklist(deckDetailToGreDeck(deck)!, format, checkDeck)
      if (mine !== pick.current) {
        return
      }
      showChecking(false)
      if (!checked.ok) {
        setError(checked.errors[0]!)
        return
      }
    }
    choose(deck, 'saved')
  }

  async function importDeck({ name, deck }: ImportedDeck): Promise<void> {
    if (checkDeck || !library.accountId) {
      setImportOpen(false)
      choose(
        pastedDeck(name, deck),
        'imported',
        checkDeck
          ? 'This deck is for this game only.'
          : 'Ready for this game. Sign in to save decks to your library.',
      )
      return
    }
    const mine = ++pick.current
    const imported = await decksStore.saveDeck(
      decksStore.draft(importedContent(name, deck, commander ? 'Commander' : 'Timeless')),
    )
    if (!imported) {
      throw new Error('Your account changed. Import this deck again.')
    }
    setImportOpen(false)
    if (mine === pick.current) {
      choose(imported, 'imported', 'Imported and saved to your library.')
    }
  }

  return (
    <div className={styles.library}>
      {library.loading && <p role="status">Loading your decks…</p>}
      {checking && <p role="status">Checking this deck…</p>}
      {library.error && (
        <p role="alert">
          {library.error}{' '}
          <button type="button" onClick={() => void decksStore.fetchDecks(true)}>
            Try again
          </button>
        </p>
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
      <div className={styles.deckGrid}>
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
        <button
          type="button"
          className={styles.plainTile}
          onClick={() => {
            setError(null)
            setImportOpen(true)
            trackDeckImportOpened('setup')
          }}
          aria-label="Import a deck"
        >
          <span aria-hidden="true">+</span>Import deck
        </button>
        {saved.map((deck) => (
          <button
            type="button"
            key={deck.id}
            className={styles.deckTile}
            disabled={library.loadingDetail}
            aria-label={`${deck.name} ${deck.cardCount} cards`}
            aria-pressed={
              chosen?.id === deck.id ||
              (chosen?.userOwned === false && chosen.name === starterName(deck.name))
            }
            onClick={() => void chooseSaved(deck.id)}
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
        {unplayable.map(({ deck, problem }) => (
          <div
            key={deck.id}
            className={cx(styles.deckTile, styles.unplayable)}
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
                target={checkDeck && '_blank'}
                aria-label={`Open ${deck.name} in Decks`}
                onClick={(event) => {
                  if (
                    checkDeck ||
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
        {readyMade.map((deck) => (
          <button
            type="button"
            key={deck.id}
            className={styles.deckTile}
            aria-label={`${deck.name} ${deck.stats.totalCards} cards`}
            aria-pressed={chosen?.id === deck.id}
            onClick={() => choose(deck, 'starter')}
          >
            <img src={artCropUrl(scryfallUrl(deck.commandZone?.[0] ?? deck.cards[0]!))} alt="" />
            <div>
              <span className={styles.deckName}>{deck.name}</span>
              {!commander && <span>{deck.stats.totalCards} cards</span>}
            </div>
          </button>
        ))}
      </div>
      {importOpen && (
        <DeckImportDialog
          key={importScope}
          source="setup"
          checker={checkDeck}
          format={commander ? 'Commander' : 'Timeless'}
          destination="play"
          onClose={() => setImportOpen(false)}
          onImport={importDeck}
        />
      )}
    </div>
  )
}
