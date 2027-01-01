import { describe, expect, jest, test } from 'bun:test'
import { pageStorage } from '@shared/browser-storage'
import { FeatureGates, gatePick, SITE } from './feature-gates'

const DEVICE = '01234567-89ab-4def-8123-456789abcdef'
const PICK = gatePick('example', DEVICE)

/** One browser: what it keeps outlives each page. */
function browser(options: { full?: boolean } = {}) {
  const kept = new Map<string, string>()
  const native = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.full) {
        throw new Error('QuotaExceededError')
      }
      kept.set(key, value)
    },
    removeItem: (key: string) => void kept.delete(key),
  } as unknown as Storage

  return {
    kept,
    native,
    page(
      over: {
        device?: string | null
        smoke?: boolean
        allowed?: boolean
        background?: true
      } = {},
    ) {
      let clock = 0
      const requests: { answer: (text: string | null) => void; fail: () => void }[] = []
      const gates = new FeatureGates<'example'>({
        gates: {
          example: { owner: 'somebody', removeBy: '2027-01-31', background: over.background },
        },
        allowed: over.allowed === undefined ? {} : { example: () => over.allowed! },
        fetchShares: () =>
          new Promise((resolve, reject) => {
            requests.push({ answer: resolve, fail: () => reject(new Error('offline')) })
          }),
        storage: pageStorage(() => native),
        device: () => (over.device === undefined ? DEVICE : over.device),
        smoke: () => over.smoke ?? false,
        now: () => clock,
      })
      const settled = () => new Promise((resolve) => setTimeout(resolve))
      return {
        gates,
        requests,
        advance: (ms: number) => (clock += ms),
        /** Answers the latest request. */
        async answer(file: unknown) {
          requests.at(-1)!.answer(typeof file === 'string' ? file : JSON.stringify(file))
          await settled()
        },
        async missing() {
          requests.at(-1)!.answer(null)
          await settled()
        },
        async offline() {
          requests.at(-1)!.fail()
          await settled()
        },
      }
    },
    /** A page that has the file before its first draw. */
    async opened(file: unknown, over: Parameters<typeof this.page>[0] = {}) {
      const page = this.page(over)
      page.gates.start()
      await page.answer(file)
      page.gates.settle()
      return page
    },
  }
}

test('a diagnostics share never makes a start wait or adds fields to outcomes', async () => {
  const page = browser().page({ background: true })
  page.gates.start()
  await page.gates.beforeGame('match')
  expect(page.requests).toHaveLength(1)
  expect(page.gates.observationShare('example')).toBeUndefined()
  await page.answer({ example: PICK + 1 })
  expect(page.gates.observationShare('example')).toBe(PICK + 1)
  await page.gates.beforeGame('match')
  expect(page.requests).toHaveLength(1)
  expect(page.gates.forGame('match').message()).toEqual({})
  const checked = page.gates.check(true)
  await page.answer({ example: 0 })
  await checked
  expect(page.gates.observationShare('example')).toBeUndefined()
})

describe('the pick', () => {
  const devices = Array.from({ length: 5000 }, () => crypto.randomUUID())

  test('stays the same for ever: a changed hash would move every browser', () => {
    expect(gatePick('example', DEVICE)).toBe(34)
    expect(gatePick('example', '89abcdef-0123-4567-89ab-cdef01234567')).toBe(76)
  })

  test('takes about the share it is given, for each gate on its own', () => {
    const first = devices.filter((device) => gatePick('example', device) < 10)
    expect(first.length / devices.length).toBeCloseTo(0.1, 1)
    expect(first.length).toBeGreaterThan(400)
    expect(first.length).toBeLessThan(600)
    const both = first.filter((device) => gatePick('example_2', device) < 10)
    expect(both.length).toBeLessThan(100)
  })

  test('a larger share only adds browsers', async () => {
    let before = false
    for (let share = 0; share <= 100; share++) {
      const on = (await browser().opened({ example: share })).gates.isOn('example')
      expect(on).toBe(share > PICK)
      expect(before && !on).toBe(false)
      before = on
    }
    expect(before).toBe(true)
  })
})

