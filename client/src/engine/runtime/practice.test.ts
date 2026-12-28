import { expect, it } from 'bun:test'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import { reviewMoments, openPractice } from './practice'
import { BrowserMatchSource } from '@engine/worker/browser-match-source'
import { GreStore } from './gre-store'

it('keeps two choices on the same turn and shows turns without an answer as watch-only', async () => {
  const journal = new BrowserReplayCollector({
    execution: 'browser',
    engineBuild: 'test',
    matchId: 'game',
  })
  journal.metadata([{ grpId: 7, name: 'Mountain' }])
  journal.incoming([
    {
      gameStateMessage: {
        gameStateId: 1,
        turnInfo: { turnNumber: 1, activePlayer: 2 },
        players: [
          { systemSeatNumber: 1, lifeTotal: 20 },
          { systemSeatNumber: 2, lifeTotal: 18 },
        ],
      },
    },
  ])
  for (const id of [2, 3]) {
    journal.incoming([
      {
        gameStateMessage: {
          gameStateId: id,
          turnInfo: { turnNumber: 2, activePlayer: 1, phase: 2 },
        },
      },
      { type: 2, msgId: id },
    ])
    const bytes = await buildGreWrapper({
      type: 15,
      respId: id,
      performActionResp: { actions: [{ actionType: 3, grpId: 7 }] },
    })
    journal.outgoing(bytes)
    if (id === 2) {
      journal.inputArrived(bytes, 0)
    }
  }
  const stops = await reviewMoments(journal.snapshot('review'))
  expect(stops.map((m) => [m.turn, m.frame, m.answer])).toEqual([
    [1, 1, undefined],
    [2, 3, 3],
    [2, 5, 5],
  ])
  expect(stops[0]?.reason).toBeTruthy()
  expect(stops[0]?.owner).toBe('Opponent')
  expect(stops[1]?.owner).toBe('You')
  expect(stops[1]).toMatchObject({ action: 'Played Mountain', kind: 'Play', grpId: 7 })
  expect(stops[1]?.reason).toBeUndefined()
  expect(stops[2]?.reason).toBeTruthy()
})

it('refuses private games before starting any engine', async () => {
  const journal = new BrowserReplayCollector({ matchId: 'test' }).snapshot('review')
  const result = await openPractice(
    { privateMatch: true, execution: 'browser', seed: 1 },
    journal,
    1,
    AbortSignal.timeout(1000),
    () => {},
  ).catch((e: Error) => e.message)
  expect(result).toBe('Unavailable game')
})

it('does not collect a second replay for a practice game', () => {
  const store = GreStore.practice()
  const source = new BrowserMatchSource({ send() {} }, 'practice')
  store.connectSource(source, { matchId: 'practice', fetchCardMeta: async () => new Map() })
  expect(store.connected).toBe(true)
  expect(store.browserReplaySnapshot()).toBeNull()
  store.clearSession()
})

it('links a logged life change to the exact board without inventing an answer', async () => {
  const journal = new BrowserReplayCollector({ matchId: 'life', execution: 'browser' })
  journal.incoming([
    {
      gameStateMessage: {
        type: 1,
        gameStateId: 1,
        players: [
          { systemSeatNumber: 1, lifeTotal: 20 },
          { systemSeatNumber: 2, lifeTotal: 20 },
        ],
        turnInfo: { turnNumber: 1, activePlayer: 1 },
      },
    },
  ])
  journal.incoming([
    { gameStateMessage: { gameStateId: 2, players: [{ systemSeatNumber: 2, lifeTotal: 18 }] } },
    { gameStateMessage: { gameStateId: 3, players: [{ systemSeatNumber: 2, lifeTotal: 15 }] } },
  ])
  const events = await reviewMoments(journal.snapshot('review'))
  expect(events.map((m) => [m.eventId, m.frame, m.stateId, m.answer])).toEqual([
    [0, 2, 2, undefined],
    [1, 3, 3, undefined],
  ])
  expect(events[0]?.action).toContain('20 → 18')
})
