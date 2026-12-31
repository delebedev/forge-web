import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { MAX_DECK_NAME_LENGTH } from '@contract/wire-schemas'
import { formatDecklist } from '@shared/cards/parse-decklist'
import { trackDeckSaved } from '@shared/observability/analytics'
import { Button } from '@shared/ui/Button'
import { TextArea } from '@shared/ui/Field'
import type { SpellingFix } from './AddCards'
import { deckKind } from './deck-changes'
import { DeckScreenFrame } from './DeckScreenFrame'
import { DeckScreen } from './DeckScreen'
import { storedDeck, type DeckSession, type DeckSessionState } from './deck-session'
import { loadedCardIndex } from '@shared/cards/card-index'
import { savedDeck, type DeckContent, type SavedDeck } from './deck-value'
import { decksStore } from './decks-store'
import styles from './DeckScreen.module.css'

const SAVED: Record<DeckSessionState['save'], string> = {
  saved: 'saved',
  unsaved: 'saving…',
  failed: 'not saved',
  newer: 'not saved',
}

export function deckFormat(deck: DeckContent): string {
  return { commander: 'Commander', constructed: 'Constructed', limited: 'Limited' }[deckKind(deck)]
}

/** The stored format of every kind of deck a player can start. */
export const NEW_DECKS = { Commander: 'Commander', Constructed: 'Timeless' }

/** The deck as a game takes it. */
export function playedDeck(deck: DeckContent, id: string): SavedDeck {
  const known = new Map(
    [...deck.cards, ...deck.sideboard, ...deck.commandZone, ...(deck.companions ?? [])].map(
      (card) => [card.name, card],
    ),
  )
  const played = savedDeck({ id, ...storedDeck(deck) }, known)
  return loadedCardIndex() ? played : { ...played, metadataComplete: undefined }
}

const rows = (cards: DeckContent['cards']) =>
  cards.map((card) => ({ card, quantity: card.quantity }))

/** Copies a deck as text, or gives the text to copy by hand where the browser forbids it. */
export function useCopyAsText(deck: DeckContent): { copy: () => void; note: ReactNode } {
  const [copied, setCopied] = useState<boolean | null>(null)
  const text = formatDecklist({
    mainboard: rows(deck.cards),
    sideboard: rows(deck.sideboard),
    commandZone: rows(deck.commandZone),
    ...(deck.companions && { companions: rows(deck.companions) }),
  })
  useEffect(() => {
    if (copied) {
      const wait = setTimeout(() => setCopied(null), 3000)
      return () => clearTimeout(wait)
    }
    return undefined
  }, [copied])
  return {
    copy: () =>
      void navigator.clipboard.writeText(text).then(
        () => setCopied(true),
        () => setCopied(false),
      ),
    note: copied ? (
      <p role="status" className={styles.note}>
        Copied as text.
      </p>
    ) : copied === false ? (
      <div className={styles.note}>
        <TextArea
          readOnly
          autoFocus
          rows={3}
          aria-label="Deck list to copy"
          value={text}
          onFocus={(event) => event.currentTarget.select()}
        />
        <span>Your browser blocked copying. Copy the list from here.</span>
        <Button variant="secondary" size="compact" onClick={() => setCopied(null)}>
          Done
        </Button>
      </div>
    ) : null,
  }
}

