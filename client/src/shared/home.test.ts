import { beforeEach, expect, test } from 'bun:test'
import { forgetPageWritesForTest, localStore } from './browser-storage'
import { homePath, markPlayed, settleHome, STORAGE_KEY_GAME_PLAYER } from './home'

beforeEach(() => {
  forgetPageWritesForTest()
  localStore.removeItem('forge:played')
  localStore.removeItem(STORAGE_KEY_GAME_PLAYER)
})

test('home is the landing until this browser has played', () => {
  expect(homePath('/')).toBe('/')
  markPlayed()
  expect(homePath('/')).toBe('/play/game')
  expect(homePath('/?utm_source=x')).toBe('/play/game?utm_source=x')
})

test('a deck picked before the mark existed counts as having played', () => {
  localStore.setItem(STORAGE_KEY_GAME_PLAYER, '{}')
  expect(homePath('/')).toBe('/play/game')
})

test('only home moves', () => {
  markPlayed()
  for (const path of ['/about', '/login?returnTo=/decks', '/play/game', '/changelog']) {
    expect(homePath(path)).toBe(path)
  }
})

test('a page opened on home moves to Play and tells the analytics filter', () => {
  const globals = ['window', 'location', 'history'] as const
  const saved = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const replaced: unknown[] = []
  const window: { forgeWebSkippedLanding?: boolean } = {}
  const stubs = {
    window,
    location: { pathname: '/', search: '' },
    history: { replaceState: (...args: unknown[]) => replaced.push(args[2]) },
  }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, { configurable: true, value: stubs[key] })
  }
  try {
    settleHome()
    expect(replaced).toEqual([])
    expect(window.forgeWebSkippedLanding).toBeUndefined()
    markPlayed()
    settleHome()
    expect(replaced).toEqual(['/play/game'])
    expect(window.forgeWebSkippedLanding).toBe(true)
  } finally {
    globals.forEach((key, index) => {
      const descriptor = saved[index]
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor)
      } else {
        Reflect.deleteProperty(globalThis, key)
      }
    })
  }
})

test('installed guests skip the landing, retaining format and explicit links', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: query.includes('display-mode: standalone') }),
  })
  try {
    expect(homePath('/')).toBe('/play/game')
    expect(homePath('/?format=constructed')).toBe('/play/game?format=constructed')
    expect(homePath('/puzzles')).toBe('/puzzles')
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'matchMedia', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'matchMedia')
    }
  }
})
