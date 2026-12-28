import { expect, test, spyOn } from 'bun:test'
import * as analytics from './analytics'
import { reviewEvents } from './analytics-review'

test('practice counts one outcome per attempt and just the first response after restore', () => {
  const track = spyOn(analytics, 'track').mockImplementation(() => {})
  try {
    const review = reviewEvents('original', true, 'history')
    for (const result of ['ready', 'failed', 'timeout', 'cancelled'] as const) {
      const controller = new AbortController()
      const attempt = review.practice(controller.signal, false, 7)
      attempt.responseSent()
      if (result !== 'cancelled') {
        attempt.finish(result, result === 'failed' ? 'random-differs' : undefined)
      }
      attempt.responseSent()
      attempt.responseSent()
      attempt.stopped()
      controller.abort()
      attempt.stopped()
      attempt.finish('ready')
      attempt.responseSent()
    }
    expect(track.mock.calls.map(([, data]) => data?.['stage'])).toEqual([
      'practice-start',
      'practice-ready',
      'practice-played',
      'practice-stopped',
      'practice-start',
      'practice-failed',
      'practice-start',
      'practice-timeout',
      'practice-start',
      'practice-cancelled',
    ])
    expect(track.mock.calls[5]).toEqual([
      'game-review',
      {
        stage: 'practice-failed',
        match_id: 'original',
        phase: 'finished',
        entry: 'history',
        turn: 7,
        choice: 'previous',
        duration_ms: expect.any(Number),
        reason: 'random-differs',
      },
    ])
  } finally {
    track.mockRestore()
  }
})
