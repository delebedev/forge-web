/**
 * A clock for the relay's own timers, which all run for at least `LONG_MS`; shorter ones stay real.
 * Not Bun's fake timers: on a CI runner, sockets in the whole process went silent after those
 * advanced.
 */
import { spyOn } from 'bun:test'

const LONG_MS = 10_000

interface Timer {
  due: number
  every: number | null
  run: () => void
}

export function relayClock() {
  const real = { setTimeout, setInterval, clearTimeout, clearInterval, now: Date.now }
  const timers = new Map<unknown, Timer>()
  let passed = 0
  const add = (run: () => void, ms: number, every: number | null) => {
    const handle = { unref: () => handle }
    timers.set(handle, { due: passed + ms, every, run })
    return handle as never
  }
  const spies = [
    spyOn(Date, 'now').mockImplementation(() => real.now() + passed),
    spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms = 0) =>
      ms < LONG_MS ? real.setTimeout(run, ms) : add(run, ms, null)) as never),
    spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms = 0) =>
      ms < LONG_MS ? real.setInterval(run, ms) : add(run, ms, ms)) as never),
    spyOn(globalThis, 'clearTimeout').mockImplementation(((handle: never) => {
      if (!timers.delete(handle)) {
        real.clearTimeout(handle)
      }
    }) as never),
    spyOn(globalThis, 'clearInterval').mockImplementation(((handle: never) => {
      if (!timers.delete(handle)) {
        real.clearInterval(handle)
      }
    }) as never),
  ]
  return {
    /** Runs every timer due within `ms`, in order. */
    advance(ms: number) {
      const end = passed + ms
      for (;;) {
        const next = [...timers].sort(([, a], [, b]) => a.due - b.due)[0]
        if (next === undefined || next[1].due > end) {
          break
        }
        const [handle, timer] = next
        passed = timer.due
        if (timer.every === null) {
          timers.delete(handle)
        } else {
          timer.due += timer.every
        }
        timer.run()
      }
      passed = end
    },
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  }
}
export type RelayClock = ReturnType<typeof relayClock>
