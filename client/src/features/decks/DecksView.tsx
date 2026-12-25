/** `/decks` lists every deck, and `/decks/:deckId` opens one on the deck screen over the list. */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from '@shared/router'
import { saveStoredDeck } from '@engine/runtime/gre-launch'
import { deckSizeProblem } from '@features/game-setup/deck-size'
import { setupPath } from '@features/game-setup/setup-game-start'
import { STORAGE_KEY_GAME_PLAYER } from '@shared/home'
import type { DeckDetail, DeckSummary } from '@shared/api/contracts'
import {
  trackDeckDeleted,
  trackDeckImportOpened,
  trackSetupDeckSelected,
} from '@shared/observability/analytics'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { Menu } from '@shared/ui/Menu'
import { DeckImportDialog } from '@shared/cards/DeckImportDialog'
import { COLOR_NAMES } from './DeckColors'
import type { DeckSession } from './deck-session'
import { DeckTile } from './DeckTile'
import { deckSummary, importedContent, matchesFilters, type DeckContent } from './deck-value'
import { useDecksSnapshot } from './decks-hooks'
import { decksStore } from './decks-store'
import { NEW_DECKS, OwnDeck, OtherDeckScreen } from './SavedDeckScreen'
import { isReadyMadeDeck, useReadyMadeDecks } from './ready-made-decks'
import tiles from './DeckTiles.module.css'
import styles from './DecksView.module.css'

const deckPath = (id: string) => `/decks/${encodeURIComponent(id)}`

export function DecksView({ initialDeckId: openId }: { initialDeckId?: string }) {
  const router = useRouter()
  const { navigate } = router
  const decks = useDecksSnapshot()
  const readyMade = useReadyMadeDecks(openId)
  const [importOpen, setImportOpen] = useState(false)
  /** A deck made here, which the address knows once it is saved. */
  const [made, setMade] = useState<DeckSession | null>(null)
  /** What the deck just deleted held. */
  const [deleted, setDeleted] = useState<DeckContent | null>(null)
  const undo = useRef<HTMLButtonElement>(null)
  /** The list is the page before the open deck. */
  const fromList = useRef(false)

  useEffect(() => {
    void decksStore.fetchDecks()
  }, [decks.accountId])
  useEffect(() => {
    // The deck went away with the focus.
    if (deleted && !openId) {
      undo.current?.focus()
    }
  }, [deleted, openId])

  const back = useCallback(() => {
    setMade(null)
    if (fromList.current) {
      fromList.current = false
      history.back()
    } else {
      navigate('/decks', true)
    }
  }, [navigate])

  function open(id: string) {
    fromList.current ||= !openId
    setDeleted(null)
    navigate(deckPath(id), Boolean(openId))
  }
  function make(deck: DeckContent) {
    setMade(decksStore.create(deck))
    open('new')
  }
  function play(deck: DeckDetail) {
    trackSetupDeckSelected({
      source: deck.userOwned ? 'saved' : 'starter',
      format: deck.hasCommander ? 'commander' : 'constructed',
      deckId: deck.id,
    })
    saveStoredDeck(STORAGE_KEY_GAME_PLAYER, deck)
    navigate(setupPath(deck))
  }
  async function remove(session: DeckSession) {
    const { id } = session.snapshot()
    const deck = await decksStore.remove(session)
    if (deck) {
      if (id) {
        trackDeckDeleted(id)
        setDeleted(deck)
      }
      back()
    }
  }

  const shown = (list: DeckSummary[]) => list.filter((deck) => matchesFilters(deck, decks))
  const own = shown(decks.decks)
  const bundled = shown(readyMade.decks.map(deckSummary))
  const loading = decks.loading || readyMade.loading
  const unsaved = decksStore.unsaved()?.snapshot()
  const grid = (list: DeckSummary[]) => (
    <div className={tiles.deckGrid}>
      {list.map((deck) => {
        const problem = deckSizeProblem(deck)
        return (
          <DeckTile
            key={deck.id}
            name={deck.name}
            cardCount={deck.cardCount}
            cover={deck.coverName}
            colors={deck.colors}
            about={problem ?? `${deck.cardCount} cards`}
            unfinished={problem !== null}
            onChoose={() => open(deck.id)}
          />
        )
      })}
    </div>
  )

  const readyMadeDeck = readyMade.decks.find((deck) => deck.id === openId)
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Decks</h1>
        <Menu label="New deck">
          {Object.entries(NEW_DECKS).map(([label, format]) => (
            <button
              key={label}
              type="button"
              onClick={() =>
                make({
                  name: 'New deck',
                  format,
                  cards: [],
                  sideboard: [],
                  commandZone: [],
                })
              }
            >
              {label}
            </button>
          ))}
        </Menu>
        <Button
          size="compact"
          onClick={() => {
            setImportOpen(true)
            trackDeckImportOpened('decks')
          }}
        >
          Import deck
        </Button>
      </header>
      {decks.error && (
        <p role="alert">
          {decks.error}{' '}
          <Button
            variant="secondary"
            size="compact"
            onClick={() => void decksStore.fetchDecks(true)}
          >
            Try again
          </Button>
        </p>
      )}
      {deleted && (
        <p role="status">
          {deleted.name} is deleted.{' '}
          <Button ref={undo} variant="secondary" size="compact" onClick={() => make(deleted)}>
            Undo
          </Button>
        </p>
      )}
      {!openId && unsaved?.id && (
        <p role="alert">
          The last changes to {unsaved.deck.name} are not saved.{' '}
          <Button variant="secondary" size="compact" onClick={() => open(unsaved.id!)}>
            Open it
          </Button>
        </p>
      )}
      <div className={styles.filters}>
        <TextField
          placeholder="Search decks"
          aria-label="Search decks"
          value={decks.searchQuery}
          onChange={(event) => decksStore.setSearchQuery(event.currentTarget.value)}
        />
        {[...'WUBRG'].map((color) => (
          <button
            key={color}
            type="button"
            aria-label={COLOR_NAMES[color]}
            aria-pressed={decks.colorFilter.has(color)}
            onClick={() => decksStore.toggleColor(color)}
          >
            <i className={`ms ms-cost ms-${color.toLowerCase()}`} aria-hidden="true" />
          </button>
        ))}
      </div>
      {own.length > 0 && (
        <section>
          <h2>Your decks</h2>
          {grid(own)}
        </section>
      )}
      {bundled.length > 0 && (
        <section>
          <h2>Ready-made decks</h2>
          {grid(bundled)}
        </section>
      )}
      {loading ? (
        <p role="status">Loading decks…</p>
      ) : (
        !own.length && !bundled.length && <p role="status">No decks match.</p>
      )}

      {openId &&
        (isReadyMadeDeck(openId) ? (
          <OtherDeckScreen
            deck={readyMadeDeck ?? null}
            about="Ready-made"
            back="Decks"
            onBack={back}
            onCopy={make}
            onPlay={play}
          />
        ) : (
          <OwnDeck
            id={openId}
            made={made}
            back="Decks"
            onBack={back}
            onPlay={play}
            onDuplicate={make}
            onDelete={(session) => void remove(session)}
            onKept={(id) => navigate(deckPath(id), true)}
          />
        ))}
      {importOpen && (
        <DeckImportDialog
          source="decks"
          destination="editor"
          onClose={() => setImportOpen(false)}
          onImport={({ name, deck }) => {
            setImportOpen(false)
            make(importedContent(name, deck, deck.commandZone.length ? 'Commander' : 'Timeless'))
          }}
        />
      )}
    </div>
  )
}
