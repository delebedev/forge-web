/** Pasted-decklist events: a list that opened as a deck, one that was refused, and a link. */

import {
  DECKLIST_REJECTION_CAUSES,
  type DecklistRejectionCause,
  type DecklistRowResolution,
  type DecklistUnavailable,
} from '@shared/cards/decklist-rejection'
import type { HandOver } from '@shared/cards/plain-decklist'
import type { DeckLinkHost, DecklistDialect } from '@shared/cards/decklist-dialect'
import { EVENTS, track, type AnalyticsProps } from './analytics'

/** Where a decklist was pasted: `/play/game` or Decks. */
export type DeckListSource = 'setup' | 'decks'

type Causes = Partial<Record<DecklistRejectionCause, number>>

/** One count per cause present, and the most frequent of them. */
function causeProps(causes: Causes): {
  primary: DecklistRejectionCause | null
  counts: AnalyticsProps
} {
  const counts: AnalyticsProps = {}
  let primary: DecklistRejectionCause | null = null
  for (const cause of DECKLIST_REJECTION_CAUSES) {
    const count = causes[cause]
    if (!count) {
      continue
    }
    counts[`cause_${cause}`] = count
    if (primary === null || count > (causes[primary] ?? 0)) {
      primary = cause
    }
  }
  return { primary, counts }
}

/**
 * A pasted decklist opened as a deck. `format` is the bounded dialect the
 * text was written in, never the text. `causes` counts the commander rules it
 * breaks, in the categories of a refusal; nothing else that blocks a game.
 * `handOver` is why the engine read the list; without it the page did, and checked no rule.
 */
export function trackDeckPaste(props: {
  source: DeckListSource
  format: DecklistDialect
  cardCount: number
  inputLength?: number
  lineCount?: number
  suggestionsAccepted?: number
  namesLeftOut?: number
  causes?: Causes
  handOver?: HandOver
  durationMs: number
}): void {
  const data: AnalyticsProps = {
    source: props.source,
    format: props.format,
    cardCount: props.cardCount,
    reader: props.handOver ? 'engine' : 'page',
    duration_ms: props.durationMs,
  }
  if (props.handOver) {
    data['engine_reason'] = props.handOver
  }
  if (props.suggestionsAccepted) {
    data['suggestionsAccepted'] = props.suggestionsAccepted
  }
  if (props.namesLeftOut) {
    data['namesLeftOut'] = props.namesLeftOut
  }
  if (props.inputLength != null) {
    data['inputLength'] = props.inputLength
  }
  if (props.lineCount != null) {
    data['lineCount'] = props.lineCount
  }
  const { primary, counts } = causeProps(props.causes ?? {})
  if (primary) {
    Object.assign(data, counts, { cause: primary })
  }
  track(EVENTS.DECK_PASTE, data)
}

/**
 * A pasted decklist the check refused. Carries the step that refused it and a count per
 * bounded cause; never the decklist, card names or error text.
 */
export function trackDeckImportRejected(props: {
  source: DeckListSource
  stage: 'parse'
  causes: Causes
  errorCount: number
  inputLength: number
  lineCount: number
  format?: DecklistDialect
  rowResolution?: DecklistRowResolution
  unavailable?: DecklistUnavailable
  durationMs: number
}): void {
  const data: AnalyticsProps = {
    source: props.source,
    stage: props.stage,
    errorCount: props.errorCount,
    inputLength: props.inputLength,
    lineCount: props.lineCount,
    duration_ms: props.durationMs,
  }
  const { primary, counts } = causeProps(props.causes)
  Object.assign(data, counts, { cause: primary ?? 'other' })
  if (props.format) {
    data['format'] = props.format
  }
  if (props.rowResolution) {
    data['row_resolution'] = props.rowResolution
  }
  if (props.unavailable) {
    data['unavailable_reason'] = props.unavailable
  }
  track(EVENTS.DECK_IMPORT_REJECTED, data)
}

/** A link was pasted where a list goes: a wish, not a failed import. Its deck site, never the URL. */
export function trackDeckLinkPasted(source: DeckListSource, linkHost: DeckLinkHost): void {
  track(EVENTS.DECK_LINK_PASTED, { source, link_host: linkHost })
}
