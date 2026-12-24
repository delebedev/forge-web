import { afterEach, describe, expect, it } from 'bun:test'
import {
  appendSessionReplayScript,
  sampledForReplay,
  sessionReplayInputs,
  shouldLoadSessionReplay,
} from './session-replay'

function policy(overrides: Partial<Parameters<typeof shouldLoadSessionReplay>[0]> = {}): boolean {
  return shouldLoadSessionReplay({
    production: true,
    hostname: 'forgeweb.app',
    pathname: '/',
    smoke: false,
    firstDeviceSession: false,
    sampled: false,
    ...overrides,
  })
}

describe('session replay policy', () => {
  it('keeps one stable landing sample decision per browser session', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    }

    expect(sampledForReplay(storage, () => 0.09)).toBe(true)
    expect(sampledForReplay(storage, () => 0.99)).toBe(true)
    values.clear()
    expect(sampledForReplay(storage, () => 0.1)).toBe(false)
  })

  it("records a new browser's first session and a sample of the rest", () => {
    expect(policy({ firstDeviceSession: true })).toBe(true)
    expect(policy({ firstDeviceSession: true, pathname: '/play/game' })).toBe(true)
    // A returning browser outside the sample is not recorded anywhere, signed in or not.
    for (const pathname of ['/', '/decks', '/decks/deck-1', '/play/game', '/match/match-1']) {
      expect(policy({ pathname })).toBe(false)
    }
    expect(policy({ sampled: true })).toBe(true)
    expect(policy({ sampled: true, pathname: '/play/game' })).toBe(true)
  })

  it('excludes previews, development routes, and operator smoke, even for a new browser', () => {
    for (const eligible of [{ sampled: true }, { firstDeviceSession: true }]) {
      expect(policy({ hostname: '127.0.0.1', ...eligible })).toBe(false)
      expect(policy({ production: false, ...eligible })).toBe(false)
      expect(policy({ pathname: '/dev/game', ...eligible })).toBe(false)
      expect(policy({ smoke: true, pathname: '/play/game', ...eligible })).toBe(false)
    }
  })

  it('appends the existing recorder once with its website identity', () => {
    const scripts: Array<{
      id: string
      src: string
      defer: boolean
      dataset: Record<string, string>
    }> = []
    const target = {
      getElementById: (id: string) => scripts.find((script) => script.id === id) ?? null,
      querySelector: (selector: string) =>
        scripts.find((script) => selector.includes(script.src.split('?')[0] ?? '')) ?? null,
      createElement: () => ({ id: '', src: '', defer: false, dataset: {} }),
      head: { append: (script: (typeof scripts)[number]) => scripts.push(script) },
    } as unknown as Document

    expect(appendSessionReplayScript(target)).toBe(true)
    expect(appendSessionReplayScript(target)).toBe(false)
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).toMatchObject({
      id: 'forgeweb-session-recorder',
      defer: true,
      dataset: { websiteId: WEBSITE_ID_FOR_TEST },
    })
  })
})

const WEBSITE_ID_FOR_TEST = '6848b600-243c-4cda-aca4-efdd3ea9ec1e'

describe('session replay inputs', () => {
  function page(href: string, stored: Record<string, string> = {}) {
    const url = new URL(href)
    const storage = new Map(Object.entries(stored))
    return {
      location: { href, hostname: url.hostname, pathname: url.pathname },
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
      },
    }
  }

  it('reads a smoke landing and the stored smoke flag as smoke traffic', () => {
    const smokeLanding = page('https://forgeweb.app/play/game?traffic=smoke')
    expect(sessionReplayInputs(smokeLanding)?.smoke).toBe(true)
    const storedFlag = page('https://forgeweb.app/play/game', { 'forgeweb:telemetry:test': 'true' })
    expect(sessionReplayInputs(storedFlag)?.smoke).toBe(true)
    expect(sessionReplayInputs(page('https://forgeweb.app/play/game'))?.smoke).toBe(false)
  })

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')

  afterEach(() => {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  })

  it('reads the browser window when no page is given', () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: page('https://forgeweb.app/play/game?traffic=smoke'),
    })
    expect(sessionReplayInputs()?.smoke).toBe(true)
  })
})

it('does not record either side of a private table even for first visits', () => {
  for (const pathname of ['/play/friends', '/play/friend', '/play/friend/', '/play/table']) {
    expect(policy({ pathname, sampled: true, firstDeviceSession: true })).toBe(false)
  }
})
