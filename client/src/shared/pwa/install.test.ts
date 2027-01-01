import { expect, mock, test } from 'bun:test'
import { localStore, sessionStore } from '@shared/browser-storage'
import {
  installPlatform,
  markInstallSeen,
  promptAndroidInstall,
  qualifiesForInstall,
  queueInstallSuggestion,
  startAndroidInstall,
  suggestInstall,
} from './install'
import { requestInstall } from './InstallGuide'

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

const androidChrome =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/145.0.0.0 Mobile Safari/537.36'

function stubGlobals(values: Record<string, unknown>) {
  const previous = Object.entries(values).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    return [key, descriptor] as const
  })
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor)
      } else {
        Reflect.deleteProperty(globalThis, key)
      }
    }
  }
}

test('Chrome on Android offers installation on mobile and desktop sites', () => {
  const phone = {
    userAgent: androidChrome,
    maxTouchPoints: 5,
    userAgentData: { brands: [{ brand: 'Google Chrome' }] },
  }
  let standalone = false
  let coarse = true
  const restore = stubGlobals({
    navigator: phone,
    matchMedia: (query: string) => ({
      matches: query === '(pointer: coarse)' ? coarse : standalone,
    }),
  })
  try {
    expect(installPlatform()).toBe('android')
    queueInstallSuggestion()
    expect(suggestInstall('game')).toBe(true)
    standalone = true
    expect(installPlatform()).toBeNull()
    expect(suggestInstall('game')).toBe(false)
    standalone = false
    phone.userAgentData.brands = [{ brand: 'Chromium' }, { brand: 'Brave' }]
    expect(installPlatform()).toBeNull()
    phone.userAgentData.brands = [{ brand: 'Google Chrome' }]
    phone.userAgent = androidChrome.replace('Linux; Android 10; K', 'X11; Linux x86_64')
    expect(installPlatform()).toBe('android')
    coarse = false
    expect(installPlatform()).toBeNull()
    coarse = true
    phone.maxTouchPoints = 0
    expect(installPlatform()).toBeNull()
  } finally {
    sessionStore.removeItem('forge:install-pending')
    restore()
  }
})

test('an Android WebView and Xiaomi Browser do not get the Chrome guide', () => {
  const phone = { userAgent: androidChrome.replace('; K)', '; K; wv)') }
  const restore = stubGlobals({ navigator: phone })
  try {
    expect(installPlatform()).toBeNull()
    phone.userAgent = androidChrome + ' MiuiBrowser/19.0.0'
    expect(installPlatform()).toBeNull()
  } finally {
    restore()
  }
})

test('installation falls back to the guide and reports one install with its first source', async () => {
  const sent: unknown[] = []
  const umami = {
    identify: () => {},
    track: (name: string, { source, outcome }: Record<string, unknown>) =>
      sent.push([name, source, outcome]),
  }
  const browser = Object.assign(new EventTarget(), { umami })
  const restore = stubGlobals({ navigator: { userAgent: androidChrome }, window: browser })
  const showGuide = mock(() => {})
  const prompt = mock(async () => ({ outcome: 'dismissed' }))
  try {
    startAndroidInstall()
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt })
    browser.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)

    const request = requestInstall('menu', 'android', showGuide)
    expect(prompt).toHaveBeenCalledTimes(1)
    await request
    expect(showGuide).not.toHaveBeenCalled()

    await requestInstall('menu', 'android', showGuide)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(showGuide).toHaveBeenCalledTimes(1)

    const expired = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {
        throw new Error('Prompt expired')
      },
    })
    browser.dispatchEvent(expired)
    await requestInstall('after-game', 'android', showGuide)
    expect(showGuide).toHaveBeenCalledTimes(2)

    browser.dispatchEvent(new Event('appinstalled'))
    expect(installPlatform()).toBeNull()
    expect(await promptAndroidInstall('menu')).toBe(false)
    browser.dispatchEvent(new Event('appinstalled'))
    expect(sent).toEqual([
      ['install-prompt', 'menu', 'dismissed'],
      ['install-guide-open', 'menu', undefined],
      ['install-guide-open', 'after-game', undefined],
      ['app-installed', 'after-game', undefined],
    ])
  } finally {
    localStore.removeItem('forge:install-guide-seen')
    sessionStore.removeItem('forge:install-pending')
    restore()
  }
})
