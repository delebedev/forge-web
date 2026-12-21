import { afterEach, describe, expect, it } from 'bun:test'
import { loadStoredDeck, saveStoredDeck } from '@engine/runtime/gre-launch'
import { loadGreMatchConfig, saveGreMatchConfig } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'
import { pageStorage } from './browser-storage'

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  }
}

function quotaStorage(): Storage {
  const storage = memoryStorage()
  storage.setItem = () => {
    throw new DOMException('quota', 'QuotaExceededError')
  }
  return storage
}

const failures: Record<string, () => Storage | null> = {
  'storage is null': () => null,
  'reading storage throws': () => {
    throw new DOMException('blocked', 'SecurityError')
  },
  'setItem throws': quotaStorage,
}

describe('pageStorage', () => {
  for (const [failure, open] of Object.entries(failures)) {
    it(`keeps this page's writes when ${failure}`, () => {
      const storage = pageStorage(open)
      expect(storage.getItem('deck')).toBeNull()
      expect(storage.setItem('deck', 'mono red')).toBe(false)
      expect(storage.getItem('deck')).toBe('mono red')
      storage.removeItem('deck')
      expect(storage.getItem('deck')).toBeNull()
    })
  }

  it('writes through to the browser when it accepts', () => {
    const browser = memoryStorage()
    const storage = pageStorage(() => browser)
    expect(storage.setItem('deck', 'mono red')).toBe(true)
    expect(browser.getItem('deck')).toBe('mono red')
  })

  it('returns to the browser once it accepts a write again', () => {
    let full = true
    const browser = memoryStorage()
    const accept = browser.setItem
    browser.setItem = (key, value) => {
      if (full) {
        throw new DOMException('quota', 'QuotaExceededError')
      }
      accept(key, value)
    }
    const storage = pageStorage(() => browser)
    expect(storage.setItem('deck', 'first')).toBe(false)
    full = false
    expect(storage.setItem('deck', 'second')).toBe(true)
    browser.setItem('deck', 'from another tab')
    expect(storage.getItem('deck')).toBe('from another tab')
  })
})

const deck: DeckDetail = {
  id: 'starter-red',
  name: 'Starter Red',
  colors: ['R'],
  cards: [],
  stats: { totalCards: 60, creatures: 0, nonCreatures: 0, lands: 0, manaCurve: {}, averageCmc: 0 },
  hasCommander: false,
  content: '20 Raging Goblin\n20 Shock\n20 Mountain',
}

describe('deck choice and game start without browser storage', () => {
  const local = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const session = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')

  function blockStorage(open: () => Storage | null): void {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(globalThis, name, { configurable: true, get: open })
    }
  }

  afterEach(() => {
    for (const [name, descriptor] of [
      ['localStorage', local],
      ['sessionStorage', session],
    ] as const) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor)
      } else {
        delete (globalThis as Record<string, unknown>)[name]
      }
    }
  })

  for (const [failure, open] of Object.entries(failures)) {
    it(`keeps the chosen deck and the match config when ${failure}`, () => {
      blockStorage(open)
      expect(() => saveStoredDeck('forge:test:deck', deck)).not.toThrow()
      expect(loadStoredDeck('forge:test:deck')?.id).toBe('starter-red')
      saveGreMatchConfig({
        execution: 'browser',
        seat1Deck: deck.content!,
        gameType: 'constructed',
      })
      expect(loadGreMatchConfig()?.seat1Deck).toBe(deck.content!)
    })
  }
})
