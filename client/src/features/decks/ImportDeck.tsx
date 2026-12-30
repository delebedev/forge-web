import { Popover } from '@base-ui/react/popover'
import { deckImportHealth } from '@engine/runtime/game-health'
import { trackDeckImportOpened } from '@shared/observability/analytics'
import {
  trackDeckImportRejected,
  trackDeckLinkPasted,
  trackDeckPaste,
  type DeckListSource,
} from '@shared/observability/analytics-deck-import'
import styles from './DeckTiles.module.css'
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { decklistDialect } from '@shared/cards/decklist-dialect'
import { decklistRejectionCauses } from '@shared/cards/decklist-rejection'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { cardCount } from './deck-piles'
import { ListRefused, readList } from './read-list'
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

export function useImport(
  source: DeckListSource | null,
  enabled = true,
  container?: RefObject<HTMLElement | null>,
) {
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
        !source ||
        container?.current?.closest('[hidden]') ||
        paste !== null ||
        e.defaultPrevented ||
        Array.from(document.querySelectorAll('[data-deck-screen]')).some((screen) =>
          screen.checkVisibility(),
        ) ||
        !(e.target instanceof HTMLElement) ||
        e.target.closest('input,textarea,[contenteditable],[hidden]')
      ) {
        return
      }
      const text = e.clipboardData?.getData('text/plain')
      if (text) {
        e.preventDefault()
        trackDeckImportOpened(source, 'shortcut')
        open(text)
      }
    }
    window.addEventListener('popstate', back)
    window.addEventListener('paste', pasted)
    return () => {
      window.removeEventListener('popstate', back)
      window.removeEventListener('paste', pasted)
    }
  }, [enabled, paste, container, source])
  return { paste, anchor, open }
}

export function ImportDeck({
  anchor,
  initial,
  back,
  source,
  onPlay,
  format,
  checker,
}: {
  anchor: RefObject<HTMLButtonElement | null>
  initial: string
  back: string
  source: DeckListSource | null
  onPlay: (deck: SavedDeck) => void
  format?: string
  checker?: DecklistChecker
}) {
  const [text, setText] = useState(initial)
  const [message, setMessage] = useState<{
    text: string
    select?: boolean
    hint?: boolean
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState<
    Awaited<ReturnType<typeof readList>> & { session?: DeckSession }
  >()
  const field = useRef<HTMLTextAreaElement>(null)
  const active = useRef(false)
  const started = useRef(false)
  const submitting = useRef(false)
  function close() {
    active.current = false
    history.back()
  }
  useLayoutEffect(() => {
    if (message) {
      field.current?.focus()
      if (message.select) {
        field.current?.select()
      }
    }
  }, [message])
  async function submit(value?: string) {
    // More than one input event can arrive before React renders the busy state.
    if (!active.current || submitting.current) {
      return
    }
    submitting.current = true
    setMessage(null)
    setBusy(true)
    let pastedAt = performance.now()
    try {
      if (value === undefined) {
        value = await navigator.clipboard.readText()
        // The browser may have asked the player for permission first.
        pastedAt = performance.now()
      }
      if (!active.current) {
        return
      }
      setText(value)
      const list = await readList(value, format, checker)
      if (!active.current) {
        return
      }
      const { commandZone, cards, sideboard } = list.deck
      const session = checker ? undefined : decksStore.create(list.deck)
      if (source) {
        trackDeckPaste({
          source,
          format: decklistDialect(value),
          cardCount: cardCount([...commandZone, ...cards, ...sideboard]),
          ...size(value),
          suggestionsAccepted: list.fixed.length,
          namesLeftOut: list.leftOut,
          causes: decklistRejectionCauses(list.problems),
          handOver: list.handOver,
          durationMs: Math.round(performance.now() - pastedAt),
        })
      }
      deckImportHealth('opened')
      setOpened({ ...list, session })
    } catch (error) {
      if (!active.current) {
        return
      }
      if (value === undefined) {
        setMessage({ text: 'Clipboard blocked. Paste the list into the box.' })
        return
      }
      const refused = error instanceof ListRefused ? error : new ListRefused()
      const { linkHost, rowResolution, unavailable } = refused.details
      if (linkHost) {
        deckImportHealth('link')
      } else if (!(error instanceof ListRefused)) {
        deckImportHealth('broke', 'exception')
      } else if (!unavailable) {
        deckImportHealth('refused')
      } else if (unavailable !== 'browser_unsupported') {
        // An unsupported browser sends its own message.
        deckImportHealth('broke', unavailable)
      }
      if (source && linkHost) {
        trackDeckLinkPasted(source, linkHost)
      } else if (source) {
        trackDeckImportRejected({
          source,
          stage: 'parse',
          causes: unavailable ? { unavailable: 1 } : decklistRejectionCauses(refused.errors),
          errorCount: Math.max(1, refused.errors.length),
          ...size(value),
          durationMs: Math.round(performance.now() - pastedAt),
          format: decklistDialect(value),
          rowResolution,
          unavailable,
        })
      }
      setMessage({ text: refused.message, select: true, hint: !!linkHost })
    } finally {
      submitting.current = false
      if (active.current) {
        setBusy(false)
      }
    }
  }
  const submitInitial = useEffectEvent(() => void submit(initial))
  useLayoutEffect(() => {
    const cancelSubmission = () => {
      active.current = false
    }
    active.current = true
    window.addEventListener('popstate', cancelSubmission)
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
      cancelSubmission()
      window.removeEventListener('popstate', cancelSubmission)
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
                setMessage(null)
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
              className="rr-mask"
              role={message ? 'alert' : 'status'}
              style={{
                fontSize: 14,
                overflowWrap: 'anywhere',
                color: !message
                  ? 'var(--public-muted)'
                  : message.hint
                    ? 'var(--public-text)'
                    : 'var(--public-error)',
              }}
            >
              {message?.text ?? 'Copy it as text from Moxfield, Archidekt, Arena or MTGO.'}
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
