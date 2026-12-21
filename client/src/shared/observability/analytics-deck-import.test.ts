import { afterEach, describe, expect, it } from 'bun:test'
import { setAnalyticsAccountId, trackDeckImportOpened, trackSetupDeckSelected } from './analytics'
import {
  trackDeckImportException,
  trackDeckImportRejected,
  trackDeckImportUnresolved,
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
    })

    expect(events).toHaveLength(1)
    expect(events[0]?.name).toBe('deck-import-rejected')
    expect(events[0]?.data).toMatchObject({
      stage: 'parse',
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

  it('adds bounded unresolved-name kinds to a rejection', () => {
    const events = capture()
    trackDeckImportRejected({
      source: 'setup',
      stage: 'parse',
      causes: { card_not_found: 3 },
      errorCount: 3,
      inputLength: 80,
      lineCount: 4,
      unresolved: { close_match: 2, alchemy_prefix: 1 },
    })

    expect(events[0]?.data).toMatchObject({
      cause_card_not_found: 3,
      unresolved_close_match: 2,
      unresolved_alchemy_prefix: 1,
    })
    expect(events[0]?.data).not.toHaveProperty('unresolved_other')
  })

  it('reports an import that threw by its size alone', () => {
    const events = capture()
    trackDeckImportException({ source: 'decks', inputLength: 64, lineCount: 3 })

    expect(events).toEqual([
      {
        name: 'deck-import-rejected',
        data: expect.objectContaining({
          stage: 'exception',
          cause: 'exception',
          errorCount: 1,
          inputLength: 64,
          lineCount: 3,
        }),
      },
    ])
    expect(Object.keys(events[0]?.data ?? {}).sort()).toEqual(
      [
        'browser_family',
        'browser_version',
        'cause',
        'device_id',
        'errorCount',
        'inputLength',
        'lineCount',
        'os_family',
        'os_version',
        'release',
        'rollout',
        'source',
        'stage',
        'traffic',
      ].sort(),
    )
  })

  it('reports how unresolved names were recovered without naming them', () => {
    const events = capture()
    trackDeckImportUnresolved({
      source: 'setup',
      action: 'without',
      kinds: { other: 1, non_ascii: 1 },
    })
    trackDeckPaste({
      source: 'setup',
      format: 'arena',
      cardCount: 59,
      suggestionsAccepted: 0,
      namesLeftOut: 2,
    })

    expect(events.map(({ name }) => name)).toEqual(['deck-import-unresolved', 'deck-paste'])
    expect(events[0]?.data).toMatchObject({
      source: 'setup',
      action: 'without',
      count: 2,
      kind_other: 1,
      kind_non_ascii: 1,
    })
    expect(events[1]?.data).toMatchObject({
      source: 'setup',
      format: 'arena',
      cardCount: 59,
      namesLeftOut: 2,
    })
    expect(events[1]?.data).not.toHaveProperty('suggestionsAccepted')
  })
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
