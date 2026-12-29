import { afterEach, expect, spyOn, test } from 'bun:test'
import { RELOAD_MS } from './release/live-release'
import { RouterStore, type RouterState } from './router'

const stubbed = ['location', 'history'].map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
)
afterEach(() => {
  for (const [key, descriptor] of stubbed) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  }
})
const resolve = (): RouterState => ({
  path: location.pathname,
  route: 'decks',
  params: {},
  query: new URLSearchParams(),
  lastMatchPath: null,
})

test('a move whose reload never comes shows the page chosen last', () => {
  const page = { pathname: '/play/game', search: '' }
  Object.defineProperty(globalThis, 'location', { configurable: true, value: page })
  const pushState = (_state: unknown, _title: string, path: string) => (page.pathname = path)
  Object.defineProperty(globalThis, 'history', { configurable: true, value: { pushState } })
  const waits = new Map<number, () => void>()
  const set = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms: number) => {
    expect(ms).toBe(RELOAD_MS)
    waits.set(waits.size + 1, run)
    return waits.size
  }) as never)
  const clear = spyOn(globalThis, 'clearTimeout').mockImplementation(
    ((id: number) => void waits.delete(id)) as never,
  )
  try {
    const router = new RouterStore()
    router.install(resolve, () => true)
    const before = router.getSnapshot().path
    let shown = 0
    router.subscribe(() => shown++)
    router.navigate('/decks')
    router.navigate('/changelog')
    expect(router.getSnapshot().path).toBe(before)
    expect(waits.size).toBe(1)
    waits.forEach((run) => run())
    expect(router.getSnapshot().path).toBe('/changelog')
    expect(shown).toBe(1)
  } finally {
    set.mockRestore()
    clear.mockRestore()
  }
})
