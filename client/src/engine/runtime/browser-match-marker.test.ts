import { afterAll, afterEach, expect, it, jest, spyOn } from 'bun:test'
import { pageStorage } from '@shared/browser-storage'
import * as analytics from '@shared/observability/analytics'
import { LiveRelease } from '@shared/release/live-release'
import { LiveMatchMarkers, lostCause, type LiveMatchMarker } from './browser-match-marker'
import { gameHealth } from './game-health'
import { AttemptVisibility } from './page-visibility'
import { fakeOrigin } from '../testing/live-match-origin'

const marker = {
  attemptId: 'attempt-1',
  matchId: 'browser-match-1',
  gameType: 'constructed',
  engineBuild: 'engine-a',
  frontendBuild: 'web-a',
}
const engineA = async () => 'engine-a'
const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})

afterEach(() => lifecycle.mockClear())
afterAll(() => lifecycle.mockRestore())

/** A tab on `origin` that started `marker`'s match. */
function playing(origin: ReturnType<typeof fakeOrigin>, more: Partial<LiveMatchMarker> = {}) {
  const tab = origin.page()
  const markers = new LiveMatchMarkers(tab.marker)
  markers.set({ ...marker, ...more })
  return { ...tab, markers }
}

it('keeps a marker from match start until the match ends on its page', () => {
  const origin = fakeOrigin()
  const { markers } = playing(origin)
  expect(markers.read()).toEqual([{ ...marker, startedAt: 1_000_000 }])
  markers.clear(marker.attemptId)
  expect(markers.read()).toEqual([])
  expect(origin.items.size).toBe(0)
})

it('a newer match on the same page ends the marker of the one it replaced', () => {
  const { markers } = playing(fakeOrigin())
  markers.set({ ...marker, attemptId: 'attempt-2', matchId: 'browser-match-2' })
  expect(markers.read().map((entry) => entry.attemptId)).toEqual(['attempt-2'])
})

it('marks the match gone on pagehide, and live again when the page returns from the cache', () => {
  const tab = playing(fakeOrigin())
  tab.hide(true)
  expect(tab.markers.read()[0]).toMatchObject({ gone: true })
  tab.show(true)
  expect(tab.markers.read()[0]).not.toHaveProperty('gone')
})

it('reports an old marker without inventing a note, once, with its ids, age and build', async () => {
  const origin = fakeOrigin()
  origin.items.set(
    'forge:gre:liveMatches',
    JSON.stringify([{ ...marker, gone: true, startedAt: 1_000_000 }]),
  )
  origin.advance(42_000)

  const next = new LiveMatchMarkers(origin.page().marker)
  await next.reportLost({ sessionAttemptId: 'attempt-1', navigation: 'reload' }, engineA)
  await next.reportLost({}, engineA)

  expect(lifecycle).toHaveBeenCalledTimes(1)
  expect(lifecycle).toHaveBeenCalledWith(
    'lost',
    {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'browser-match-1',
      statsId: 'stats-attempt-1',
      gameType: 'constructed',
      engineBuild: 'engine-a',
      frontendBuild: 'web-a',
    },
    { cause: 'reload', ageMs: 42_000, sameBuild: true, pagehide: true },
  )
  expect(next.read()).toEqual([])
})

it('keeps the Two-Headed Giant format when reporting a lost game', async () => {
  const origin = fakeOrigin()
  playing(origin, { gameType: 'commander', format: 'commander-2hg' }).close()
  await new LiveMatchMarkers(origin.page().marker).reportLost({}, engineA)
  expect(lifecycle.mock.calls[0]?.[1]).toMatchObject({
    gameType: 'commander',
    format: 'commander-2hg',
  })
})

