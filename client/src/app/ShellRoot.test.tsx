import { afterAll, afterEach, expect, mock, spyOn, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as hooks from '@engine/runtime/hooks'
import type { GreSessionSnapshot } from '@engine/runtime/gre-session'
import { liveRelease } from '@shared/release/live-release'
import * as router from '@shared/router'
import type { RouteName } from './routes'

// ShellRoot's views read browser globals when they load, and the friend route reads the hash.
const previous = new Map<string, PropertyDescriptor | undefined>()
function stub(key: string, value: unknown): void {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { configurable: true, value })
}
function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  }
}
stub('location', new URL('https://forge.test/'))
stub('localStorage', memoryStorage())
stub('sessionStorage', memoryStorage())
stub('window', globalThis)
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  }
})
// The bundled deck lists load through Vite's import.meta.glob, which Bun cannot evaluate.
void mock.module('@features/game-setup/preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  startersFor: () => [],
}))
const { ShellRoot } = await import('./ShellRoot')
const { WhatsNewProvider } = await import('@features/whats-new/WhatsNewController')

const NOTICE = 'Forge Web was updated and this page no longer works. Reload it to go on.'

const spies: { mockRestore(): void }[] = []
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()))

function render(route: RouteName, path: string, params: Record<string, string> = {}): string {
  spies.push(spyOn(liveRelease, 'snapshot').mockReturnValue(true))
  spies.push(
    spyOn(hooks, 'useGreSessionSnapshot').mockReturnValue({
      browserPhase: 'idle',
    } as GreSessionSnapshot),
  )
  spies.push(
    spyOn(router, 'useRouter').mockReturnValue({
      path,
      route,
      params,
      query: new URLSearchParams(),
      lastMatchPath: null,
      navigate: () => {},
    }),
  )
  return renderToStaticMarkup(
    <router.RouterProvider>
      <WhatsNewProvider>
        <ShellRoot />
      </WhatsNewProvider>
    </router.RouterProvider>,
  )
}

test('an old page that cannot go on shows the reload notice on challenge and game routes', () => {
  expect(render('browser-challenge', '/challenge/c1', { challengeId: 'c1' })).toContain(NOTICE)
  expect(render('challenges', '/challenges/c1', { challengeId: 'c1' })).toContain(NOTICE)
  expect(render('game', '/play/game')).toContain(NOTICE)
})

test('the reload notice stays off friends routes', () => {
  expect(render('friends', '/play/friends')).not.toContain(NOTICE)
  expect(render('friend', '/play/friend')).not.toContain(NOTICE)
  expect(render('table', '/play/table')).not.toContain(NOTICE)
})

test('the public puzzle library works without a game and keeps direct position links', () => {
  const home = render('puzzles', '/puzzles')
  expect(home).toContain('href="/puzzles"')
  expect(home).toContain('Play daily puzzle')
  expect(home).toContain('All puzzles')
  expect(home).toContain('Combat tricks')
  expect(home).toContain('href="/challenge/one-is-enough-v1"')
  expect(home).not.toContain('With deathtouch, one damage')
})
