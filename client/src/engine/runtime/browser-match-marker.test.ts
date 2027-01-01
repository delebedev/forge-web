import { afterAll, afterEach, expect, it, spyOn } from 'bun:test'
import * as analytics from '@shared/observability/analytics'
import { LiveRelease } from '@shared/release/live-release'
import { LiveMatchMarkers, lostCause, type LiveMatchMarker } from './browser-match-marker'
import { gameHealth } from './game-health'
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

it('reports a match whose page went away as lost, once, with its ids, age and build', async () => {
  const origin = fakeOrigin()
  playing(origin).close()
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
    { cause: 'reload', ageMs: 42_000, sameBuild: true },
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

it('reports a match whose page died without pagehide once no open tab claims it', async () => {
  const origin = fakeOrigin()
  // A discarded tab, a crash or a killed mobile tab fires no pagehide.
  playing(origin).close(false)
  await new LiveMatchMarkers(origin.page().marker).reportLost(
    { sessionAttemptId: 'attempt-1', navigation: 'navigate', wasDiscarded: true },
    engineA,
  )
  expect(lifecycle).toHaveBeenCalledWith(
    'lost',
    expect.anything(),
    expect.objectContaining({ cause: 'discarded' }),
  )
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