it('leaves a newer page’s match marker for a page that can read the save', async () => {
  const origin = fakeOrigin()
  playing(origin).close()
  const old = new LiveMatchMarkers(origin.page().marker)
  function canJudgeSave(revision: string, current: string) {
    const release = new LiveRelease({
      revision,
      fetchVersion: async () => ({ revision: current }),
      now: () => 0,
      storage: () => null,
      reload: () => {},
    })
    return async (writer?: string) => {
      await release.check()
      return release.mayReadSaveFrom(writer)
    }
  }
  await old.reportLost({}, engineA, canJudgeSave('web-old', 'web-live'))
  expect(lifecycle).not.toHaveBeenCalled()
  expect(old.read()).toHaveLength(1)

  const live = new LiveMatchMarkers(origin.page().marker)
  await live.reportLost({}, engineA, canJudgeSave('web-live', 'web-live'))
  expect(lifecycle).toHaveBeenCalledTimes(1)
  expect(live.read()).toEqual([])
})

it('does not consume the marker of a tab restored during the release probe', async () => {
  const origin = fakeOrigin()
  const match = playing(origin)
  match.hide(true)
  const other = new LiveMatchMarkers(origin.page().marker)
  await other.reportLost({}, engineA, async () => {
    match.show(true)
    return true
  })
  expect(lifecycle).not.toHaveBeenCalled()
  expect(other.read()[0]).not.toHaveProperty('gone')
})

it('names a different engine release, and omits the comparison when the release is unknown', async () => {
  const origin = fakeOrigin()
  playing(origin).close()
  await new LiveMatchMarkers(origin.page().marker).reportLost({}, async () => 'engine-b')
  expect(lifecycle.mock.calls[0]?.[2]).toMatchObject({ cause: 'closed', sameBuild: false })

  playing(origin).close()
  await new LiveMatchMarkers(origin.page().marker).reportLost({}, () => Promise.reject(new Error()))
  expect(lifecycle.mock.calls[1]?.[2]).not.toHaveProperty('sameBuild')
})

it('does not report a match another open tab is still playing', async () => {
  const origin = fakeOrigin()
  const tab = playing(origin)
  await new LiveMatchMarkers(origin.page().marker).reportLost({}, engineA)
  expect(lifecycle).not.toHaveBeenCalled()
  expect(tab.markers.read()).toHaveLength(1)
})

it('knows a match another open tab is still playing', async () => {
  const origin = fakeOrigin()
  const tab = playing(origin)
  const other = new LiveMatchMarkers(origin.page().marker)
  expect(await other.runningElsewhere('attempt-1')).toBe(true)
  tab.close(false)
  expect(await other.runningElsewhere('attempt-1')).toBe(false)
  expect(await tab.markers.runningElsewhere('attempt-1')).toBe(false)
})

it('uses the existing owned-host lock, not a silent page, to confirm table loss', async () => {
  const origin = fakeOrigin()
  const tab = notePage(origin)
  const host = new LiveMatchMarkers(tab.marker, tab.visibility)
  host.set(
    { ...marker, tableRole: 'host', tableSize: 4, ownedHost: true },
    {
      read: () => board,
      subscribe: () => () => {},
    },
  )
  tab.background()
  const next = new LiveMatchMarkers(origin.page().marker)
  const vanished = spyOn(gameHealth, 'vanished').mockImplementation(() => {})
  const reopened = { sessionAttemptId: marker.attemptId, navigation: 'reload' }
  try {
    // A frozen host is silent but still holds its table lock.
    tab.close(false)
    await next.reportLost(reopened, engineA, undefined, async () => false)
    expect(lifecycle).not.toHaveBeenCalled()
    expect(next.read()).toHaveLength(1)
    expect(next.pageDied(marker.attemptId)).toBe(false)

    // A second crash after restoring the same match must not mask the first.
    playing(origin, { attemptId: 'attempt-2', tableRole: 'host', ownedHost: true }).close(false)
    // The lock disappears when the renderer dies. Neither silent marker vetoes the other.
    await next.reportLost(reopened, engineA, undefined, async () => true)
    expect(lifecycle).toHaveBeenCalledTimes(2)
    expect(lifecycle.mock.calls[0]).toEqual([
      'lost',
      expect.objectContaining({ tableRole: 'host', tableSize: 4 }),
      expect.objectContaining({ ...board, hidden: true, pagehide: false }),
    ])
    expect(lifecycle.mock.calls[0]?.[2]).not.toHaveProperty('cause')
    expect(next.read()).toEqual([])
    expect(next.pageDied(marker.attemptId)).toBe(false)
    expect(vanished).not.toHaveBeenCalled()
  } finally {
    vanished.mockRestore()
  }
})

