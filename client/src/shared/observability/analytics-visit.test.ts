import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { trackVisitStart } from './analytics'
import { deviceIdOrigin, firstDeviceSession, resetDeviceIdForTest } from '../device-id'

type Event = { name: string; data?: Record<string, string | number | boolean> }

const restore: (() => void)[] = []

beforeEach(() => resetDeviceIdForTest())

afterEach(() => {
  restore.splice(0).forEach((undo) => undo())
  resetDeviceIdForTest()
})

function stub(key: 'window' | 'localStorage', value: unknown): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, value })
  restore.push(() =>
    previous
      ? Object.defineProperty(globalThis, key, previous)
      : Reflect.deleteProperty(globalThis, key),
  )
}

/** A page at `pathname`, with an analytics filter that knows `/` and `/challenge/:challengeId`. */
function page(pathname: string, storage: Map<string, string> | null): Event[] {
  const events: Event[] = []
  stub('window', {
    location: { href: `https://forgeweb.app${pathname}`, pathname },
    sessionStorage: { getItem: () => null, setItem: () => undefined },
    forgeWebAnalyticsPath: (path: string) =>
      path === '/'
        ? '/'
        : path.startsWith('/challenge/')
          ? '/challenge/:challengeId'
          : '/not-found',
    umami: {
      track: (name: string, data?: Event['data']) => events.push({ name, data }),
      identify: () => undefined,
    },
  })
  stub(
    'localStorage',
    storage
      ? {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, value),
        }
      : {
          getItem: () => {
            throw new Error('denied')
          },
        },
  )
  return events
}

test('a first load creates a persistent device and reports its normalised entry path', () => {
  const storage = new Map<string, string>()
  const events = page('/challenge/some-puzzle', storage)

  trackVisitStart()

  expect(events).toEqual([
    {
      name: 'visit-start',
      data: expect.objectContaining({
        new_device: true,
        device_storage: 'persistent',
        entry_path: '/challenge/:challengeId',
        device_id: storage.get('forge.deviceId'),
      }),
    },
  ])
  expect(JSON.stringify(events)).not.toContain('some-puzzle')

  // The next page load finds the stored id.
  resetDeviceIdForTest()
  trackVisitStart()
  expect(events[1]?.data).toMatchObject({
    new_device: false,
    device_storage: 'persistent',
    device_id: storage.get('forge.deviceId'),
  })
})

test('a browser without storage keeps a page-long device', () => {
  const events = page('/', null)

  trackVisitStart()

  expect(events[0]?.data).toMatchObject({
    new_device: true,
    device_storage: 'memory',
    entry_path: '/',
    device_id: expect.any(String),
  })
})

test('the browser session that created the device stays its first across reloads', () => {
  const local = new Map<string, string>()
  const session = new Map<string, string>()
  const sessionStorage = {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => void session.set(key, value),
  }
  page('/', local)
  expect(firstDeviceSession(sessionStorage)).toBe(true)
  // A reload in the same session finds the id already stored, and keeps the session's answer.
  resetDeviceIdForTest()
  expect(deviceIdOrigin().created).toBe(false)
  expect(firstDeviceSession(sessionStorage)).toBe(true)
  // A later session of the same browser is not its first.
  session.clear()
  resetDeviceIdForTest()
  expect(firstDeviceSession(sessionStorage)).toBe(false)
})

test('visit-start no longer reports an entry variant', () => {
  const events = page('/', new Map())
  trackVisitStart()
  expect(events[0]?.data).not.toHaveProperty('entry_variant')
})

test('a load reports how it was reached, and a tab the browser discarded', () => {
  const events = page('/', new Map())
  const entries = spyOn(performance, 'getEntriesByType').mockReturnValue([
    { type: 'reload' } as PerformanceNavigationTiming,
  ])
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { wasDiscarded: true },
  })
  restore.push(() => {
    entries.mockRestore()
    if (previous) {
      Object.defineProperty(globalThis, 'document', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'document')
    }
  })

  trackVisitStart()

  expect(events[0]?.data).toMatchObject({ navigation: 'reload', was_discarded: true })
})
