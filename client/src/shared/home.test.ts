import { beforeEach, expect, test } from 'bun:test'
import { forgetPageWritesForTest, localStore } from './browser-storage'
import { homePath, markPlayed, STORAGE_KEY_GAME_PLAYER } from './home'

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
  for (const path of ['/about', '/login?returnTo=/decks', '/play/game', '/roadmap']) {
    expect(homePath(path)).toBe(path)
  }
})
