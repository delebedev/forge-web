/**
 * Container for `/decks` and `/decks/:deckId`. Owns the browse/edit mode
 * switch, deck selection, and the create/edit/import entry points. Ready-made
 * decks open for everyone; adding a deck leads to sign-in without an account.
 */

import { useEffect, useRef, useState } from 'react'
import { MAX_DECK_NAME_LENGTH } from '@contract/wire-schemas'
import { useRouter } from '@shared/router'
import { saveStoredDeck } from '@engine/runtime/gre-launch'
import { setupPath } from '@features/game-setup/setup-game-start'
import { STORAGE_KEY_GAME_PLAYER } from '@shared/home'
import { decksStore } from '@features/decks/decks-store'
import type { DeckSummary } from '@shared/api/contracts'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { useAccountScope } from '@features/decks/account-scope'
import {
  trackDeckDeleted,
  trackDeckImportOpened,
  trackDeckSaved,
  trackSetupDeckSelected,
} from '@shared/observability/analytics'
import { Button } from '@shared/ui/Button'
import { DeckList } from './DeckList'
import { LibraryDeck } from './LibraryDeck'
import { DeckEditor } from './DeckEditor'
import { DeckLayout } from './DeckSurface'
import { DeckImportDialog, type ImportedDeck } from '@shared/cards/DeckImportDialog'
import styles from './DecksView.module.css'
import {
  deckSummary,
  importedContent,
  matchesFilters,
  type DeckDraft,
  type SavedDeck,
} from './deck-value'
import { isReadyMadeDeck, useReadyMadeDecks } from './ready-made-decks'

