import { Popover } from '@base-ui/react/popover'
import { trackDeckImportOpened } from '@shared/observability/analytics'
import {
  trackDeckImportRejected,
  trackDeckPaste,
} from '@shared/observability/analytics-deck-import'
import styles from './DeckTiles.module.css'
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react'
import { decklistDialect, pastedLinkHost } from '@shared/cards/decklist-dialect'
import { decklistRejectionCauses } from '@shared/cards/decklist-rejection'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { cardCount } from './deck-piles'
import { ListRefused, NOT_A_LIST, readList } from './read-list'
import { TextArea } from '@shared/ui/Field'
import { Button } from '@shared/ui/Button'
import { DeckScreen } from './DeckScreen'
import { SavedDeckScreen, playedDeck } from './SavedDeckScreen'
import type { SavedDeck } from './deck-value'
import { decksStore } from './decks-store'
import type { DeckSession } from './deck-session'

const size = (text: string) => ({
  inputLength: text.length,
  lineCount: text.split('\n').filter((line) => line.trim()).length,
})

export function useImport(enabled = true, container?: RefObject<HTMLElement | null>) {
  const anchor = useRef<HTMLButtonElement>(null)
  const [paste, setPaste] = useState<string | null>(null)
  function open(text = '') {
    history.pushState({ ...history.state, importDeck: true }, '')
    setPaste(text)
  }
  useEffect(() => {
    function back() {
      setPaste(null)
    }
    function pasted(e: ClipboardEvent) {
      if (
        !enabled ||
        container?.current?.closest('[hidden]') ||
        paste !== null ||
        e.defaultPrevented ||
        document.querySelector('[data-deck-screen]') ||
        !(e.target instanceof HTMLElement) ||
        e.target.closest('input,textarea,[contenteditable],[hidden]')
      ) {
        return
      }
      const text = e.clipboardData?.getData('text/plain')
      if (text) {
        e.preventDefault()
        trackDeckImportOpened(container ? 'setup' : 'decks', 'shortcut')
        open(text)
      }
    }
    window.addEventListener('popstate', back)
    window.addEventListener('paste', pasted)
    return () => {
      window.removeEventListener('popstate', back)
      window.removeEventListener('paste', pasted)
    }
  }, [enabled, paste, container])
  return { paste, anchor, open }
}

export function ImportDeck({
  anchor,
  initial,
  back,
  onPlay,
  format,
  checker,
}: {
  anchor: RefObject<HTMLButtonElement | null>
  initial: string
  back: string
  onPlay: (deck: SavedDeck) => void
  format?: string
  checker?: DecklistChecker
}) {
  const [text, setText] = useState(initial)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState<
    Awaited<ReturnType<typeof readList>> & { session?: DeckSession }
  >()
  const field = useRef<HTMLTextAreaElement>(null)
  const active = useRef(false)
  const started = useRef(false)
  const submitting = useRef(false)
  const close = () => history.back()
  const source = back === 'Decks' ? 'decks' : 'setup'
  async function submit(value?: string) {
    // More than one input event can arrive before React renders the busy state.
    if (submitting.current) {
      return
    }
    submitting.current = true
    setMessage('')
    setBusy(true)
    try {
      value ??= await navigator.clipboard.readText()
      if (!active.current) {
        return
      }
      setText(value)
      const list = await readList(value, format, checker)
      if (!active.current) {
        return
      }
      const { commandZone, cards, sideboard } = list.deck
      trackDeckPaste({
        source,
        format: decklistDialect(value),
        cardCount: cardCount([...commandZone, ...cards, ...sideboard]),
        ...size(value),
        suggestionsAccepted: list.fixed.length,
        namesLeftOut: list.leftOut,
      })
      setOpened({ ...list, session: checker ? undefined : decksStore.create(list.deck) })
    } catch (error) {
      if (value === undefined) {
        setMessage('Clipboard blocked. Paste the list into the box.')
        field.current?.focus()
        return
      }
      const errors = error instanceof ListRefused ? error.errors : []
      const linkHost = pastedLinkHost(value)
      trackDeckImportRejected({
        source,
        stage: 'parse',
        causes: linkHost ? { link: 1 } : decklistRejectionCauses(errors),
        errorCount: Math.max(1, errors.length),
        ...size(value),
        ...(linkHost && { linkHost }),
      })
      field.current?.focus()
      field.current?.select()
      setMessage(error instanceof Error ? error.message : NOT_A_LIST)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const submitInitial = useEffectEvent(() => void submit(initial))
  useEffect(() => {
    active.current = true
    field.current?.focus()
    if (initial) {
      void Promise.resolve().then(() => {
        if (active.current && !started.current) {
          started.current = true
          submitInitial()
        }
      })
    }
    return () => {
      active.current = false
    }
  }, [initial])
  function play(deck: SavedDeck) {
    window.addEventListener('popstate', () => onPlay(deck), { once: true })
    close()
  }
  if (opened) {
    const { deck, session, fixed, startsOpen } = opened
    const props = { back, onBack: close, startsOpen, fixed }
    return session ? (
      <SavedDeckScreen
        {...props}
        key={session.key}
        session={session}
        onPlay={play}
        onDuplicate={(copy) => setOpened({ ...opened, session: decksStore.create(copy) })}
        onDelete={() =>
          void decksStore.remove(session).then((ok) => {
            if (ok) {
              close()
            }
          })
        }
      />
    ) : (
      <DeckScreen
        {...props}
        deck={deck}
        about="For this table only"
        checker={checker}
        onChange={(update) => setOpened({ ...opened, deck: update(deck) })}
        onPlay={() => play(playedDeck(deck, 'table'))}
      />
    )
  }
  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          className={styles.position}
          anchor={anchor}
          align="end"
          sideOffset={10}
          collisionPadding={12}
        >
          <Popover.Popup
            className={`public-theme ${styles.paste}`}
            initialFocus={field}
            finalFocus={anchor}
          >
            <Popover.Title>Paste your deck list</Popover.Title>
            <TextArea
              ref={field}
              rows={4}
              aria-label="Paste your deck list"
              value={text}
              readOnly={busy}
              onChange={(e) => {
                setText(e.target.value)
                setMessage('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  void submit(text)
                }
              }}
              onPaste={(e) => {
                e.preventDefault()
                void submit(e.clipboardData.getData('text/plain'))
              }}
            />
            <span
              role={message ? 'alert' : 'status'}
              style={{ fontSize: 14, color: 'var(--public-muted)' }}
            >
              {message || 'Copy it as text from Moxfield, Archidekt, Arena or MTGO.'}
            </span>
            <div className={styles.pasteActions}>
              <Button size="compact" variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button
                size="compact"
                disabled={busy}
                onClick={() => void submit(text.trim() ? text : undefined)}
              >
                {busy ? 'Opening…' : text.trim() ? 'Open' : 'Paste'}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
