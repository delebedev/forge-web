import { describe, expect, test } from 'bun:test'
import { isOlderRelease, LiveRelease } from './live-release'

/** A tab's sessionStorage, which outlives each page load of the tab. */
function tab() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

function release(
  live: () => unknown,
  revision = 'aaaaaaa',
  storage: ReturnType<typeof tab> = tab(),
) {
  let clock = 0
  let fetches = 0
  let reloads = 0
  const subject = new LiveRelease({
    revision,
    fetchVersion: async () => {
      fetches++
      return live()
    },
    now: () => clock,
    storage: () => storage,
    reload: () => reloads++,
  })
  return {
    subject,
    fetches: () => fetches,
    reloads: () => reloads,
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
  test('a newer live release alone asks nothing of the player; a failure on the old page does, once', async () => {
    const { subject } = release(() => ({ revision: 'bbbbbbb' }))
    let told = 0
    subject.subscribe(() => told++)
    expect(await subject.check()).toBe(true)
    expect(subject.older).toBe(true)
    expect(subject.snapshot()).toBe(false)
    await subject.pageFailed()
    await subject.pageFailed()
    expect(subject.snapshot()).toBe(true)
    expect(told).toBe(1)
  })

  test('a failure on the live release asks for no reload', async () => {
    const { subject } = release(() => ({ revision: 'aaaaaaa' }))
    await subject.pageFailed()
    expect(subject.snapshot()).toBe(false)
  })

  test('a failure while the site does not answer asks for no reload, on an old page too', async () => {
    let live: unknown = { revision: 'bbbbbbb' }
    const { subject } = release(() => live)
    await subject.check()
    live = null
    await subject.pageFailed()
    expect(subject.snapshot()).toBe(false)
    live = { revision: 'bbbbbbb' }
    await subject.pageFailed()
    expect(subject.snapshot()).toBe(true)
  })

  test('a move reloads a tab known to be old, once for that release', async () => {
    const storage = tab()
    const old = release(() => ({ revision: 'bbbbbbb' }), 'aaaaaaa', storage)
    expect(old.subject.reloadOnMove()).toBe(false)
    await old.subject.check()
    expect(old.subject.reloadOnMove()).toBe(true)
    expect(old.reloads()).toBe(1)
    // The reload brought the old page back: later moves and starts stay in the page.
    const again = release(() => ({ revision: 'bbbbbbb' }), 'aaaaaaa', storage)
    await again.subject.check()
    expect(again.subject.reloadOnMove()).toBe(false)
    expect(await again.subject.reloadBeforeStart()).toBe(false)
    expect(again.reloads()).toBe(0)
  })

  test('a second move before the page went loads the page chosen last', async () => {
    const old = release(() => ({ revision: 'bbbbbbb' }))
    await old.subject.check()
    old.subject.reloadOnMove()
    expect(old.subject.reloadOnMove()).toBe(true)
    expect(old.reloads()).toBe(2)
  })

  test('no move, start or missing file reloads a tab that holds something unsaved', async () => {
    const old = release(() => ({ revision: 'bbbbbbb' }))
    let unsaved = true
    old.subject.keepWhile(() => unsaved)
    await old.subject.check()
    expect(old.subject.reloadOnMove()).toBe(false)
    expect(await old.subject.reloadBeforeStart()).toBe(false)
    expect(old.subject.reload()).toBe(false)
    expect(old.reloads()).toBe(0)
    unsaved = false
    expect(old.subject.reloadOnMove()).toBe(true)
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

  test('a start reloads a tab on an older release, and a current tab starts in place', async () => {
    expect(await release(() => ({ revision: 'aaaaaaa' })).subject.reloadBeforeStart()).toBe(false)
    expect(await release(() => null).subject.reloadBeforeStart()).toBe(false)
    const stale = release(() => ({ revision: 'bbbbbbb' }))
    expect(await stale.subject.reloadBeforeStart()).toBe(true)
    stale.subject.reload()
    expect(stale.reloads()).toBe(1)
  })

  test('a live revision that keeps disagreeing costs one reload, never a loop', async () => {
    const storage = tab()
    let reloads = 0
    /** One page load of the tab on `revision` presses Start game; true when it reloads. */
    async function start(revision: string, live: string): Promise<boolean> {
      const page = release(() => ({ revision: live }), revision, storage)
      if (!(await page.subject.reloadBeforeStart())) {
        return false
      }
      page.subject.reload()
      reloads += page.reloads()
      return true
    }
    // The reload brings aaaaaaa back (a cached page, a release still going out) while
    // /version.json keeps saying bbbbbbb: that page and later ones start in place.
    expect(await start('aaaaaaa', 'bbbbbbb')).toBe(true)
    for (let load = 0; load < 3; load++) {
      expect(await start('aaaaaaa', 'bbbbbbb')).toBe(false)
    }
    expect(reloads).toBe(1)
    // A page that did move, to bbbbbbb, reloads once more when a later release ccccccc is live.
    expect(await start('bbbbbbb', 'ccccccc')).toBe(true)
    expect(await start('bbbbbbb', 'ccccccc')).toBe(false)
    expect(reloads).toBe(2)
  })

  test('a start the engine refuses reloads once from a revision; a reload the player asks for always does', () => {
    const storage = tab()
    const page = release(() => null, 'aaaaaaa', storage)
    expect(page.subject.reload()).toBe(true)
    // The reload brought aaaaaaa back: no second automatic reload, but the player may reload.
    const again = release(() => null, 'aaaaaaa', storage)
    expect(again.subject.reload()).toBe(false)
    expect(again.subject.reload(true)).toBe(true)
    expect(page.reloads() + again.reloads()).toBe(2)
  })

  test('an old page the tab brings back after it moved on reloads once again', async () => {
    const storage = tab()
    const old = release(() => ({ revision: 'bbbbbbb' }), 'aaaaaaa', storage)
    expect(await old.subject.reloadBeforeStart()).toBe(true)
    old.subject.reload()
    // The reload reached bbbbbbb. Later back/forward or a restored tab shows aaaaaaa from cache.
    release(() => ({ revision: 'bbbbbbb' }), 'bbbbbbb', storage)
    const restored = release(() => ({ revision: 'bbbbbbb' }), 'aaaaaaa', storage)
    expect(await restored.subject.reloadBeforeStart()).toBe(true)
    expect(restored.subject.reload()).toBe(true)
  })

  test('a second caller on a page that is reloading waits for that reload', async () => {
    const page = release(() => ({ revision: 'bbbbbbb' }))
    expect(page.subject.reload()).toBe(true)
    expect(await page.subject.reloadBeforeStart()).toBe(true)
    // Asked for again, so the browser loads the address the second caller set.
    expect(page.subject.reload()).toBe(true)
    expect(page.reloads()).toBe(2)
  })

  test('a page whose reload was stopped carries on in place', async () => {
    const page = release(() => ({ revision: 'bbbbbbb' }))
    expect(page.subject.reload()).toBe(true)
    page.advance(10_000)
    expect(await page.subject.reloadBeforeStart()).toBe(false)
    expect(page.subject.reload()).toBe(false)
    expect(page.reloads()).toBe(1)
  })

  test('a reload that cannot record its guard does not happen', async () => {
    let reloads = 0
    const make = (storage: () => Pick<Storage, 'getItem' | 'setItem'> | null) =>
      new LiveRelease({
        revision: 'aaaaaaa',
        fetchVersion: async () => ({ revision: 'bbbbbbb' }),
        now: () => 0,
        storage,
        reload: () => reloads++,
      })
    expect(await make(() => null).reloadBeforeStart()).toBe(false)
    expect(make(() => null).reload()).toBe(false)
    const full = make(() => ({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }))
    expect(await full.reloadBeforeStart()).toBe(true)
    expect(full.reload()).toBe(false)
    expect(reloads).toBe(0)
  })

  test('a start left before its reload does not use up the reload', async () => {
    const storage = tab()
    const left = release(() => ({ revision: 'bbbbbbb' }), 'aaaaaaa', storage)
    expect(await left.subject.reloadBeforeStart()).toBe(true)
    expect(await left.subject.reloadBeforeStart()).toBe(true)
  })

  test('a tab without sessionStorage starts in place instead of reloading without a guard', async () => {
    const blocked = new LiveRelease({
      revision: 'aaaaaaa',
      fetchVersion: async () => ({ revision: 'bbbbbbb' }),
      now: () => 0,
      storage: () => {
        throw new Error('SecurityError')
      },
      reload: () => {
        throw new Error('must not reload')
      },
    })
    expect(await blocked.reloadBeforeStart()).toBe(false)
  })
})
