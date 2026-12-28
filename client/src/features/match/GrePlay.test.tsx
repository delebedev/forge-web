import { afterAll, beforeAll, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { GrePlay } from './GrePlay'

// The match page reads the browser it runs in while it renders.
const stubs = { window: globalThis, location: new URL('https://forge.test/match/1') }
const previous = new Map<string, PropertyDescriptor | undefined>()
beforeAll(() => {
  for (const [key, value] of Object.entries(stubs)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
})
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('the engine is ready before its first board: the start still says what it waits for', () => {
  const html = renderToStaticMarkup(
    <GrePlay browserPhase="active" browserStatus="Starting the match…" onBackToPlay={() => {}} />,
  )
  expect(html).toContain('Preparing your opening hand…')
  expect(html).toContain('Cancel')
})

test('a solo start shows the selected playmat without the battlefield or its controls', () => {
  for (const browserPhase of ['idle', 'preparing', 'active'] as const) {
    const html = renderToStaticMarkup(
      <GrePlay
        initialConfig={{ execution: 'browser', gameType: 'commander', attemptId: 'start' }}
        browserPhase={browserPhase}
        browserStatus="Starting the match…"
        onBackToPlay={() => {}}
      />,
    )
    expect(html).toContain('data-playmat=')
    expect(html).not.toContain('aria-label="Battlefield"')
    expect(html).not.toContain('Board options')
    if (browserPhase !== 'idle') {
      expect(html).toContain('Cancel')
    }
  }
})
