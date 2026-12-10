import { expect, test } from 'bun:test'
import { decideEntry, DECK_BOX_SHARE_PERCENT, type EntryVariantInputs } from './entry-variant'

const DRAW = 'forgeweb:entry-variant'
const PIN = 'forgeweb:entry-variant:override'
const RETURNING = { created: false, storage: 'persistent' } as const

function inputs(
  overrides: Partial<EntryVariantInputs> = {},
  store = new Map<string, string>(),
): EntryVariantInputs & { store: Map<string, string> } {
  return {
    store,
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
      removeItem: (key) => void store.delete(key),
    },
    search: '',
    hostname: 'forgeweb.app',
    production: true,
    desktop: true,
    smoke: false,
    newDevice: { created: true, storage: 'persistent' },
    random: () => 0.1,
    share: 50,
    ...overrides,
  }
}

test('the shipped share is a meaningful value', () => {
  expect([0, 50, 100]).toContain(DECK_BOX_SHARE_PERCENT)
})

test('a new persistent desktop device on the production host is drawn and keeps its arm', () => {
  const first = inputs({ random: () => 0.49 })
  expect(decideEntry(first)).toEqual({ shown: 'deck-box', reported: 'deck-box' })
  expect(first.store.get(DRAW)).toBe('deck-box')

  expect(decideEntry(inputs({ random: () => 0.5 }))).toEqual({
    shown: 'control',
    reported: 'control',
  })

  // A later visit fails every gate and would draw differently, yet the stored arm wins.
  const later = inputs(
    { newDevice: RETURNING, random: () => 0.9, smoke: true, hostname: 'localhost' },
    first.store,
  )
  expect(decideEntry(later)).toEqual({ shown: 'deck-box', reported: 'deck-box' })
})

test.each([
  ['a returning device', { newDevice: RETURNING }],
  ['memory-only storage', { newDevice: { created: true, storage: 'memory' as const } }],
  ['a phone or tablet', { desktop: false }],
  ['a preview host', { hostname: 'preview.example.dev' }],
  ['a development build', { production: false }],
  ['smoke traffic', { smoke: true }],
])('%s is not drawn', (_name, overrides) => {
  const page = inputs(overrides)
  expect(decideEntry(page)).toEqual({ shown: 'control', reported: null })
  expect(page.store.size).toBe(0)
})

test('share 100 shows the deck box on every desktop and draws nobody', () => {
  const fresh = inputs({ share: 100 })
  expect(decideEntry(fresh)).toEqual({ shown: 'deck-box', reported: null })
  expect(fresh.store.size).toBe(0)
  const old = inputs({ share: 100, newDevice: RETURNING })
  expect(decideEntry(old)).toEqual({ shown: 'deck-box', reported: null })
  expect(old.store.size).toBe(0)
  const stored = inputs({ share: 100 }, new Map([[DRAW, 'control']]))
  expect(decideEntry(stored)).toEqual({ shown: 'deck-box', reported: 'control' })
  expect(decideEntry(inputs({ share: 100, desktop: false })).shown).toBe('control')
})

test('share 0 shows control to everyone, still reporting a stored draw', () => {
  const fresh = inputs({ share: 0 })
  expect(decideEntry(fresh)).toEqual({ shown: 'control', reported: null })
  expect(fresh.store.size).toBe(0)
  const stored = inputs({ share: 0 }, new Map([[DRAW, 'deck-box']]))
  expect(decideEntry(stored)).toEqual({ shown: 'control', reported: 'deck-box' })
})

test('?entry pins an arm on any host, reports nothing, and ?entry=default clears it', () => {
  const store = new Map<string, string>()
  const pinned = inputs({ search: '?entry=deck-box', hostname: 'localhost', desktop: false }, store)
  expect(decideEntry(pinned)).toEqual({ shown: 'deck-box', reported: null })
  expect(store.get(PIN)).toBe('deck-box')

  // The pin outlives the query and wins over a stored draw and the share.
  store.set(DRAW, 'control')
  expect(decideEntry(inputs({ hostname: 'localhost' }, store))).toEqual({
    shown: 'deck-box',
    reported: null,
  })
  expect(decideEntry(inputs({ search: '?entry=control', share: 100 }, store))).toEqual({
    shown: 'control',
    reported: null,
  })

  expect(decideEntry(inputs({ search: '?entry=default' }, store))).toEqual({
    shown: 'control',
    reported: 'control',
  })
  expect(store.has(PIN)).toBe(false)
})

test('an unknown ?entry value is ignored and unreadable storage falls back to control', () => {
  const unknown = inputs({ search: '?entry=other', newDevice: RETURNING })
  expect(decideEntry(unknown)).toEqual({ shown: 'control', reported: null })
  const broken = inputs()
  broken.storage = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => undefined,
    removeItem: () => undefined,
  }
  expect(decideEntry(broken)).toEqual({ shown: 'control', reported: null })
})