it('does not mistake a table marker for an active solo save', async () => {
  const origin = fakeOrigin()
  playing(origin, { tableRole: 'guest' })
  const next = new LiveMatchMarkers(origin.page().marker)
  expect(await next.runningElsewhere(marker.attemptId)).toBe(false)
  expect(next.pageDied(marker.attemptId)).toBe(false)
})

it('does not report a guest at a seat reopened on another page, or infer death from silence', async () => {
  const origin = fakeOrigin()
  const first = playing(origin, { tableRole: 'guest', tableSize: 3 })
  const next = new LiveMatchMarkers(origin.page().marker)
  const report = () => next.reportLost({}, engineA, undefined, async () => true)
  first.close(false)
  await report()
  expect(lifecycle).not.toHaveBeenCalled()

  first.hide()
  const returning = playing(origin, { attemptId: 'attempt-2', tableRole: 'guest' })
  await report()
  expect(lifecycle).not.toHaveBeenCalled()
  returning.markers.clear('attempt-2')
  await report()
  expect(lifecycle.mock.calls[0]).toEqual([
    'lost',
    expect.objectContaining({ tableRole: 'guest', tableSize: 3 }),
    expect.objectContaining({ pagehide: true }),
  ])
})

it('a silent old guest cannot mask a confirmed newer close unless it reclaimed the seat', async () => {
  const origin = fakeOrigin()
  const old = playing(origin, { tableRole: 'guest' })
  origin.advance(1)
  const newer = playing(origin, { attemptId: 'attempt-2', tableRole: 'guest' })
  newer.close()
  const next = new LiveMatchMarkers(origin.page().marker)
  const report = () => next.reportLost({}, engineA, undefined, async () => true)
  await report()
  expect(lifecycle.mock.calls[0]?.[1].attemptId).toBe('attempt-2')
  lifecycle.mockClear()

  origin.advance(1)
  const another = playing(origin, { attemptId: 'attempt-3', tableRole: 'guest' })
  another.close()
  origin.advance(1)
  old.markers.tableLinkReclaimed(marker.attemptId)
  await report()
  expect(lifecycle).not.toHaveBeenCalled()
})

const board = {
  turn: 8,
  waitingOn: 'engine',
  workingOn: 'send',
  idleMs: 12_000,
  permanents: 19,
  peakPermanents: 40,
} as const

function notePage(origin: ReturnType<typeof fakeOrigin>) {
  const tab = origin.page()
  let hidden = false
  let change = () => {}
  const visibility = new AttemptVisibility({
    hidden: () => hidden,
    now: tab.marker.pageAge,
    onChange: (listener) => (change = listener),
  })
  return {
    ...tab,
    visibility,
    background() {
      hidden = true
      change()
    },
  }
}

it.each([
  { label: 'a visible page is killed', clean: false, hidden: false, noteAgeMs: 7_000 },
  { label: 'a hidden page is killed', clean: false, hidden: true, noteAgeMs: 5_000 },
  { label: 'a normal close fires pagehide', clean: true, hidden: false, noteAgeMs: 0 },
])('reports the old page state when $label', async ({ clean, hidden, noteAgeMs }) => {
  const origin = fakeOrigin()
  const tab = notePage(origin)
  const markers = new LiveMatchMarkers(tab.marker, tab.visibility)
  origin.advance(10_000)
  markers.set(marker, { read: () => board, subscribe: () => () => {} })
  origin.advance(2_000)
  if (hidden) {
    tab.background()
  }
  origin.advance(5_000)
  tab.close(clean)
  await new LiveMatchMarkers(origin.page().marker).reportLost(
    { sessionAttemptId: 'attempt-1', navigation: 'reload', wasDiscarded: !clean },
    engineA,
  )
  expect(lifecycle).toHaveBeenCalledWith('lost', expect.anything(), {
    ...board,
    cause: clean ? 'reload' : 'discarded',
    pagehide: clean,
    hidden,
    hiddenMs: 0,
    visibilityAgeMs: hidden ? 0 : clean ? 17_000 : 10_000,
    pageAgeMs: 17_000 - noteAgeMs,
    noteAgeMs,
    zoomed: false,
    ageMs: 7_000,
    sameBuild: true,
  })
})

