/** Pasted-decklist events: a list that opened as a deck, and one that was refused. */

import {
  DECKLIST_REJECTION_CAUSES,
  type DecklistRejectionCause,
  type DecklistRowResolution,
  type DecklistUnavailable,
} from '@shared/cards/decklist-rejection'
import type { DeckLinkHost, DecklistDialect } from '@shared/cards/decklist-dialect'
import { EVENTS, track, type AnalyticsProps } from './analytics'

/** Where a decklist was pasted: `/play/game` or Decks. */
export type DeckListSource = 'setup' | 'decks'

/**
 * A pasted decklist opened as a deck. `format` is the bounded dialect the
 * text was written in, never the text.
 */
export function trackDeckPaste(props: {
  source: DeckListSource
  format: DecklistDialect
  cardCount: number
  inputLength?: number
  lineCount?: number
  suggestionsAccepted?: number
  namesLeftOut?: number
}): void {
  const data: AnalyticsProps = {
    source: props.source,
    format: props.format,
    cardCount: props.cardCount,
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
  track(EVENTS.DECK_PASTE, data)
}

/**
 * A pasted decklist the check refused. Carries the step that refused it and a count per
 * bounded cause; never the decklist, card names or error text. A pasted link carries
 * its bounded deck site as `link_host`, never the URL.
 */
export function trackDeckImportRejected(props: {
  source: DeckListSource
  stage: 'parse'
  causes: Partial<Record<DecklistRejectionCause, number>>
  errorCount: number
  inputLength: number
  lineCount: number
  linkHost?: DeckLinkHost
  format?: DecklistDialect
  rowResolution?: DecklistRowResolution
  unavailable?: DecklistUnavailable
}): void {
  const data: AnalyticsProps = {
    source: props.source,
    stage: props.stage,
    errorCount: props.errorCount,
    inputLength: props.inputLength,
    lineCount: props.lineCount,
  }
  let primary: DecklistRejectionCause | null = null
  for (const cause of DECKLIST_REJECTION_CAUSES) {
    const count = props.causes[cause]
    if (!count) {
      continue
    }
    data[`cause_${cause}`] = count
    if (primary === null || count > (props.causes[primary] ?? 0)) {
      primary = cause
    }
  }
  data['cause'] = primary ?? 'other'
  if (props.linkHost) {
    data['link_host'] = props.linkHost
  } else {
    if (props.format) {
      data['format'] = props.format
    }
    if (props.rowResolution) {
      data['row_resolution'] = props.rowResolution
    }
    if (props.unavailable) {
      data['unavailable_reason'] = props.unavailable
    }
  }
  track(EVENTS.DECK_IMPORT_REJECTED, data)
}