/** The player’s own deck: every change is kept as it is made. */
export function SavedDeckScreen({
  session,
  checker,
  actions,
  back,
  fixed,
  startsOpen,
  onBack,
  onPlay,
  onDuplicate,
  onDelete,
  onKept,
}: {
  session: DeckSession
  checker?: ComponentProps<typeof DeckScreen>['checker']
  actions?: ReactNode
  back: string
  fixed?: SpellingFix[]
  startsOpen?: boolean
  onBack: () => void
  onPlay: (deck: SavedDeck) => void
  onDuplicate: (deck: DeckContent) => void
  onDelete: () => Promise<DeckContent | null>
  /** The deck got its place, or another one, so it can be opened again by this id. */
  onKept?: (id: string) => void
}) {
  const { id, deck, save, error } = useSyncExternalStore(session.subscribe, session.snapshot)
  const { copy, note } = useCopyAsText(deck)
  const known = useRef(id)

  useEffect(() => {
    window.addEventListener('pagehide', session.leavePage)
    return () => {
      window.removeEventListener('pagehide', session.leavePage)
      void session.flush()
    }
  }, [session])
  useEffect(() => {
    if (id && id !== known.current) {
      if (known.current === null) {
        const { deck } = session.snapshot()
        trackDeckSaved({ id, format: deck.format, cards: deck.cards }, 'create')
      }
      known.current = id
      onKept?.(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only the new id matters.
  }, [id])

  // A save or delete can finish after this editor has been closed or hidden.
  const action = useRef(0)
  const [deleting, setDeleting] = useState(false)
  useLayoutEffect(
    () => () => {
      action.current++
    },
    [],
  )

  const leave = useCallback(() => {
    action.current++
    void session.flush()
    onBack()
  }, [session, onBack])

  async function remove() {
    const request = ++action.current
    setDeleting(true)
    const deleted = await onDelete()
    setDeleting(false)
    if (deleted && request === action.current) {
      onBack()
    }
  }

  async function play() {
    const request = ++action.current
    await session.flush()
    const now = session.snapshot()
    // A deck kept only in this page can still be played.
    if (request === action.current && now.deck === deck && now.save !== 'newer') {
      onPlay(playedDeck(now.deck, now.id ?? 'new'))
    }
  }

  return (
    <DeckScreen
      deck={deck}
      checker={checker}
      back={back}
      onBack={leave}
      actions={actions}
      fixed={fixed}
      startsOpen={startsOpen}
      about={`${deckFormat(deck)} · ${id ? SAVED[save] : 'new'}`}
      note={
        <>
          {note}
          {save === 'failed' && (
            <div role="alert" className={styles.note}>
              Not saved. {error}
              <Button variant="secondary" size="compact" onClick={() => void session.flush()}>
                Try again
              </Button>
            </div>
          )}
          {save === 'newer' && (
            <div role="alert" className={styles.note}>
              This deck was changed in another tab.
              <Button variant="secondary" size="compact" onClick={() => void session.keepThis()}>
                Keep this one
              </Button>
              <Button variant="secondary" size="compact" onClick={() => session.takeNewer()}>
                Use the other one
              </Button>
            </div>
          )}
        </>
      }
      menu={
        <>
          <button
            type="button"
            onClick={() =>
              onDuplicate({ ...deck, name: `${deck.name.slice(0, MAX_DECK_NAME_LENGTH - 5)} copy` })
            }
          >
            Duplicate
          </button>
          <button type="button" onClick={copy}>
            Copy as text
          </button>
          {deck.commandZone.length === 0 && (
            <button
              type="button"
              onClick={() =>
                session.change((now) => ({
                  ...now,
                  format: deckKind(now) === 'commander' ? 'Timeless' : 'Commander',
                }))
              }
            >
              {deckKind(deck) === 'commander' ? 'Make it Constructed' : 'Make it Commander'}
            </button>
          )}
          <button type="button" disabled={deleting} onClick={() => void remove()}>
            Delete
          </button>
        </>
      }
      onChange={session.change.bind(session)}
      onRename={(name) => session.change((now) => ({ ...now, name }))}
      onPlay={deleting ? undefined : () => void play()}
    />
  )
}

/** What the screen shows before its deck is there. */
export function DeckWait({
  back,
  onBack,
  error,
}: {
  back: string
  onBack: () => void
  error?: ReactNode
}) {
  return (
    <DeckScreenFrame label="Deck" back={back} onBack={onBack} title={null}>
      <p role={error ? 'alert' : 'status'} className={styles.wait}>
        {error ?? 'Loading deck…'}
      </p>
    </DeckScreenFrame>
  )
}

/** A deck of the player by its id, or one just [made] that may not have an id yet. */
export function OwnDeck({
  id,
  made,
  onDelete,
  ...screen
}: Omit<ComponentProps<typeof SavedDeckScreen>, 'session' | 'onDelete'> & {
  id: string
  made: DeckSession | null
  onDelete: (session: DeckSession) => Promise<DeckContent | null>
}) {
  const [opened, setOpened] = useState<{ id: string; session?: DeckSession; error?: string }>()
  const now = decksStore.currentId(id)
  const isMade = made !== null && [null, now].includes(made.snapshot().id)
  // A deck that moved to the account stays open under its new id.
  const own = opened && (opened.id === id || opened.session?.snapshot().id === now) ? opened : null
  const isOpen = isMade || own?.session !== undefined
  useEffect(() => {
    if (isOpen) {
      return
    }
    let active = true
    decksStore.open(id).then(
      (session) => active && setOpened({ id, session }),
      (cause: unknown) =>
        active &&
        setOpened({
          id,
          error: cause instanceof Error ? cause.message : 'Could not load this deck.',
        }),
    )
    return () => {
      active = false
    }
  }, [id, isOpen])
  const session = isMade ? made : own?.session
  return session ? (
    <SavedDeckScreen
      key={session.key}
      session={session}
      onDelete={() => onDelete(session)}
      {...screen}
    />
  ) : (
    <DeckWait back={screen.back} onBack={screen.onBack} error={own?.error} />
  )
}

/** A deck that is not the player’s, or null while it loads: to look at and to copy. */
export function OtherDeckScreen({
  deck,
  ...screen
}: Omit<ComponentProps<typeof LoadedDeckScreen>, 'deck'> & { deck: SavedDeck | null }) {
  return deck ? (
    <LoadedDeckScreen deck={deck} {...screen} />
  ) : (
    <DeckWait back={screen.back} onBack={screen.onBack} />
  )
}

function LoadedDeckScreen({
  deck,
  about,
  back,
  onBack,
  onCopy,
  extra,
  onPlay,
}: {
  deck: SavedDeck
  extra?: ReactNode
  /** Whose deck it is. */
  about: string
  back: string
  onBack: () => void
  /** Makes an own deck of it. */
  onCopy?: (deck: DeckContent) => void
  onPlay?: (deck: SavedDeck) => void
}) {
  const { copy, note } = useCopyAsText(deck)
  return (
    <DeckScreen
      deck={deck}
      about={`${deckFormat(deck)} · ${about}`}
      back={back}
      onBack={onBack}
      note={note}
      menu={
        <button type="button" onClick={copy}>
          Copy as text
        </button>
      }
      actions={
        <>
          {extra}
          {onCopy && (
            <Button variant="secondary" size="compact" onClick={() => onCopy(deck)}>
              Copy to my decks
            </Button>
          )}
        </>
      }
      onPlay={onPlay && (() => onPlay(deck))}
    />
  )
}
