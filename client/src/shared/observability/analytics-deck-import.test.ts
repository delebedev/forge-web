import { afterEach, describe, expect, it } from 'bun:test'
import { setAnalyticsAccountId, trackDeckImportOpened, trackSetupDeckSelected } from './analytics'
import {
  trackDeckImportRejected,
  trackDeckLinkPasted,
  trackDeckPaste,
} from './analytics-deck-import'

let restoreWindow: (() => void) | null = null

afterEach(() => {
  setAnalyticsAccountId(null)
  restoreWindow?.()
  restoreWindow = null
})

function capture() {
  const events: Array<{ name: string; data?: Record<string, string | number | boolean> }> = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { href: 'https://forgeweb.app/' },
      sessionStorage: { getItem: () => null },
      umami: {
        track: (name: string, data?: Record<string, string | number | boolean>) =>
          events.push({ name, data }),
        identify: () => undefined,
      },
    },
  })
  restoreWindow = () => {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
  return events
}

describe('deck import rejection analytics', () => {
  it('reports bounded cause counts and the leading cause without deck contents', () => {
    const events = capture()
    trackDeckImportRejected({
      source: 'setup',
      stage: 'parse',
      causes: { unrecognized_line: 1, card_not_found: 2 },
      errorCount: 3,
      inputLength: 120,
      lineCount: 9,
      format: 'tagged',
      rowResolution: 'some_resolved',
      durationMs: 2100,
    })

    expect(events).toHaveLength(1)
    expect(events[0]?.name).toBe('deck-import-rejected')
    expect(events[0]?.data).toMatchObject({
      stage: 'parse',
      source: 'setup',
      format: 'tagged',
      row_resolution: 'some_resolved',
      duration_ms: 2100,
      errorCount: 3,
      inputLength: 120,
      lineCount: 9,
      cause: 'card_not_found',
      cause_card_not_found: 2,
      cause_unrecognized_line: 1,
    })
    expect(Object.keys(events[0]?.data ?? {}).filter((key) => key.startsWith('cause_'))).toEqual([
      'cause_card_not_found',
      'cause_unrecognized_line',
    ])
  })

  it('reports a pasted link by its site alone, apart from refused lists', () => {
    const events = capture()
    const basics = {
      source: 'decks',
      stage: 'parse',
      errorCount: 1,
      lineCount: 1,
      inputLength: 30,
      durationMs: 1,
    } as const
    trackDeckLinkPasted('decks', 'moxfield')
    trackDeckImportRejected({
      ...basics,
      causes: { unavailable: 1 },
      format: 'mtgo',
      unavailable: 'catalog_load_failed',
    })
    expect(events).toHaveLength(2)
    expect(events[0]?.name).toBe('deck-link-pasted')
    expect(events[0]?.data).toMatchObject({ source: 'decks', link_host: 'moxfield' })
    for (const key of ['cause', 'format', 'inputLength', 'errorCount']) {
      expect(events[0]?.data).not.toHaveProperty(key)
    }
    expect(events[1]?.name).toBe('deck-import-rejected')
    expect(events[1]?.data).toMatchObject({
      source: 'decks',
      cause: 'unavailable',
      format: 'mtgo',
      unavailable_reason: 'catalog_load_failed',
    })
    expect(events[1]?.data).not.toHaveProperty('link_host')
    expect(events[1]?.data).not.toHaveProperty('row_resolution')
  })

  it('reports an opened paste by its dialect and size alone', () => {
    const events = capture()
    trackDeckPaste({
      source: 'setup',
      format: 'arena',
      cardCount: 59,
      suggestionsAccepted: 0,
      namesLeftOut: 2,
      handOver: 'unknown_name',
      durationMs: 3200,
    })

    expect(events[0]).toMatchObject({
      name: 'deck-paste',
      data: {
        source: 'setup',
        format: 'arena',
        cardCount: 59,
        namesLeftOut: 2,
        reader: 'engine',
        engine_reason: 'unknown_name',
        duration_ms: 3200,
      },
    })
    expect(events[0]?.data).not.toHaveProperty('suggestionsAccepted')
    expect(events[0]?.data).not.toHaveProperty('cause')
  })

  it('reports why an opened paste cannot start a game yet', () => {
    const events = capture()
    trackDeckPaste({
      source: 'decks',
      format: 'arena',
      cardCount: 100,
      causes: { color_identity: 1 },
      durationMs: 1,
    })

    expect(events).toMatchObject([
      { name: 'deck-paste', data: { cause: 'color_identity', cause_color_identity: 1 } },
    ])
  })
})

it('says that the page read a plain list, without a reason', () => {
  const events = capture()
  trackDeckPaste({ source: 'decks', format: 'arena', cardCount: 60, durationMs: 90 })
  expect(events[0]?.data).toMatchObject({ reader: 'page', duration_ms: 90 })
  expect(events[0]?.data).not.toHaveProperty('engine_reason')
})

describe('game setup deck choice', () => {
  it('sends where the deck came from and its format, once per pick, without the deck', () => {
    const events = capture()

    trackSetupDeckSelected({ source: 'saved', format: 'constructed', deckId: 'deck-secret-1' })
    trackSetupDeckSelected({ source: 'saved', format: 'constructed', deckId: 'deck-secret-1' })
    trackSetupDeckSelected({ source: 'starter', format: 'commander', deckId: 'starter-1' })
    trackSetupDeckSelected({ source: 'saved', format: 'constructed', deckId: 'deck-secret-1' })
    // Two unnamed imports share an id, but each is a new pick.
    trackSetupDeckSelected({ source: 'imported', format: 'constructed', deckId: 'pasted:x' })
    trackSetupDeckSelected({ source: 'imported', format: 'constructed', deckId: 'pasted:x' })
    trackDeckImportOpened('setup')
    trackDeckImportOpened('decks')

    expect(events.map(({ name, data }) => [name, data?.['source'], data?.['format']])).toEqual([
      ['setup-deck-selected', 'saved', 'constructed'],
      ['setup-deck-selected', 'starter', 'commander'],
      ['setup-deck-selected', 'saved', 'constructed'],
      ['setup-deck-selected', 'imported', 'constructed'],
      ['setup-deck-selected', 'imported', 'constructed'],
      ['deck-import-opened', 'setup', undefined],
      ['deck-import-opened', 'decks', undefined],
    ])
    expect(JSON.stringify(events)).not.toContain('secret')
  })
})
