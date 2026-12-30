import { describe, expect, it } from 'bun:test'
import { lockStorage, pageStorage } from './browser-storage'
import { memoryStorage, STORAGE_FAILURES } from './testing/storage-failures'

describe('pageStorage', () => {
  for (const [failure, open] of Object.entries(STORAGE_FAILURES)) {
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

it('a blocked storage lock falls back without retrying a write that already ran', async () => {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
  let allowed = false
  let writes = 0
  const refused = new DOMException('blocked', 'SecurityError')
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (_key: string, callback: () => unknown) => {
        if (!allowed) {
          throw refused
        }
        return callback()
      },
    },
  })
  try {
    const storage = pageStorage(() => null)
    await lockStorage('deck', () => storage.setItem('deck', 'mono red'))
    expect(storage.getItem('deck')).toBe('mono red')

    allowed = true
    const result = await lockStorage('deck', () => {
      writes++
      throw refused
    }).catch((error: unknown) => error)
    expect(result).toBe(refused)
    expect(writes).toBe(1)
  } finally {
    if (previous) {
      Object.defineProperty(navigator, 'locks', previous)
    } else {
      Reflect.deleteProperty(navigator, 'locks')
    }
  }
})
