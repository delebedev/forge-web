import { expect, test } from 'bun:test'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import { freezeMoment } from './moments'

const position = {
  currentMatchId: 'a',
  turnNumber: 2,
  stepName: 'Draw',
  phaseName: 'Beginning',
  gameStateId: 2,
  prompt: null,
}
function transcript(): TranscriptBundle {
  return {
    version: 2,
    label: 'test',
    viewerSeatId: 1,
    source: 'browser',
    matchId: 'a',
    batches: [
      { messages: [{ gameStateMessage: { gameStateId: 1 } }] },
      {
        messages: [
          { gameStateMessage: { gameStateId: 2 } },
          { gameStateId: 2, request: 'draw' },
          { gameStateMessage: { gameStateId: 3 } },
        ],
      },
    ],
    cards: {},
    context: { execution: 'browser', seed: 42, seat1Deck: 'private' },
    events: [],
    responses: [{}],
  }
}

test('a bookmark ends on the visible decision even in the middle of an arrival', () => {
  const journal = transcript()
  journal.batches[0]!.messages.unshift({
    connectResp: { settings: {}, deckMessage: { cards: [13] } },
  })
  const saved = freezeMoment(journal, position, [402, 874], 'abc')
  journal.batches[1]!.messages.length = 0
  journal.cards['9'] = {}
  expect(saved?.batches).toEqual([
    { messages: [{ connectResp: { settings: {} } }, { gameStateMessage: { gameStateId: 1 } }] },
    { messages: [{ gameStateMessage: { gameStateId: 2 } }, { gameStateId: 2, request: 'draw' }] },
  ])
  expect(journal.batches[0]!.messages[0]).toHaveProperty('connectResp.deckMessage')
  expect(saved?.cards).toEqual({})
  expect(saved?.review.seed).toBe(42)
  for (const field of ['context', 'events', 'responses', 'matchId']) {
    expect(saved).not.toHaveProperty(field)
  }
})
test('missing, stale and truncated journals cannot silently save a different position', () => {
  for (const journal of [
    null,
    { ...transcript(), matchId: 'b' },
    { ...transcript(), batches: [] },
    { ...transcript(), status: { complete: false, reason: 'size', truncated: true } },
  ]) {
    expect(freezeMoment(journal, position, [], 'abc')).toBeNull()
  }
})

test('wait for a displayed step to catch up before saving the live state', () => {
  const showing = { ...position, presentation: { seq: 1, lagging: true, hints: [], moves: [] } }
  expect(freezeMoment(transcript(), showing, [], 'abc')).toBeNull()
  const settled = {
    ...position,
    stepName: '-',
    phaseName: 'Main1',
    presentation: { ...showing.presentation, lagging: false },
  }
  const saved = freezeMoment(transcript(), settled, [], 'abc')
  expect(saved?.label).toBe('Turn 2 · Main1')
  expect(saved?.review.step).toBe('Main1')
  expect(freezeMoment(transcript(), { ...position, turnNumber: 0 }, [], 'abc')?.label).toBe(
    'Opening hand',
  )
})
