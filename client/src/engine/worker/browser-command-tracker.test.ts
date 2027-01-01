import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { BrowserCommandTracker } from './browser-command-tracker'

beforeEach(() => {
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
})

function running(operation: 'initialize' | 'send') {
  const deadlines: string[] = []
  const tracker = new BrowserCommandTracker({
    timeoutFor: () => 40,
    onTimeout: ({ deadline }) => deadlines.push(deadline),
  })
  const { id } = tracker.enqueue(operation)
  tracker.started(id, 0)
  return { tracker, deadlines }
}

test('a retained worker making progress through serial lookups keeps the next play queued', () => {
  const timeouts: string[] = []
  const tracker = new BrowserCommandTracker({
    timeoutFor: () => 40,
    onTimeout: ({ operation }) => timeouts.push(operation),
  })
  const play = tracker.enqueue('send')
  jest.advanceTimersByTime(30)
  tracker.legacyMetadataStarted()
  jest.advanceTimersByTime(30)
  tracker.legacyMetadataStarted()
  jest.advanceTimersByTime(30)
  expect(timeouts).toEqual([])
  tracker.started(play.id, 90)
  tracker.resolve(play.id, true)
  expect(tracker.operation(play.id)).toBeNull()
})

test('only initialization can extend its deadline while compiling', () => {
  const init = running('initialize')
  const send = running('send')
  const start = Date.now()
  for (let i = 0; i < 5; i++) {
    jest.advanceTimersByTime(30)
    init.tracker.compileProgress(start, start + 160)
    send.tracker.compileProgress(start, start + 160)
  }
  expect(send.deadlines).toEqual(['idle'])
  expect(init.deadlines).toEqual([])
  jest.advanceTimersByTime(10)
  expect(init.deadlines).toEqual(['ceiling'])
})

test('catalog downloads get their full 120 ms budget after compilation', () => {
  const { tracker, deadlines } = running('initialize')
  const start = Date.now()
  for (let i = 0; i < 4; i++) {
    jest.advanceTimersByTime(30)
    tracker.compileProgress(start, start + 1000)
  }
  for (let i = 0; i < 3; i++) {
    jest.advanceTimersByTime(30)
    tracker.downloadProgress()
  }
  jest.advanceTimersByTime(29)
  expect(deadlines).toEqual([])
  jest.advanceTimersByTime(1)
  expect(deadlines).toEqual(['ceiling'])
})

for (const moreBytes of [false, true]) {
  test(`game progress overrides the download ceiling ${moreBytes ? 'even with later bytes' : 'after bytes stop'}`, () => {
    const { tracker, deadlines } = running('send')
    for (let i = 0; i < 3; i++) {
      jest.advanceTimersByTime(30)
      tracker.downloadProgress()
    }
    // At 100 ms game progress buys another 40 ms, even if bytes arrive afterward.
    jest.advanceTimersByTime(10)
    tracker.progress()
    if (moreBytes) {
      tracker.downloadProgress()
    }
    jest.advanceTimersByTime(39)
    expect(deadlines).toEqual([])
    jest.advanceTimersByTime(1)
    expect(deadlines).toEqual(['idle'])
  })
}
