import { afterEach, expect, it } from 'bun:test'
import { localStore } from '@shared/browser-storage'
import { MatchReopenings } from './match-reopenings'

afterEach(() => localStore.removeItem('forge:gre:reopenings'))

it.each([
  [false, true],
  [true, false],
])('a page that fired pagehide (%p) counts as failed: %p', (reloaded, counts) => {
  for (let load = 0; load < 2; load++) {
    const page = new EventTarget()
    const reopenings = new MatchReopenings(page)
    reopenings.takeUnfinished('match')
    reopenings.start('match', 'attempt', 'reload')
    if (reloaded) {
      page.dispatchEvent(new Event('pagehide'))
    }
  }
  const next = new MatchReopenings(new EventTarget())
  expect(next.takeUnfinished('match')?.left ?? false).toBe(reloaded)
  expect(next.stopped('match')).toBe(counts)
  expect(next.times('match')).toBe(2)
  expect(next.stopped('another match')).toBe(false)
})
