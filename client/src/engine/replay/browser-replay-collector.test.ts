import { expect, test } from 'bun:test'
import { BrowserReplayCollector } from './browser-replay-collector'

test('browser replay keeps ordered batches, responses, metadata, and launch context', () => {
  const collector = new BrowserReplayCollector({
    execution: 'browser',
    attemptId: 'attempt-1',
    matchId: 'browser-1',
    gameType: 'commander',
    seed: 42,
    seat1Deck: '99 Island\nCommander\n1 Empress Galina',
    seat2Deck: '99 Mountain\nCommander\n1 Zo-Zu the Punisher',
    frontendBuild: 'frontend-1',
    engineBuild: 'engine-1',
  })

  collector.incoming([{ type: 1, gameStateId: 1 }])
  collector.outgoing(Uint8Array.of(1, 2, 3))
  collector.metadata([
    {
      grpId: 7,
      name: 'Empress Galina',
      manaCost: null,
      power: '1',
      toughness: '3',
      types: 'Creature',
      subtypes: 'Merfolk Wizard',
      imageUrl: null,
      keywords: [],
    },
  ])
  const bundle = collector.snapshot('feedback', 'report-1')

  expect(bundle.context).toMatchObject({
    attemptId: 'attempt-1',
    matchId: 'browser-1',
    gameType: 'commander',
    seed: 42,
  })
  expect(bundle.batches).toEqual([{ messages: [{ type: 1, gameStateId: 1 }] }])
  expect(bundle.responses).toEqual([{ encoding: 'base64', payload: 'AQID' }])
  expect(bundle.cards['7']?.name).toBe('Empress Galina')
  expect(bundle.events?.map(({ direction }) => direction)).toEqual(['outbound', 'inbound'])
  expect(bundle.status).toMatchObject({
    reason: 'feedback',
    reportId: 'report-1',
    truncated: false,
  })
})

test('browser replay preserves a viewable prefix and marks truncation at its memory bound', () => {
  const collector = new BrowserReplayCollector(
    {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'browser-1',
      gameType: 'constructed',
    },
    80,
  )

  collector.incoming([{ type: 1 }])
  collector.incoming([{ type: 1, payload: 'x'.repeat(200) }])
  collector.incoming([{ type: 2 }])
  const bundle = collector.snapshot('worker')

  expect(bundle.batches).toEqual([{ messages: [{ type: 1 }] }])
  expect(bundle.status?.truncated).toBe(true)
})

test('a restored match continues the same upload after its save writer rotates', () => {
  const collector = new BrowserReplayCollector({
    execution: 'browser',
    matchId: 'browser-1',
    attemptId: 'new-writer',
    replayAttemptId: 'original-upload',
  })
  expect(collector.snapshot('streaming').context?.attemptId).toBe('original-upload')
})

test('failure diagnostics survive a full journal prefix without entering normal chunks', () => {
  const collector = new BrowserReplayCollector({ execution: 'browser', matchId: 'browser-1' }, 1)
  collector.incoming([{ type: 1 }])
  expect(collector.snapshot('streaming').events).toEqual([])
  collector.diagnostic({
    runtime: 'timed-out',
    commands: [{ id: 3, operation: 'send', event: 'start', atMs: 12 }],
  })
  const bundle = collector.chunk(0, 0, 0, 'runtime')
  expect(bundle.events![0]).toMatchObject({
    seq: 1,
    direction: 'diagnostic',
    message: { runtime: 'timed-out' },
  })
  expect(bundle.status!.truncated).toBe(true)
})

test('past its state bound, browser replay keeps every response for a re-run to the end', () => {
  const collector = new BrowserReplayCollector(
    { execution: 'browser', matchId: 'browser-1', seed: 7, seat1Deck: '60 Island' },
    2_000,
    20_000,
  )
  const response = (index: number) => Uint8Array.of(index, index, index)
  // A long game: large state batches between small responses, far beyond the state bound.
  for (let index = 0; index < 200; index++) {
    collector.incoming([{ type: 1, gameStateId: index, payload: 'x'.repeat(200) }])
    collector.outgoing(response(index))
  }
  const bundle = collector.snapshot('runtime')

  const keptStates = bundle.batches.map(
    (batch) => (batch.messages[0] as { gameStateId: number }).gameStateId,
  )
  expect(keptStates).toEqual(keptStates.map((_, index) => index))
  expect(keptStates.length).toBeLessThan(10)
  expect(bundle.responses).toHaveLength(200)
  expect(bundle.responses!.at(-1)).toEqual({ encoding: 'base64', payload: btoa('\xc7\xc7\xc7') })
  const inputs = bundle.events!.filter((event) => event.direction === 'inbound')
  expect(inputs.map((event) => event.message)).toEqual(bundle.responses!)
  expect(bundle.events!.map((event) => event.seq)).toEqual(bundle.events!.map((_, i) => i + 1))
  // Responses past the kept states point at the last kept batch, which chunks and viewers index.
  expect(inputs.at(-1)!.batchIndex).toBe(keptStates.length - 1)
  expect(bundle.context).toMatchObject({ seed: 7, seat1Deck: '60 Island' })
  expect(bundle.status).toMatchObject({ truncated: true, complete: false })
})

test('responses stop without gaps once their reserve is spent too', () => {
  const collector = new BrowserReplayCollector(
    { execution: 'browser', matchId: 'browser-1' },
    100,
    200,
  )
  collector.incoming([{ type: 1, payload: 'x'.repeat(200) }])
  const sent = (index: number) => ({
    encoding: 'base64',
    payload: btoa(String.fromCharCode(index)),
  })
  collector.outgoing(Uint8Array.of(0))
  collector.outgoing(Uint8Array.of(1))
  collector.outgoing(Uint8Array.of(2))
  // Larger than the reserve left; the smaller responses after it would still fit.
  collector.outgoing(new Uint8Array(500))
  for (let index = 3; index < 20; index++) {
    collector.outgoing(Uint8Array.of(index))
  }
  expect(collector.snapshot('runtime').responses).toEqual([sent(0), sent(1), sent(2)])
})
