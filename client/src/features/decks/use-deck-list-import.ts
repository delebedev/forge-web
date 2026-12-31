import { useLayoutEffect, useRef, useState } from 'react'
import { deckImportHealth } from '@engine/runtime/game-health'
import { decklistDialect } from '@shared/cards/decklist-dialect'
import { decklistRejectionCauses } from '@shared/cards/decklist-rejection'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { trackDeckImportOpened } from '@shared/observability/analytics'
import {
  trackDeckImportRejected,
  trackDeckLinkPasted,
  trackDeckPaste,
  type DeckListSource,
} from '@shared/observability/analytics-deck-import'
import { cardCount } from './deck-piles'
import type { DeckSession } from './deck-session'
import { decksStore } from './decks-store'
import { importFailure, ListRefused, readList } from './read-list'

export type OpenedDeckList = Awaited<ReturnType<typeof readList>> & { session?: DeckSession }

const size = (text: string) => ({
  inputLength: text.length,
  lineCount: text.split('\n').filter((line) => line.trim()).length,
})

/** Both entry surfaces use the same reader, storage and content-free outcome reports. */
export function useDeckListImport({
  initial = '',
  source,
  format,
  checker,
  report = deckImportHealth,
  onOpened,
}: {
  initial?: string
  source: DeckListSource | null
  format?: string
  checker?: DecklistChecker
  report?: typeof deckImportHealth
  onOpened: (list: OpenedDeckList) => void
}) {
  const [text, setText] = useState(initial)
  const [message, setMessage] = useState<{
    text: string
    select?: boolean
    hint?: boolean
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const active = useRef(false)
  const submitting = useRef(false)
  const previous = useRef<{ text: string; list: OpenedDeckList; accountId: string | null } | null>(
    null,
  )
  function forget(list: OpenedDeckList) {
    if (previous.current?.list === list) {
      previous.current = null
    }
  }

  useLayoutEffect(() => {
    if (message) {
      field.current?.focus()
      if (message.select) {
        field.current?.select()
      }
    }
  }, [message])
  function cancel() {
    active.current = false
  }

  useLayoutEffect(() => {
    active.current = true
    return cancel
  }, [])

  function change(value: string) {
    setText(value)
    setMessage(null)
  }

  async function submit(value?: string, method?: 'button' | 'shortcut') {
    // More than one input event can arrive before React renders the busy state.
    if (!active.current || submitting.current) {
      return
    }
    submitting.current = true
    if (source && method) {
      trackDeckImportOpened(source, method)
    }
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
      // Back on Playtest keeps the pasted text. Reopen the edits without saving another deck.
      const last = previous.current
      if (last && last.text === value && last.accountId === decksStore.snapshot().accountId) {
        onOpened(last.list)
        return
      }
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
      report('opened')
      const opened = { ...list, session }
      if (source === 'playtest') {
        previous.current = { text: value, list: opened, accountId: decksStore.snapshot().accountId }
      }
      onOpened(opened)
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
      const outcome = importFailure(error)
      if (outcome) {
        report(...outcome)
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

  return { text, change, message, busy, field, submit, cancel, forget }
}