it('coalesces decision and zoom changes, even if play returns to the same wait', () => {
  jest.useFakeTimers()
  try {
    const tab = notePage(fakeOrigin())
    const writes = spyOn(tab.marker.storage!, 'setItem')
    const markers = new LiveMatchMarkers(tab.marker, tab.visibility)
    let facts: analytics.MatchNoteFacts = { ...board, turn: 7 }
    let changed = () => {}
    markers.set(marker, {
      read: () => facts,
      subscribe: (listener) => {
        changed = listener
        return () => {}
      },
    })
    expect(writes).toHaveBeenCalledTimes(1)
    facts = { ...facts, permanents: 42, peakPermanents: 42 }
    jest.advanceTimersByTime(1_000)
    expect(writes).toHaveBeenCalledTimes(1)

    facts = { ...facts, waitingOn: 'player' }
    changed()
    facts = { ...facts, waitingOn: 'engine' }
    changed()
    markers.setZoom(marker.matchId, true)
    jest.advanceTimersByTime(999)
    expect(writes).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(1)
    expect(writes).toHaveBeenCalledTimes(2)
    expect(markers.read()[0]?.note).toMatchObject({
      turn: 7,
      waitingOn: 'engine',
      permanents: 42,
      peakPermanents: 42,
      zoomed: true,
    })

    markers.setZoom(marker.matchId, false)
    tab.background()
    expect(writes).toHaveBeenCalledTimes(3)
    expect(markers.read()[0]?.note).toMatchObject({ hidden: true, zoomed: false })
    jest.advanceTimersByTime(1_000)
    expect(writes).toHaveBeenCalledTimes(3)
  } finally {
    jest.useRealTimers()
  }
})

it('keeps playing and writing page-local notes when storage is full', async () => {
  const origin = fakeOrigin()
  const tab = notePage(origin)
  const storage = pageStorage(() => ({
    getItem: tab.marker.storage!.getItem,
    removeItem: tab.marker.storage!.removeItem,
    length: 0,
    key: () => null,
    clear: () => {},
    setItem() {
      throw new DOMException('Full', 'QuotaExceededError')
    },
  }))
  const markers = new LiveMatchMarkers({ ...tab.marker, storage }, tab.visibility)
  markers.set(marker, { read: () => board, subscribe: () => () => {} })
  tab.background()
  tab.close(false)
  expect(markers.read()[0]?.note).toMatchObject({ ...board, hidden: true })
  await new LiveMatchMarkers(origin.page().marker).reportLost({}, engineA)
  expect(lifecycle).not.toHaveBeenCalled()
  markers.clear(marker.attemptId)
})

it('a page restored from the back/forward cache can write again after loss was reported', async () => {
  const origin = fakeOrigin()
  const tab = notePage(origin)
  const markers = new LiveMatchMarkers(tab.marker, tab.visibility)
  markers.set(marker, { read: () => board, subscribe: () => () => {} })
  tab.hide(true)
  await new LiveMatchMarkers(origin.page().marker).reportLost({}, engineA)
  expect(markers.read()).toEqual([])

  tab.show()
  expect(markers.read()[0]).toMatchObject({ note: board })
  expect(markers.read()[0]).not.toHaveProperty('gone')
  markers.clear(marker.attemptId)
  tab.show()
  expect(markers.read()).toEqual([])
})

it('writing one note never touches another attempt’s marker', () => {
  const origin = fakeOrigin()
  const tab = notePage(origin)
  const markers = new LiveMatchMarkers(tab.marker, tab.visibility)
  markers.set(marker, { read: () => board, subscribe: () => () => {} })
  const second = playing(origin, { attemptId: 'attempt-2' })
  const writes = spyOn(tab.marker.storage!, 'setItem')
  try {
    tab.background()
    expect(writes.mock.calls.map(([key]) => key)).toEqual(['forge:gre:liveMatches:attempt-1'])
    second.markers.clear('attempt-2')
    tab.hide()
    expect(markers.read().map(({ attemptId }) => attemptId)).toEqual(['attempt-1'])
  } finally {
    writes.mockRestore()
  }
})

