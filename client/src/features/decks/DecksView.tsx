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
import { ImportDeck, useImport } from './ImportDeck'
import { COLOR_NAMES } from './DeckColors'
import type { DeckSession } from './deck-session'
import { DeckTile } from './DeckTile'
import { deckSummary, matchesFilters, type DeckContent } from './deck-value'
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
  const { paste, anchor, open: showImport } = useImport('decks', !openId)
  /** A deck made here, which the address knows once it is saved. */
  const [made, setMade] = useState<DeckSession | null>(null)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState(false)
  const [deleted, setDeleted] = useState<string | null>(null)
  /** The list is the page before the open deck. */
  const fromList = useRef(false)

  useEffect(() => {
    void decksStore.fetchDecks()
  }, [decks.accountId])
  useEffect(() => {
    if (!deleted) {
      return
    }
    const timer = setTimeout(() => setDeleted(null), 3000)
    return () => clearTimeout(timer)
  }, [deleted])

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
  /** A new deck that was never saved has no address of its own. */
  function reopen(session: DeckSession) {
    const { id } = session.snapshot()
    if (!id) {
      setMade(session)
    }
    open(id ?? 'new')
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
  async function removeFromGrid(id: string) {
    setRemoving(true)
    setRemoveError(false)
    try {
      const session = await decksStore.open(id)
      if (decksStore.snapshot().accountId === decks.accountId) {
        await remove(session, false)
      }
    } catch {
      setRemoveError(true)
    } finally {
      setRemoving(false)
    }
  }

  async function remove(session: DeckSession, leaveDeck = true) {
    const { id } = session.snapshot()
    const deck = await decksStore.remove(session)
    if (deck) {
      if (id) {
        trackDeckDeleted(id)
        setDeleted(deck.name)
      }
      if (leaveDeck) {
        back()
      }
    }
  }

  const shown = (list: DeckSummary[]) => list.filter((deck) => matchesFilters(deck, decks))
  const own = shown(decks.decks)
  const bundled = shown(readyMade.decks.map(deckSummary))
  const loading = decks.loading || readyMade.loading
  const unsaved = decksStore.unsaved()
  const grid = (list: DeckSummary[], editable = false) => (
    <div className={tiles.deckGrid}>
      {list.map((deck) => {
        const problem = deckSizeProblem(deck)
        const poster = (
          <DeckTile
            key={deck.id}
            name={deck.name}
            cardCount={deck.cardCount}
            cover={deck.coverName}
            colors={deck.colors}
            about={problem ?? (deck.hasCommander ? 'Commander' : `${deck.cardCount} cards`)}
            unfinished={problem !== null}
            onChoose={() => open(deck.id)}
          />
        )
        if (!editable) {
          return poster
        }
        return (
          <div key={deck.id} className={styles.saved}>
            {poster}
            <Menu
              label={`Actions for ${deck.name}`}
              trigger={
                <button type="button" className={styles.more}>
                  •••
                </button>
              }
            >
              <button type="button" onClick={() => open(deck.id)}>
                Open deck
              </button>
              <button
                type="button"
                disabled={removing || decks.mutating}
                onClick={() => void removeFromGrid(deck.id)}
              >
                Delete
              </button>
            </Menu>
          </div>
        )
      })}
    </div>
  )

  const readyMadeDeck = readyMade.decks.find((deck) => deck.id === openId)
  return (
    <div className={styles.page}>
      <header className={styles.header}>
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
          ref={anchor}
          aria-expanded={paste !== null}
          aria-haspopup="dialog"
          variant="secondary"
          size="compact"
          onClick={() => {
            if (paste !== null) {
              history.back()
              return
            }
            showImport()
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
      {removeError && <p role="alert">Could not delete the deck. Try again.</p>}
      {deleted && (
        <p role="status" className={styles.deleted}>
          {deleted} is deleted.
        </p>
      )}
      {!openId && unsaved && (
        <p role="alert">
          The last changes to {unsaved.snapshot().deck.name} are not saved.{' '}
          <Button variant="secondary" size="compact" onClick={() => reopen(unsaved)}>
            Open it
          </Button>
        </p>
      )}
      {own.length > 0 && (
        <section>
          <h2>Your decks</h2>
          {grid(own, true)}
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
      {paste !== null && (
        <ImportDeck anchor={anchor} initial={paste} back="Decks" source="decks" onPlay={play} />
      )}
    </div>
  )
}
