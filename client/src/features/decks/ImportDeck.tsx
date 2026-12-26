import { Popover } from '@base-ui/react/popover'
import { track, EVENTS, trackDeckImportOpened } from '@shared/observability/analytics'
import styles from './DeckTiles.module.css'
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react'
import { loadCardIndex } from '@shared/cards/card-index'
import { pastedLinkHost } from '@shared/cards/decklist-dialect'
import { parseDecklist, type DecklistChecker } from '@shared/cards/parse-decklist'
import {
  describeUnresolvedName,
  listedName,
  namedCopies,
  removeCardLines,
  replaceCardName,
  unresolvedCardNames,
} from '@shared/cards/unresolved-card-names'
import { TextArea } from '@shared/ui/Field'
import { Button } from '@shared/ui/Button'
import { DeckScreen } from './DeckScreen'
import { SavedDeckScreen, playedDeck } from './SavedDeckScreen'
import { hydratedCard, importedContent, type SavedDeck, type DeckContent } from './deck-value'
import { lead, mainCount, DECK_SIZES, deckKind } from './deck-changes'
import { deckProblems } from './deck-problems'
import { decksStore } from './decks-store'
import type { SpellingFix } from './AddCards'
import type { DeckSession } from './deck-session'

const invalid = 'That does not look like a deck list.'
async function readList(input: string, format?: string, checker?: DecklistChecker) {
  let text = input.trim()
  if (pastedLinkHost(text)) {
    throw Error('That is a link. On that site, copy the deck as text and paste it here.')
  }
  if (!text) {
    throw Error(invalid)
  }
  const index = await loadCardIndex()
  const fixed: SpellingFix[] = []
  const missing: DeckContent['cards'] = []
  let result = await parseDecklist(text, checker)
  for (let pass = 0; !result.ok && pass < 4; pass++) {
    const previous = text
    for (const error of result.errors) {
      const line =
        /^(?:Unrecognized line|Invalid quantity on line|Missing card name on line): (.+)$/.exec(
          error,
        )?.[1]
      if (line && text.split('\n').some((raw) => raw.trim() === line)) {
        missing.push(hydratedCard({ cardName: line, quantity: 1 }))
        text = text
          .split('\n')
          .filter((raw) => raw.trim() !== line)
          .join('\n')
      }
    }
    const names = unresolvedCardNames(result.errors)
    for (const was of new Set(names)) {
      const quantity = namedCopies(text, [was])
      if (!quantity) {
        continue
      }
      const name = describeUnresolvedName(index, was).suggestion
      if (name) {
        text = replaceCardName(text, was, name)
        fixed.push({ was, name })
      } else {
        missing.push(hydratedCard({ cardName: was, quantity }))
        text = removeCardLines(text, [was])
      }
    }
    if (!text.trim() || text === previous) {
      break
    }
    result = await parseDecklist(text, checker)
  }
  if (!result.ok && result.errors[0]?.startsWith('Could not')) {
    throw Error(result.errors[0])
  }
  if (!result.ok || !(result.deck.mainboard.length || result.deck.commandZone.length)) {
    throw Error(invalid)
  }
  let deck = importedContent('Imported deck', result.deck, 'Timeless')
  deck.cards.push(...missing)
  const count = deck.cards.reduce((n, c) => n + c.quantity, 0)
  const legends = deck.cards.filter((c) => index.card(c.name)?.canBeCommander)
  const first = listedName(input.trim().split('\n')[0]!)
  const leader = legends.find(
    (c) => index.isCalled(c.name, first) || fixed.some((f) => f.was === first && f.name === c.name),
  )
  if (
    deck.commandZone.length ||
    (format ? format === 'Commander' : count >= 90 || /^commander\s*$/im.test(input))
  ) {
    deck.format = 'Commander'
    const candidate = leader ?? (legends.length === 1 ? legends[0] : undefined)
    if (!deck.commandZone.length && candidate) {
      deck = lead(deck, candidate)
    }
    deck.name = deck.commandZone[0]?.name ?? 'Imported Commander deck'
  }
  const problems = deckProblems(deck, [], index)
  const startsOpen = !!(
    fixed.length ||
    problems.count ||
    problems.partners.length ||
    mainCount(deck) < DECK_SIZES[deckKind(deck)]
  )
  return { deck, fixed, startsOpen }
}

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
  const close = () => history.back()
  const source = back === 'Decks' ? 'decks' : 'setup'
  async function submit(value: string) {
    setMessage('')
    setBusy(true)
    try {
      const list = await readList(value, format, checker)
      if (!active.current) {
        return
      }
      if (!checker) {
        track(EVENTS.DECK_IMPORT_RESULT, {
          source,
          result: list.startsOpen ? 'needs_review' : 'ready',
        })
      }
      setOpened({ ...list, session: checker ? undefined : decksStore.create(list.deck) })
    } catch (error) {
      if (!checker) {
        track(EVENTS.DECK_IMPORT_RESULT, {
          source,
          result: pastedLinkHost(value) ? 'link' : 'rejected',
        })
      }
      field.current?.focus()
      field.current?.select()
      setMessage(error instanceof Error ? error.message : invalid)
    } finally {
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
  async function pasteOrOpen() {
    if (text.trim()) {
      return submit(text)
    }
    try {
      const value = await navigator.clipboard.readText()
      setText(value)
      await submit(value)
    } catch {
      setMessage('Clipboard blocked. Paste the list into the box.')
      field.current?.focus()
    }
  }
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
                if (busy) {
                  return
                }
                const value = e.clipboardData.getData('text/plain')
                setText(value)
                void submit(value)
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
              <Button size="compact" disabled={busy} onClick={() => void pasteOrOpen()}>
                {busy ? 'Opening…' : text.trim() ? 'Open' : 'Paste'}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
