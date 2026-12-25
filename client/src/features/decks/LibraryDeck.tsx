import { useState } from 'react'
import { deckDetailSizeProblem } from '@features/game-setup/deck-size'
import { Button } from '@shared/ui/Button'
import { TextArea } from '@shared/ui/Field'
import { Menu } from '@shared/ui/Menu'
import { RenameForm } from '@shared/ui/RenameForm'
import { DeckSurface } from './DeckSurface'
import type { SavedDeck } from './deck-value'
import styles from './LibraryDeck.module.css'

export const LONGEST_DECK_NAME = 200

/** The library's open deck and what a player can do with it. Ready-made decks stay as they are. */
export function LibraryDeck({
  deck,
  busy,
  onBack,
  onPlay,
  onEdit,
  onRename,
  onDuplicate,
  onDelete,
}: {
  deck: SavedDeck
  /** A change to the library is still being saved. */
  busy: boolean
  onBack: () => void
  onPlay: () => void
  onEdit: () => void
  onRename: (name: string) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [renamed, setRenamed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const problem = deckDetailSizeProblem(deck)

  async function copy() {
    const list = deck.content ?? ''
    try {
      await navigator.clipboard.writeText(list)
      setCopied(true)
      setTimeout(() => setCopied(false), 3000)
    } catch {
      setText(list)
    }
  }

  return (
    <DeckSurface
      deck={deck}
      owner={deck.userOwned ? 'Your deck' : 'Ready-made deck'}
      about={deck.description ?? undefined}
      back="All decks"
      onBack={onBack}
      title={
        renaming ? (
          <RenameForm
            name={deck.name}
            label="Deck name"
            maxLength={LONGEST_DECK_NAME}
            valid={(draft) => draft.trim() || null}
            onSave={(name) => name !== deck.name && onRename(name)}
            onClose={() => {
              setRenaming(false)
              setRenamed(true)
            }}
          />
        ) : deck.userOwned ? (
          <h2>
            <button
              type="button"
              className={styles.name}
              title="Rename"
              autoFocus={renamed}
              disabled={busy}
              onClick={() => setRenaming(true)}
            >
              {deck.name}
            </button>
          </h2>
        ) : undefined
      }
      note={
        text !== null && (
          <div className={styles.text}>
            <TextArea
              readOnly
              autoFocus
              rows={6}
              aria-label="Deck list to copy"
              value={text}
              onFocus={(event) => event.currentTarget.select()}
            />
            <span>Your browser blocked copying. Copy the list from here.</span>
            <Button variant="secondary" size="compact" onClick={() => setText(null)}>
              Done
            </Button>
          </div>
        )
      }
    >
      <div className={styles.actions}>
        {copied && <span role="status">Copied</span>}
        <Menu
          label="Deck actions"
          trigger={
            <Button variant="secondary" size="compact" disabled={busy}>
              •••
            </Button>
          }
        >
          <button type="button" onClick={() => void copy()}>
            Copy as text
          </button>
          <button type="button" onClick={onDuplicate}>
            Duplicate
          </button>
          {deck.userOwned && (
            <>
              <button type="button" onClick={() => setRenaming(true)}>
                Rename
              </button>
              <button type="button" onClick={onDelete}>
                Delete
              </button>
            </>
          )}
        </Menu>
        {deck.userOwned && (
          <Button variant="secondary" size="compact" disabled={busy} onClick={onEdit}>
            Edit
          </Button>
        )}
        <Button
          size="compact"
          disabled={busy || problem !== null}
          title={problem ?? undefined}
          onClick={onPlay}
        >
          Play
        </Button>
      </div>
    </DeckSurface>
  )
}