export function DecksView({ initialDeckId }: { initialDeckId?: string }) {
  const router = useRouter()
  const decks = useDecksSnapshot()
  const importScope = useAccountScope(decks.accountId)
  const viewGeneration = useRef(0)

  /** The deck being edited or made. */
  const [draft, setDraft] = useState<DeckDraft | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  /** The deck just deleted, ready to save again. */
  const [deleted, setDeleted] = useState<DeckDraft | null>(null)
  const undo = useRef<HTMLButtonElement>(null)
  /** The deck a control led to that is now gone: Duplicate, Undo, Save or Cancel. */
  const [ledTo, setLedTo] = useState<string | null>(null)

  const readyMade = useReadyMadeDecks(initialDeckId)
  const readyMadeOpen = isReadyMadeDeck(initialDeckId)
  const selectedDeck = readyMadeOpen
    ? (readyMade.decks.find((deck) => deck.id === initialDeckId) ?? null)
    : decks.selectedDeck
  const visible = (list: DeckSummary[]) => list.filter((deck) => matchesFilters(deck, decks))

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

  // Sign-in returns to the page it was asked from.
  const signInPath = `/login?returnTo=${encodeURIComponent(router.path)}`
  const lostAccount = draft !== null && !decks.accountId
  // A session that ends under an open editor asks for sign-in, not silently the guest list.
  useEffect(() => {
    if (lostAccount) {
      router.navigate(signInPath, true)
    }
  }, [lostAccount, router, signInPath])

  useEffect(() => {
    // The deck went away with the focus.
    if (deleted && document.activeElement === document.body) {
      undo.current?.focus()
    }
  }, [deleted])

  function selectDeck(deck: DeckSummary): void {
    viewGeneration.current++
    const path = `/decks/${encodeURIComponent(deck.id)}`
    if (router.path !== path) {
      router.navigate(path, true)
    } else if (!isReadyMadeDeck(deck.id)) {
      void decksStore.fetchDeckDetail(deck.id)
    }
  }

  function handleEdit(): void {
    viewGeneration.current++
    if (!decks.selectedDeck) {
      return
    }
    setDraft(decksStore.draft(decks.selectedDeck))
  }

  async function handleDelete(deck: SavedDeck): Promise<void> {
    const generation = viewGeneration.current
    const copy = decksStore.draft({ ...deck, id: undefined })
    const ok = await decksStore.deleteDeck(deck.id)
    if (!ok) {
      return
    }
    trackDeckDeleted(deck.id)
    setDeleted(copy)
    if (generation === viewGeneration.current) {
      router.navigate('/decks', true)
    }
  }

  function closeDeck(): void {
    viewGeneration.current++
    decksStore.closeDeck()
    router.navigate('/decks', true)
  }

  function handlePlay(deck: SavedDeck): void {
    trackSetupDeckSelected({
      source: deck.userOwned ? 'saved' : 'starter',
      format: deck.hasCommander ? 'commander' : 'constructed',
      deckId: deck.id,
    })
    saveStoredDeck(STORAGE_KEY_GAME_PLAYER, deck)
    router.navigate(setupPath(deck))
  }

  /** Saves cards the library already holds: a new name, a copy, or a deleted deck again. */
  async function saveKnown(draft: DeckDraft): Promise<void> {
    if (decks.mutating) {
      return
    }
    const generation = viewGeneration.current
    // The store shows what went wrong.
    const saved = await decksStore.saveDeck(draft, true).catch(() => null)
    if (!saved) {
      return
    }
    trackDeckSaved(saved, draft.id ? 'update' : 'create')
    if (draft === deleted) {
      setDeleted(null)
    }
    if (!draft.id && generation === viewGeneration.current) {
      setLedTo(saved.id)
      router.navigate(`/decks/${encodeURIComponent(saved.id)}`, true)
    }
  }

  function handleDuplicate(deck: SavedDeck): void {
    if (!signInToAdd()) {
      const name = `${deck.name.slice(0, MAX_DECK_NAME_LENGTH - 5)} copy`
      void saveKnown(decksStore.draft({ ...deck, id: undefined, name }))
    }
  }

  /** Adding a deck needs an account. */
  function signInToAdd(): boolean {
    if (decks.accountId) {
      return false
    }
    router.navigate(signInPath)
    return true
  }

  function handleNewDeck(): void {
    if (signInToAdd()) {
      return
    }
    viewGeneration.current++
    setDraft(decksStore.draft())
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
    setDraft(
      decksStore.draft(
        importedContent(name, deck, deck.commandZone.length ? 'Commander' : 'Timeless'),
      ),
    )
    setImportOpen(false)
  }

  function handleSaved(deck: SavedDeck): void {
    setDraft(null)
    setLedTo(deck.id)
    router.navigate(`/decks/${encodeURIComponent(deck.id)}`, true)
  }

  function handleCancel(): void {
    viewGeneration.current++
    setLedTo(draft?.id ?? null)
    setDraft(null)
  }

  if (draft && draft.accountId === decks.accountId) {
    return <DeckEditor initialDeck={draft} onSaved={handleSaved} onCancel={handleCancel} />
  }

  const loading = readyMadeOpen ? readyMade.loading : decks.loadingDetail
  return (
    <>
      <DeckLayout
        open={Boolean(selectedDeck || loading)}
        side={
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
        }
      >
        {decks.error && <p role="alert">{decks.error}</p>}
        {deleted?.accountId === decks.accountId && deleted && (
          <p role="status">
            {deleted.name} is deleted.{' '}
            <Button
              ref={undo}
              variant="secondary"
              size="compact"
              aria-disabled={decks.mutating}
              onClick={() => void saveKnown(deleted)}
            >
              Undo
            </Button>
          </p>
        )}
        {loading ? (
          <p role="status">Loading deck…</p>
        ) : selectedDeck ? (
          <LibraryDeck
            key={selectedDeck.id}
            deck={selectedDeck}
            busy={decks.mutating}
            takesFocus={selectedDeck.id === ledTo}
            onBack={closeDeck}
            onPlay={() => handlePlay(selectedDeck)}
            onEdit={handleEdit}
            onRename={(name) => void saveKnown(decksStore.draft({ ...selectedDeck, name }))}
            onDuplicate={() => handleDuplicate(selectedDeck)}
            onDelete={() => void handleDelete(selectedDeck)}
          />
        ) : (
          <p>Choose a deck to see its cards.</p>
        )}
      </DeckLayout>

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
