import { forgetPageWritesForTest, localStore } from '@shared/browser-storage'

const DEVICE_ID_KEY = 'forge.deviceId'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const DEVICE_ID_HEADER = 'X-Device-Id'

let cached: string | null = null
let created = false
let storage: 'persistent' | 'memory' = 'persistent'

/**
 * A random id for this browser, kept in localStorage. It keys replay uploads and telemetry
 * for players without an account. Without storage it lasts for the page.
 */
export function deviceId(): string {
  if (cached) {
    return cached
  }
  cached = localStore.getItem(DEVICE_ID_KEY)
  if (!cached || !UUID_V4.test(cached)) {
    created = true
    cached = crypto.randomUUID()
    storage = localStore.setItem(DEVICE_ID_KEY, cached) ? 'persistent' : 'memory'
  }
  return cached
}

/** Whether this page load created the device id, and whether it outlives the page. */
export function deviceIdOrigin(): { created: boolean; storage: 'persistent' | 'memory' } {
  deviceId()
  return { created, storage }
}

const FIRST_SESSION_KEY = 'forgeweb:device:first-session'

/**
 * Whether this browser session is the device's first: a page in it created the device id. The
 * answer is kept in session storage, so reloads and navigations within the session keep it.
 */
export function firstDeviceSession(session: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  try {
    if (session.getItem(FIRST_SESSION_KEY) === 'true') {
      return true
    }
    if (!deviceIdOrigin().created) {
      return false
    }
    session.setItem(FIRST_SESSION_KEY, 'true')
    return true
  } catch {
    return false
  }
}

/** Forgets the id this page holds, as a new page load would. */
export function resetDeviceIdForTest(): void {
  forgetPageWritesForTest()
  cached = null
  created = false
  storage = 'persistent'
}
