/**
 * Container for `/decks` and `/decks/:deckId`. Owns the browse/edit mode
 * switch, deck selection, and the create/edit/import entry points. Ready-made
 * decks open for everyone; adding a deck leads to sign-in without an account.
 */

import { useEffect, useRef, useState } from 'react'
import { useRouter } from '@shared/router'
import { decksStore } from '@features/decks/decks-store'
import type { DeckSummary, DeckCard, DeckDetail } from '@shared/api/contracts'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { useAccountScope } from '@features/decks/account-scope'
import {
  trackDeckDeleted,
  trackDeckImportOpened,
  trackDeckSaved,
} from '@shared/observability/analytics'
import { CardHoverPreview } from '@shared/cards/CardHoverPreview'
import { Button } from '@shared/ui/Button'
import { DeckList } from './DeckList'
import { DeckDetailPane } from './DeckDetailPane'
import { DeckEditor } from './DeckEditor'
import { DeckImportDialog, type ImportedDeck } from '@shared/cards/DeckImportDialog'
import styles from './DecksView.module.css'
import { deckSummary, importedContent, type DeckDraft } from './deck-value'
import { isReadyMadeDeck, useReadyMadeDecks } from './ready-made-decks'

function matchesFilters(deck: DeckSummary, search: string, colors: ReadonlySet<string>): boolean {
  const query = search.toLowerCase().trim()
  return (
    (deck.name.toLowerCase().includes(query) ||
      (deck.description?.toLowerCase().includes(query) ?? false)) &&
    [...colors].every((color) => deck.colors.includes(color))
  )
}

export function DecksView({ initialDeckId }: { initialDeckId?: string }) {
  const router = useRouter()
  const decks = useDecksSnapshot()
  const importScope = useAccountScope(decks.accountId)
  const viewGeneration = useRef(0)

  const [mode, setMode] = useState<'browse' | 'edit'>('browse')
  const [editSeed, setEditSeed] = useState<DeckDraft | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [hoveredCard, setHoveredCard] = useState<DeckCard | null>(null)
  const [tooltipY, setTooltipY] = useState(0)

  const readyMade = useReadyMadeDecks()
  const readyMadeOpen = isReadyMadeDeck(initialDeckId)
  const selectedDeck = readyMadeOpen
    ? (readyMade.decks.find((deck) => deck.id === initialDeckId) ?? null)
    : decks.selectedDeck
  const visible = (list: DeckSummary[]) =>
    list.filter((deck) => matchesFilters(deck, decks.searchQuery, decks.colorFilter))

  useEffect(() => {
    const generation = viewGeneration
    generation.current++
    void decksStore.fetchDecks()
    if (isReadyMadeDeck(initialDeckId)) {
      decksStore.closeDeck()
    } else if (initialDeckId && decksStore.snapshot().selectedDeck?.id !== initialDeckId) {
      void decksStore.fetchDeckDetail(initialDeckId)
    }
    return () => {
      generation.current++
    }
  }, [initialDeckId, decks.accountId])

  function selectDeck(deck: DeckSummary): void {
    viewGeneration.current++
    const path = `/decks/${encodeURIComponent(deck.id)}`
    if (router.path !== path) {
      router.navigate(path, true)
    } else if (!isReadyMadeDeck(deck.id)) {
      void decksStore.fetchDeckDetail(deck.id)
    }
  }

  function handleCardHover(card: DeckCard | null, y: number): void {
    setHoveredCard(card)
    setTooltipY(y)
  }

  function handleEdit(): void {
    viewGeneration.current++
    if (!decks.selectedDeck) {
      return
    }
    setEditSeed(decksStore.draft(decks.selectedDeck))
    setMode('edit')
  }

  async function handleDelete(deck: DeckDetail): Promise<void> {
    const generation = viewGeneration.current
    const ok = await decksStore.deleteDeck(deck.id)
    if (ok && generation === viewGeneration.current) {
      trackDeckDeleted(deck.id)
      router.navigate('/decks', true)
    }
  }

  /** Adding a deck needs an account; sign-in returns to the page it was asked from. */
  function signInToAdd(): boolean {
    if (decks.accountId) {
      return false
    }
    router.navigate(`/login?returnTo=${encodeURIComponent(router.path)}`)
    return true
  }

  function handleNewDeck(): void {
    if (signInToAdd()) {
      return
    }
    viewGeneration.current++
    setEditSeed(decksStore.draft())
    setMode('edit')
  }

  function handleOpenImport(): void {
    if (signInToAdd()) {
      return
    }
    setImportOpen(true)
    trackDeckImportOpened('decks')
  }

  function handleImport({ name, deck }: ImportedDeck): void {
    viewGeneration.current++
    setEditSeed(
      decksStore.draft(
        importedContent(name, deck, deck.commandZone.length ? 'Commander' : 'Timeless'),
      ),
    )
    setImportOpen(false)
    setMode('edit')
  }

  async function handleSave(draft: DeckDraft): Promise<void> {
    const generation = viewGeneration.current
    const saved = await decksStore.saveDeck(draft)
    if (!saved) {
      throw new Error('Your account changed. Reopen this deck before saving.')
    }
    if (generation !== viewGeneration.current) {
      return
    }
    trackDeckSaved({
      deckId: saved.id,
      operation: draft.id ? 'update' : 'create',
      format: draft.format,
      cardCount: draft.cards.reduce((total, card) => total + card.quantity, 0),
    })
    setMode('browse')
    setEditSeed(null)
    router.navigate(`/decks/${encodeURIComponent(saved.id)}`, true)
  }

  function handleCancel(): void {
    viewGeneration.current++
    setMode('browse')
    setEditSeed(null)
  }

  if (mode === 'edit' && editSeed && editSeed.accountId === decks.accountId) {
    return <DeckEditor initialDeck={editSeed} onSave={handleSave} onCancel={handleCancel} />
  }

  return (
    <>
      <div className={styles.decksLayout}>
        <div className={styles.deckLibraryColumn}>
          <DeckList
            decks={visible(decks.decks)}
            readyMade={visible(readyMade.decks.map(deckSummary))}
            selectedDeckId={selectedDeck?.id ?? null}
            loading={decks.loading || readyMade.loading}
            searchQuery={decks.searchQuery}
            colorFilter={decks.colorFilter}
            onSearch={(q) => decksStore.setSearchQuery(q)}
            onToggleColor={(c) => decksStore.toggleColor(c)}
            onSelect={selectDeck}
            headerActions={
              <div className={styles.headerBtns}>
                <Button variant="secondary" size="compact" onClick={handleNewDeck}>
                  New
                </Button>
                <Button variant="secondary" size="compact" onClick={handleOpenImport}>
                  Import
                </Button>
              </div>
            }
          />
        </div>
        <DeckDetailPane
          deck={selectedDeck}
          loading={readyMadeOpen ? readyMade.loading : decks.loadingDetail}
          error={decks.error}
          onEdit={selectedDeck?.userOwned ? handleEdit : undefined}
          onDelete={selectedDeck?.userOwned ? (deck) => void handleDelete(deck) : undefined}
          onCardHover={handleCardHover}
        />
        <CardHoverPreview card={hoveredCard} y={tooltipY} position="fixed-left" />
      </div>

      {importOpen && (
        <DeckImportDialog
          key={importScope}
          source="decks"
          destination="editor"
          onClose={() => setImportOpen(false)}
          onImport={handleImport}
        />
      )}
    </>
  )
}
