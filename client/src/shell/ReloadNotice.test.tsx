import { afterEach, expect, spyOn, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as hooks from '@engine/runtime/hooks'
import type { GreSessionSnapshot } from '@engine/runtime/gre-session'
import { liveRelease } from '@shared/release/live-release'
import { RouterProvider } from '@shared/router'
import { ReloadNotice } from './ReloadNotice'

const spies: { mockRestore(): void }[] = []
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()))

function notice(browserPhase: GreSessionSnapshot['browserPhase']): string {
  spies.push(spyOn(liveRelease, 'snapshot').mockReturnValue(true))
  spies.push(
    spyOn(hooks, 'useGreSessionSnapshot').mockReturnValue({
      browserPhase,
    } as GreSessionSnapshot),
  )
  return renderToStaticMarkup(
    <RouterProvider>
      <ReloadNotice />
    </RouterProvider>,
  )
}

test('the reload notice waits while a browser game is running or recovering', () => {
  expect(notice('active')).toBe('')
  expect(notice('recovering')).toBe('')
})

test('the reload notice shows outside a running game', () => {
  for (const phase of ['idle', 'preparing', 'failed', 'lost'] as const) {
    expect(notice(phase)).toContain('Forge Web was updated. Reload the page to keep playing.')
  }
})
