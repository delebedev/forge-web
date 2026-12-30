import { expect, mock, spyOn, test } from 'bun:test'
import { startAfterSaveCheck } from './browser-start-gate'
import { greSession } from './gre-session'
import type { SavedResumeOffer } from './saved-resume-status'

for (const outcome of ['empty', 'failed', 'timed out'] as const) {
  test(`one click starts a game when the save check is ${outcome}`, async () => {
    const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', {
      value: new URL('https://test.invalid/play/game'),
      configurable: true,
      writable: true,
    })
    const read = Promise.withResolvers<SavedResumeOffer | null>()
    const offer = spyOn(greSession, 'resumeOffer').mockReturnValue(read.promise)
    const deadline = new AbortController()
    const timeout = spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    const start = mock(() => {})
    try {
      const launch = startAfterSaveCheck(start)
      await Promise.resolve()
      expect(offer).toHaveBeenCalledTimes(1)
      expect(start).not.toHaveBeenCalled()
      if (outcome === 'empty') {
        read.resolve(null)
      } else if (outcome === 'failed') {
        read.reject(new Error('IndexedDB unavailable'))
      } else {
        deadline.abort(new DOMException('The save check timed out', 'TimeoutError'))
      }
      await launch
      expect(start).toHaveBeenCalledTimes(1)
    } finally {
      offer.mockRestore()
      timeout.mockRestore()
      if (previousLocation) {
        Object.defineProperty(globalThis, 'location', previousLocation)
      } else {
        Reflect.deleteProperty(globalThis, 'location')
      }
    }
  })
}