describe('page load', () => {
  test('a first visit draws without waiting, is off, and has the answer next time', async () => {
    const visitor = browser()
    const first = visitor.page()
    first.gates.start()
    first.gates.settle()
    expect(first.gates.isOn('example')).toBe(false)
    expect(first.gates.field('example')).toEqual({ gate_example: 'late' })
    await first.answer({ example: 99 })
    expect(first.gates.isOn('example')).toBe(false)

    const second = visitor.page()
    second.gates.start()
    second.gates.settle()
    expect(second.gates.isOn('example')).toBe(true)
    expect(second.gates.field('example')).toEqual({ gate_example: 'on' })
  })

  test('offline, the last answer stands', async () => {
    const visitor = browser()
    await visitor.opened({ example: 100 })
    const offline = visitor.page()
    offline.gates.start()
    await offline.offline()
    expect(offline.gates.isOn('example')).toBe(true)
  })

  test('an answer without shares, or none on this server, turns everything off, also at the next visit', async () => {
    for (const broken of [null, '<!doctype html>', '[100]', '"on"', 'null']) {
      const visitor = browser()
      await visitor.opened({ example: 100 })
      const page = visitor.page()
      page.gates.start()
      await (broken === null ? page.missing() : page.answer(broken))
      expect(page.gates.isOn('example')).toBe(false)
      expect(page.gates.field('example')).toEqual({})
      // The next page draws before its answer, and knows that nothing is on: it is not late.
      const next = visitor.page()
      next.gates.start()
      next.gates.settle()
      expect(next.gates.isOn('example')).toBe(false)
      expect(next.gates.field('example')).toEqual({})
    }
  })

  test('an entry that is no share is off, and gates the code does not have are ignored', async () => {
    for (const entry of ['on', '100', true, null, 101, -1, 50.5, { share: 100 }]) {
      const { gates } = await browser().opened({ example: entry })
      expect(gates.isOn('example')).toBe(false)
    }
    const { gates } = await browser().opened({ unknown: 100 })
    expect(gates.isOn('example')).toBe(false)
  })

  test('the file cannot give a gate to a browser the code leaves out', async () => {
    const visitor = browser()
    visitor.kept.set('forge.gate.example', 'on')
    const { gates } = await visitor.opened({ example: 100 }, { allowed: false })
    expect(gates.isOn('example')).toBe(false)
    expect(gates.field('example')).toEqual({})
  })

  test('a browser that keeps no id is off', async () => {
    const { gates } = await browser().opened({ example: 100 }, { device: null })
    expect(gates.isOn('example')).toBe(false)
    expect(gates.field('example')).toEqual({})
  })

  test('a full browser keeps nothing of the file, in this page either', async () => {
    const visitor = browser({ full: true })
    const { gates } = await visitor.opened({ example: 100 })
    expect(gates.isOn('example')).toBe(true)
    expect(visitor.kept.size).toBe(0)
  })

  test('the release check is off and asks for nothing', async () => {
    const visitor = browser()
    await visitor.opened({ example: 100 })
    visitor.kept.set('forge.gate.example', 'on')
    const { gates, requests } = visitor.page({ smoke: true })
    gates.start()
    gates.settle()
    await gates.beforeGame('game')
    expect(gates.isOn('example')).toBe(false)
    expect(requests).toHaveLength(0)
  })

  test('without a gate in the code nothing is asked', async () => {
    let asked = 0
    const gates = new FeatureGates<never>({
      gates: {},
      allowed: {},
      fetchShares: async () => (asked++, null),
      storage: pageStorage(() => null),
      device: () => DEVICE,
      smoke: () => false,
      now: () => 0,
    })
    gates.start()
    gates.settle()
    await gates.check(true)
    await gates.beforeGame('game')
    expect(asked).toBe(0)
  })
})

