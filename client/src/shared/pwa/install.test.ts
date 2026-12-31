import { expect, test } from 'bun:test'
import { localStore, sessionStore } from '@shared/browser-storage'
import {
  installPlatform,
  markInstallSeen,
  qualifiesForInstall,
  queueInstallSuggestion,
  suggestInstall,
} from './install'

test('any playable puzzle, completed game or third turn qualifies, but watching does not', () => {
  const board = { boardReady: true, gameOver: false, turnNumber: 1 }
  expect(qualifiesForInstall({ ...board, boardReady: false }, true, true)).toBe(false)
  expect(qualifiesForInstall(board, true, true)).toBe(true)
  expect(qualifiesForInstall({ ...board, turnNumber: 2 }, true, false)).toBe(false)
  expect(qualifiesForInstall({ ...board, turnNumber: 3 }, true, false)).toBe(true)
  expect(qualifiesForInstall({ ...board, gameOver: true }, true, false)).toBe(true)
  expect(qualifiesForInstall({ ...board, gameOver: true }, false, false)).toBe(false)
})

test('Safari suggests installation once and keeps the menu available', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const phone = {
    userAgent: 'iPhone; CPU iPhone OS 18_6 Version/18.6 Safari/604.1',
    standalone: false,
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: phone })
  try {
    expect(suggestInstall('game')).toBe(false)
    queueInstallSuggestion()
    expect(suggestInstall('match')).toBe(false)
    expect(suggestInstall('browser-challenge')).toBe(false)
    expect(suggestInstall('puzzles')).toBe(true)
    expect(suggestInstall('game')).toBe(true)
    markInstallSeen()
    queueInstallSuggestion()
    expect(suggestInstall('game')).toBe(false)
    expect(installPlatform()).toBe('ios')
    phone.standalone = true
    expect(installPlatform()).toBeNull()
    phone.standalone = false
    phone.userAgent = 'Macintosh Version/18.6 Safari/604.1'
    expect(installPlatform()).toBeNull()
  } finally {
    localStore.removeItem('forge:install-guide-seen')
    sessionStore.removeItem('forge:install-pending')
    if (previous) {
      Object.defineProperty(globalThis, 'navigator', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'navigator')
    }
  }
})

test('Chrome on Android gets the guide in a browser tab, while standalone and WebViews do not', () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const previousMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  const chrome =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/145.0.0.0 Mobile Safari/537.36'
  const phone = { userAgent: chrome }
  let standalone = false
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: phone })
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: standalone }),
  })
  try {
    expect(installPlatform()).toBe('android')
    queueInstallSuggestion()
    expect(suggestInstall('game')).toBe(true)
    standalone = true
    expect(installPlatform()).toBeNull()
    expect(suggestInstall('game')).toBe(false)
    standalone = false
    phone.userAgent = chrome.replace('; K)', '; K; wv)')
    expect(installPlatform()).toBeNull()
    phone.userAgent = chrome.replace('Linux; Android 10; K', 'X11; Linux x86_64')
    expect(installPlatform()).toBeNull()
  } finally {
    sessionStore.removeItem('forge:install-pending')
    for (const [key, descriptor] of [
      ['navigator', previousNavigator],
      ['matchMedia', previousMatchMedia],
    ] as const) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor)
      } else {
        Reflect.deleteProperty(globalThis, key)
      }
    }
  }
})
