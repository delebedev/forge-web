import { describe, expect, test } from 'bun:test'
import { isOlderRelease, LiveRelease, StaleReleaseError } from './live-release'

function release(live: () => unknown, revision = 'aaaaaaa') {
  let clock = 0
  let fetches = 0
  const subject = new LiveRelease({
    revision,
    fetchVersion: async () => {
      fetches++
      return live()
    },
    now: () => clock,
  })
  return {
    subject,
    fetches: () => fetches,
    advance: (ms: number) => (clock += ms),
  }
}

describe('isOlderRelease', () => {
  test('a different live revision is newer', () => {
    expect(isOlderRelease('aaaaaaa', 'bbbbbbb')).toBe(true)
  })

  test('the same revision, an unknown one, or a dev build is current', () => {
    expect(isOlderRelease('aaaaaaa', 'aaaaaaa')).toBe(false)
    expect(isOlderRelease('aaaaaaa', null)).toBe(false)
    expect(isOlderRelease('dev', 'bbbbbbb')).toBe(false)
    expect(isOlderRelease('', 'bbbbbbb')).toBe(false)
  })
})

describe('LiveRelease', () => {
  test('a newer live release marks the tab stale and tells subscribers once', async () => {
    const { subject } = release(() => ({ revision: 'bbbbbbb' }))
    let told = 0
    subject.subscribe(() => told++)
    expect(await subject.check()).toBe(true)
    expect(await subject.check(true)).toBe(true)
    expect(subject.snapshot()).toBe(true)
    expect(told).toBe(1)
  })

  test('a failed or malformed check counts as current and is asked again', async () => {
    let body: () => unknown = () => {
      throw new Error('offline')
    }
    const { subject } = release(() => body())
    expect(await subject.check(true)).toBe(false)
    body = () => ({ revision: 42 })
    expect(await subject.check(true)).toBe(false)
    body = () => ({ revision: 'bbbbbbb' })
    expect(await subject.check(true)).toBe(true)
  })

  test('checks within a minute reuse the last answer unless forced', async () => {
    const { subject, fetches, advance } = release(() => ({ revision: 'aaaaaaa' }))
    await subject.check()
    await subject.check()
    expect(fetches()).toBe(1)
    await subject.check(true)
    expect(fetches()).toBe(2)
    advance(60_000)
    await subject.check()
    expect(fetches()).toBe(3)
  })

  test('assertCurrent throws the reload message on an older release', async () => {
    const current = release(() => ({ revision: 'aaaaaaa' })).subject
    await current.assertCurrent()
    const stale = release(() => ({ revision: 'bbbbbbb' })).subject
    const error = await stale.assertCurrent().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(StaleReleaseError)
    expect((error as Error).message).toBe(
      'Forge Web was updated while this tab was open. Reload the page to start your game.',
    )
  })
})