test.each([
  ['a phone', 'iPhone; CPU iPhone OS 26_0 like Mac OS X', 5, [393, 852], false],
  ['a phone asking for desktop sites', 'Macintosh; Intel Mac OS X 10_15_7', 5, [393, 852], false],
  ['an Android phone on its side', 'Linux; Android 16; Pixel 9', 5, [915, 412], false],
  ['an iPad', 'Macintosh; Intel Mac OS X 10_15_7', 5, [820, 1180], false],
  [
    'a desktop',
    'Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko',
    0,
    [1920, 1080],
    true,
  ],
  ['Firefox', 'Windows NT 10.0; rv:146.0) Gecko/20100101 Firefox/146.0 (', 0, [1920, 1080], false],
  [
    'Firefox on an iPad',
    'iPad; CPU OS 18_7) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 (',
    5,
    [820, 1180],
    false,
  ],
] as const)(
  'who may have engine copies: %s',
  async (_name, system, touch, [width, height], may) => {
    const fake = {
      navigator: { userAgent: `Mozilla/5.0 (${system})`, maxTouchPoints: touch },
      screen: { width, height },
    }
    const real = Object.keys(fake).map(
      (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
    )
    for (const [name, value] of Object.entries(fake)) {
      Object.defineProperty(globalThis, name, { value, configurable: true })
    }
    try {
      const visitor = browser()
      const gates = new FeatureGates({
        ...SITE,
        storage: pageStorage(() => visitor.native),
        device: () => DEVICE,
        smoke: () => false,
        fetchShares: async () => '{"match_copies_3":100}',
      })
      gates.start()
      await Bun.sleep(0)
      expect(gates.isOn('match_copies_3')).toBe(may)
    } finally {
      for (const [name, descriptor] of real) {
        if (descriptor) {
          Object.defineProperty(globalThis, name, descriptor)
        } else {
          Reflect.deleteProperty(globalThis, name)
        }
      }
    }
  },
)

describe("a person's own setting", () => {
  test('replaces the pick, also before the server knows the gate, and is not counted', async () => {
    const visitor = browser()
    visitor.kept.set('forge.gate.example', 'on')
    for (const shares of [{}, { example: 1 }]) {
      const { gates } = await visitor.opened(shares)
      expect(gates.isOn('example')).toBe(true)
      expect(gates.field('example')).toEqual({})
    }
    visitor.kept.set('forge.gate.example', 'off')
    expect((await visitor.opened({ example: 100 })).gates.isOn('example')).toBe(false)
  })

  test('does not beat a stop', async () => {
    const visitor = browser()
    visitor.kept.set('forge.gate.example', 'on')
    expect((await visitor.opened({ example: 0 })).gates.isOn('example')).toBe(false)
  })
})

test('the field is there only while the gate is rolled out', async () => {
  const field = async (share: unknown) =>
    (await browser().opened({ example: share })).gates.field('example')
  expect(await field(PICK + 1)).toEqual({ gate_example: 'on' })
  expect(await field(PICK)).toEqual({ gate_example: 'off' })
  for (const share of [0, 100, undefined]) {
    expect(await field(share)).toEqual({})
  }
})

describe('an open page', () => {
  test('a stop waits for the next move; nothing else in the answer reaches the page', async () => {
    const page = await browser().opened({ example: 100 })
    let told = 0
    page.gates.subscribe(() => told++)
    for (const file of [{ example: 1 }, {}, 'broken']) {
      void page.gates.check(true)
      await page.answer(file)
      page.gates.applyStops()
      expect(page.gates.isOn('example')).toBe(true)
    }
    void page.gates.check(true)
    await page.answer({ example: 0 })
    expect(page.gates.isOn('example')).toBe(true)
    expect(told).toBe(0)
    page.gates.applyStops()
    expect(page.gates.isOn('example')).toBe(false)
    expect(told).toBe(1)
  })

  test('a stop holds until the page closes, whatever comes after it', async () => {
    for (const later of [{ example: 100 }, {}, 'broken']) {
      const page = await browser().opened({ example: 100 })
      for (const shares of [{ example: 0 }, later]) {
        void page.gates.check(true)
        await page.answer(shares)
      }
      page.gates.applyStops()
      expect(page.gates.isOn('example')).toBe(false)
    }
  })

  test('a stop that comes after a first draw from the last answer counts too', async () => {
    const visitor = browser()
    await visitor.opened({ example: 100 })
    const page = visitor.page()
    page.gates.start()
    page.gates.settle()
    await page.answer({ example: 0 })
    expect(page.gates.isOn('example')).toBe(true)
    page.gates.applyStops()
    expect(page.gates.isOn('example')).toBe(false)
  })

  test('asks at most once a minute, and only while a gate is on', async () => {
    const page = await browser().opened({ example: 100 })
    void page.gates.check()
    expect(page.requests).toHaveLength(1)
    page.advance(60_000)
    void page.gates.check()
    expect(page.requests).toHaveLength(2)

    const off = await browser().opened({ example: 0 })
    off.advance(60_000)
    void off.gates.check(true)
    await off.gates.beforeGame('game')
    expect(off.requests).toHaveLength(1)
  })
})

describe('a game start', () => {
  test('waits for the answer and takes a stop, over an own setting too', async () => {
    const visitor = browser()
    visitor.kept.set('forge.gate.example', 'on')
    const page = await visitor.opened({ example: 5 })
    const start = page.gates.beforeGame('game')
    expect(page.gates.isOn('example')).toBe(true)
    await page.answer({ example: 0 })
    await start
    expect(page.gates.isOn('example')).toBe(false)
    // An engine that a deck check already created is still told so.
    expect(page.gates.forGame('game').isOn('example')).toBe(false)
  })

  test('goes on with the last answer when the site does not answer', async () => {
    const page = await browser().opened({ example: 100 })
    const start = page.gates.beforeGame('game')
    await page.offline()
    await start
    expect(page.gates.isOn('example')).toBe(true)
  })

  test('asks for itself when an earlier request is stuck, whose late answer brings only its stops', async () => {
    const visitor = browser()
    const page = await visitor.opened({ example: 100 })
    void page.gates.check(true)
    const stuck = page.requests.at(-1)!
    const start = page.gates.beforeGame('game')
    await page.answer({ example: 0 })
    await start
    expect(page.gates.forGame('game').isOn('example')).toBe(false)
    stuck.answer('{"example":100}')
    await Bun.sleep(0)
    expect(visitor.kept.get('forge.gates')).toBe('{"example":0}')
  })

  test('fixes the answers of that game, and no other page has them', async () => {
    const page = await browser().opened({ example: PICK + 1 })
    const start = page.gates.beforeGame('first')
    await page.answer({ example: PICK + 1 })
    await start
    void page.gates.check(true)
    await page.answer({ example: 0 })
    // A friends' table starts its next game without a wait.
    page.gates.startGame('second')
    expect(page.gates.forGame('first').isOn('example')).toBe(true)
    expect(page.gates.forGame('first').message()).toEqual({ gates: { example: 'on' } })
    expect(page.gates.forGame('second').isOn('example')).toBe(false)
    expect(page.gates.forGame('second').message()).toEqual({})
    expect(page.gates.forGame('elsewhere').message()).toEqual({})
    expect(page.requests).toHaveLength(3)
  })
})

describe('a page that drew before its answer', () => {
  /** A first visit whose request is still open. */
  const early = (
    over: Parameters<ReturnType<typeof browser>['page']>[0] = {},
    visitor = browser(),
  ) => {
    const page = visitor.page(over)
    page.gates.start()
    page.gates.settle()
    return page
  }

  test('starts its games with the answer that came since, and stays as it was itself', async () => {
    for (const [share, answer] of [
      [PICK + 1, 'on'],
      [PICK, 'off'],
    ] as const) {
      const page = early()
      await page.answer({ example: share })
      page.gates.startGame('game')
      expect(page.gates.forGame('game').isOn('example')).toBe(answer === 'on')
      expect(page.gates.forGame('game').field('example')).toEqual({ gate_example: answer })
      expect(page.gates.isOn('example')).toBe(false)
      expect(page.gates.field('example')).toEqual({ gate_example: 'late' })
      expect(page.gates.tags()).toEqual({ gate_example: answer })
    }
  })

  test('also when its last visit was before the gate had a share', async () => {
    const visitor = browser()
    await visitor.opened({})
    const page = early({}, visitor)
    const start = page.gates.beforeGame('game')
    expect(page.requests).toHaveLength(2)
    await page.answer({ example: PICK + 1 })
    await start
    expect(page.gates.forGame('game').isOn('example')).toBe(true)
  })

  test('keeps a gate it drew with, also when the share has shrunk', async () => {
    const visitor = browser()
    await visitor.opened({ example: PICK + 1 })
    const page = early({}, visitor)
    await page.answer({ example: 1 })
    page.gates.startGame('game')
    expect(page.gates.forGame('game').isOn('example')).toBe(true)
  })

  test('starts its game after three seconds without an answer', async () => {
    jest.useFakeTimers()
    try {
      const page = early()
      let started = false
      const start = page.gates.beforeGame('game').then(() => (started = true))
      jest.advanceTimersByTime(2999)
      for (let turn = 0; turn < 10; turn++) {
        await Promise.resolve()
      }
      expect(started).toBe(false)
      jest.advanceTimersByTime(1)
      await start
      expect(page.gates.forGame('game').field('example')).toEqual({ gate_example: 'late' })
    } finally {
      jest.useRealTimers()
    }
  })

  test('an error report goes by the running game, not by the next one', async () => {
    const page = early()
    page.gates.startGame('first')
    await page.answer({ example: PICK + 1 })
    void page.gates.check(true)
    expect(page.gates.tags()).toEqual({ gate_example: 'late' })
    page.gates.startGame('second')
    expect(page.gates.tags()).toEqual({ gate_example: 'on' })
    // Stopped, and the player left the game.
    void page.gates.check(true)
    await page.answer({ example: 0 })
    expect(page.gates.tags()).toEqual({ gate_example: 'on' })
    page.gates.applyStops()
    expect(page.gates.tags()).toEqual({})
  })

  test('a game start waits for the answer, and goes on late when none comes', async () => {
    const page = early()
    const first = page.gates.beforeGame('first')
    expect(page.requests).toHaveLength(2)
    await page.offline()
    await first
    expect(page.gates.forGame('first').field('example')).toEqual({ gate_example: 'late' })

    const second = page.gates.beforeGame('second')
    await page.answer({ example: PICK + 1 })
    await second
    expect(page.gates.forGame('second').isOn('example')).toBe(true)
    expect(page.gates.forGame('first').isOn('example')).toBe(false)
  })

  test('asks nothing more for a game that cannot have the gate', async () => {
    for (const over of [{ allowed: false }, { device: null }, { smoke: true }]) {
      const page = early(over)
      const asked = page.requests.length
      await page.gates.beforeGame('game')
      expect(page.requests).toHaveLength(asked)
      expect(page.gates.forGame('game').message()).toEqual({})
    }
    // The share is known and leaves this browser out.
    const off = early()
    await off.answer({ example: PICK })
    await off.gates.beforeGame('game')
    expect(off.requests).toHaveLength(1)
  })

  test('a stop still wins, and a game keeps its answer to the end', async () => {
    const page = early()
    await page.answer({ example: 100 })
    page.gates.startGame('first')
    const start = page.gates.beforeGame('second')
    await page.answer({ example: 0 })
    await start
    expect(page.gates.forGame('first').isOn('example')).toBe(true)
    expect(page.gates.forGame('second').isOn('example')).toBe(false)
    expect(page.gates.nextGame().isOn('example')).toBe(false)
  })

  test('only the first answer counts for its games', async () => {
    const page = early()
    await page.answer({ example: PICK + 1 })
    page.gates.startGame('first')
    void page.gates.check(true)
    await page.answer({ example: 1 })
    page.gates.startGame('second')
    expect(page.gates.forGame('second').isOn('example')).toBe(true)
  })
})

test('an error report says what the page does, and does not settle it early', async () => {
  const visitor = browser()
  visitor.kept.set('forge.gate.example', 'on')
  const page = visitor.page()
  page.gates.start()
  expect(page.gates.tags()).toEqual({})
  await page.answer({ example: 5 })
  page.gates.settle()
  expect(page.gates.tags()).toEqual({ gate_example: 'on' })
})
