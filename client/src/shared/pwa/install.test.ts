import { expect, test } from 'bun:test'
import { localStore, sessionStore } from '@shared/browser-storage'
import {
  canShowInstallGuide,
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
    expect(canShowInstallGuide()).toBe(true)
    phone.standalone = true
    expect(canShowInstallGuide()).toBe(false)
    phone.standalone = false
    phone.userAgent = 'Macintosh Version/18.6 Safari/604.1'
    expect(canShowInstallGuide()).toBe(false)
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
