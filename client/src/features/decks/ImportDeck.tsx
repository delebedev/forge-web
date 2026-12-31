import { Popover } from '@base-ui/react/popover'
import type { deckImportHealth } from '@engine/runtime/game-health'
import { trackDeckImportOpened } from '@shared/observability/analytics'
import type { DeckListSource } from '@shared/observability/analytics-deck-import'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { TextArea } from '@shared/ui/Field'
import { Button } from '@shared/ui/Button'
import { ImportedDeckReview } from './ImportedDeckReview'
import { useDeckListImport, type OpenedDeckList } from './use-deck-list-import'
import type { SavedDeck } from './deck-value'
import styles from './DeckTiles.module.css'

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
  report,
}: {
  anchor: RefObject<HTMLButtonElement | null>
  initial: string
  back: string
  source: DeckListSource | null
  onPlay: (deck: SavedDeck) => void
  format?: string
  checker?: DecklistChecker
  /** Where the result of each paste goes. */
  report?: typeof deckImportHealth
}) {
  const [opened, setOpened] = useState<OpenedDeckList>()
  const { text, change, message, busy, field, submit, cancel } = useDeckListImport({
    initial,
    source,
    format,
    checker,
    report,
    onOpened: setOpened,
  })
  const started = useRef(false)
  function close() {
    cancel()
    history.back()
  }
  const cancelSubmission = useEffectEvent(cancel)
  const submitInitial = useEffectEvent(() => void submit(initial))
  useLayoutEffect(() => {
    function popped() {
      cancelSubmission()
    }
    window.addEventListener('popstate', popped)
    field.current?.focus()
    let mounted = true
    if (initial) {
      void Promise.resolve().then(() => {
        if (mounted && !started.current) {
          started.current = true
          submitInitial()
        }
      })
    }
    return () => {
      mounted = false
      window.removeEventListener('popstate', popped)
    }
  }, [initial, field])
  function play(deck: SavedDeck) {
    window.addEventListener('popstate', () => onPlay(deck), { once: true })
    close()
  }
  if (opened) {
    return (
      <ImportedDeckReview
        opened={opened}
        back={back}
        checker={checker}
        onBack={close}
        onPlay={play}
        onChange={setOpened}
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
              onChange={(e) => change(e.target.value)}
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
