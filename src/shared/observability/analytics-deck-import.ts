/**
 * Pasted-decklist events: a clean paste, a refusal, how unresolved names were recovered,
 * and the deck box's ready-made game.
 */

import {
  DECKLIST_REJECTION_CAUSES,
  type DecklistRejectionCause,
} from '@shared/cards/decklist-rejection'
import { UNRESOLVED_NAME_KINDS, type UnresolvedNameKind } from '@shared/cards/unresolved-card-names'
import type { DeckLinkHost, DecklistDialect } from '@shared/cards/decklist-dialect'
import { EVENTS, track, type AnalyticsProps } from './analytics'

/** Where a decklist was pasted: the home page deck box, `/play/game`, or Decks. */
export type DeckListSource = 'home' | 'setup' | 'decks'

/**
 * A pasted decklist checked clean and is being used. `format` is the bounded dialect the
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
  stage: 'parse' | 'prepare' | 'validate'
  causes: Partial<Record<DecklistRejectionCause, number>>
  errorCount: number
  inputLength: number
  lineCount: number
  unresolved?: Partial<Record<UnresolvedNameKind, number>>
  linkHost?: DeckLinkHost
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
  for (const kind of UNRESOLVED_NAME_KINDS) {
    const count = props.unresolved?.[kind]
    if (count) {
      data[`unresolved_${kind}`] = count
    }
  }
  if (props.linkHost) {
    data['link_host'] = props.linkHost
  }
  track(EVENTS.DECK_IMPORT_REJECTED, data)
}

/**
 * Importing a deck the dialog accepted threw. Carries the paste's size only, never the error
 * text, which can quote card names.
 */
export function trackDeckImportException(props: {
  source: DeckListSource
  inputLength: number
  lineCount: number
}): void {
  track(EVENTS.DECK_IMPORT_REJECTED, {
    source: props.source,
    stage: 'exception',
    cause: 'exception',
    errorCount: 1,
    inputLength: props.inputLength,
    lineCount: props.lineCount,
  })
}

/**
 * The player recovered unresolved decklist names: `suggestion` accepted one
 * suggestion, `all_suggestions` accepted every offered suggestion, `without` left the
 * unresolved lines out. Carries the bounded kinds of the names affected, never names.
 */
export function trackDeckImportUnresolved(props: {
  source: DeckListSource
  action: 'suggestion' | 'all_suggestions' | 'without'
  kinds: Partial<Record<UnresolvedNameKind, number>>
}): void {
  const data: AnalyticsProps = {
    source: props.source,
    action: props.action,
    count: UNRESOLVED_NAME_KINDS.reduce((total, kind) => total + (props.kinds[kind] ?? 0), 0),
  }
  for (const kind of UNRESOLVED_NAME_KINDS) {
    const value = props.kinds[kind]
    if (value) {
      data[`kind_${kind}`] = value
    }
  }
  track(EVENTS.DECK_IMPORT_UNRESOLVED, data)
}

/** The deck box's "No deck?" link started a ready-made game, from home or `/play/game`. */
export function trackDeckBoxReadyMade(source: 'home' | 'setup'): void {
  track(EVENTS.DECK_BOX_READY_MADE, { source })
}