it('a restored page clearing the match its config names leaves it to be reported lost', async () => {
  const origin = fakeOrigin()
  playing(origin).close(false)
  const restored = new LiveMatchMarkers(origin.page().marker)
  const report = restored.reportLost(
    { sessionAttemptId: 'attempt-1', navigation: 'reload' },
    engineA,
  )
  // The restored page starts another game before the claim window ends.
  restored.clear(marker.attemptId)
  await report
  expect(lifecycle).toHaveBeenCalledWith(
    'lost',
    expect.anything(),
    expect.objectContaining({ cause: 'reload' }),
  )
})

it('forgets the deck name an older release stored in a pasted deck id', () => {
  const markers = new LiveMatchMarkers(fakeOrigin().page().marker)
  markers.set({ ...marker, deckId: 'pasted:My secret brew' })
  expect(markers.read()[0]).not.toHaveProperty('deckId')
  markers.set({ ...marker, deckId: 'pasted:0123456789abcdef' })
  expect(markers.read()[0]).toMatchObject({ deckId: 'pasted:0123456789abcdef' })
})

it('ignores a corrupt marker store', async () => {
  const origin = fakeOrigin()
  origin.items.set('forge:gre:liveMatches', '{not json')
  const markers = new LiveMatchMarkers(origin.page().marker)
  expect(markers.read()).toEqual([])
  await markers.reportLost({}, engineA)
  expect(lifecycle).not.toHaveBeenCalled()
})

it('names the cause from the page load that found the marker', () => {
  const lost: LiveMatchMarker = { ...marker, startedAt: 0 }
  const own = { sessionAttemptId: 'attempt-1' }
  expect(lostCause(lost, { ...own, navigation: 'reload' })).toBe('reload')
  expect(lostCause(lost, { ...own, navigation: 'reload', wasDiscarded: true })).toBe('discarded')
  expect(lostCause(lost, { ...own, navigation: 'navigate' })).toBe('restored')
  expect(lostCause(lost, { ...own, navigation: 'back_forward' })).toBe('restored')
  // A tab without the match's config is a new tab or window: the one that ran it closed.
  expect(lostCause(lost, { navigation: 'navigate' })).toBe('closed')
  expect(lostCause(lost, { sessionAttemptId: 'attempt-9', navigation: 'reload' })).toBe('closed')
})

it('knows a killed page from a closed one, before and after reporting it lost', async () => {
  for (const killed of [true, false]) {
    const origin = fakeOrigin()
    const tab = playing(origin)
    tab.close(!killed)
    const next = new LiveMatchMarkers(origin.page().marker)
    expect(next.pageDied(marker.attemptId)).toBe(killed)
    await next.reportLost({}, engineA)
    expect(next.pageDied(marker.attemptId)).toBe(killed)
  }
})

it('tells of a vanished page only when the browser killed it and its own tab is back', async () => {
  const vanished = spyOn(gameHealth, 'vanished').mockImplementation(() => {})
  const reopened = async (arrival: object, clean: boolean, more: Partial<LiveMatchMarker> = {}) => {
    const origin = fakeOrigin()
    playing(origin, { gates: { example: 'on' }, ...more }).close(clean)
    await new LiveMatchMarkers(origin.page().marker).reportLost(arrival, engineA)
    await import('./game-health')
  }
  try {
    const sameTab = { sessionAttemptId: 'attempt-1', navigation: 'reload' as const }
    await reopened(sameTab, true)
    await reopened({}, false)
    expect(vanished).not.toHaveBeenCalled()
    await reopened(sameTab, false)
    await reopened(sameTab, false, { gameType: 'commander', format: 'commander-2hg' })
    expect(vanished.mock.calls).toEqual([
      ['constructed', { example: 'on' }],
      ['commander-2hg', { example: 'on' }],
    ])
  } finally {
    vanished.mockRestore()
  }
})
