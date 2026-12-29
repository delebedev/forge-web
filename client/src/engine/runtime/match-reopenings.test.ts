import { afterEach, expect, it } from 'bun:test'
import { localStore } from '@shared/browser-storage'
import { MatchReopenings, savedMatchSize } from './match-reopenings'
import type { SavedMatch } from './saved-match'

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

it('a retry the player asked for survives a page reload, and is one retry', () => {
  const page = () => new MatchReopenings(new EventTarget())
  page().start('match', 'attempt', 'reload')('failed')
  page().start('match', 'attempt', 'reload')('failed')
  page().allowOne('match')
  expect(page().stopped('match')).toBe(false)
  page().start('match', 'attempt', 'reload')('failed')
  expect(page().stopped('match')).toBe(true)
})

it('a retry the player asked for is not used up by a dead reopening still to be counted', () => {
  const page = () => new MatchReopenings(new EventTarget())
  page().start('match', 'attempt', 'reload')('failed')
  page().start('match', 'attempt', 'reload')
  page().allowOne('match')
  // A release reload may come here, so the next page takes it.
  const next = page()
  expect(next.takeUnfinished('match')).not.toBeNull()
  expect(next.stopped('match')).toBe(false)
})

it("counts both players' permanents, and nothing before the first saved decision", () => {
  const saved = (checkpoint?: unknown) =>
    ({ inputs: [1, 2], turn: 3, checkpoint }) as unknown as SavedMatch
  const fingerprint = JSON.stringify({
    board: { players: [1, 2], battlefield: [5], opponentBattlefield: [6, 7] },
  })
  expect(savedMatchSize(saved({ fingerprint }))).toEqual({
    inputs: 2,
    turn: 3,
    players: 2,
    boardObjects: 3,
  })
  expect(savedMatchSize(saved())).toEqual({ inputs: 2, turn: 3 })
})
