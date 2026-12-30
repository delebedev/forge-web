import { UPDATE_BROWSER } from '@engine/worker/browser-support'
import { afterEach, expect, test } from 'bun:test'
import { installCardIndexForTest } from './card-index'
import { testCardIndex } from './card-index-test-fixtures'
import {
  commanderBracket,
  commandersFromSideboard,
  parseDecklist,
  validateDecklist,
} from './parse-decklist'

afterEach(() => installCardIndexForTest(null))

const checked = (fields: Record<string, unknown> = {}) => ({
  mainboard: [],
  sideboard: [],
  commandZone: [],
  errors: [],
  ...fields,
})

test('import resolves engine rows to card index cards by name', async () => {
  installCardIndexForTest(
    testCardIndex([
      { grpId: 7, name: 'Plains', types: 'Basic Land' },
      { grpId: 8, name: 'Isamaru, Hound of Konda', manaCost: '{W}', types: 'Legendary Creature' },
    ]),
  )
  const calls: unknown[][] = []
  const result = await parseDecklist('59 Plains\n1 isamaru', async (...args) => {
    calls.push(args)
    return checked({
      mainboard: [{ name: 'Plains', quantity: 59 }],
      commandZone: [{ name: 'Isamaru, Hound of Konda', quantity: 1 }],
    })
  })

  expect(calls).toEqual([['59 Plains\n1 isamaru', undefined, true]])
  expect(
    result.ok && result.deck.mainboard.map((row) => [row.grpId, row.quantity, row.card.typeLine]),
  ).toEqual([[7, 59, 'Basic Land']])
  expect(result.ok && result.deck.commandZone[0]?.card.colors).toEqual(['W'])
})

test('import reads a lone commander-capable sideboard of a 100-card list as its commander', async () => {
  installCardIndexForTest(
    testCardIndex([
      { grpId: 7, name: 'Plains', types: 'Basic Land' },
      {
        grpId: 8,
        name: 'Isamaru, Hound of Konda',
        manaCost: '{W}',
        types: 'Legendary Creature',
        canBeCommander: true,
      },
    ]),
  )
  const result = await parseDecklist('99 Plains\nSB: 1 Isamaru, Hound of Konda', async () =>
    checked({
      mainboard: [{ name: 'Plains', quantity: 99 }],
      sideboard: [{ name: 'Isamaru, Hound of Konda', quantity: 1 }],
    }),
  )

  expect(result.ok && result.deck.sideboard).toEqual([])
  expect(result.ok && result.deck.commandZone.map((row) => row.grpId)).toEqual([8])
})

test('validation reports engine errors and passes the game type', async () => {
  const calls: unknown[][] = []
  const result = await validateDecklist('60 Bogus', 'commander', async (...args) => {
    calls.push(args)
    return checked({ errors: ['Card not found: Bogus'] })
  })

  expect(calls).toEqual([['60 Bogus', 'commander', false]])
  expect(result).toEqual({ ok: false, errors: ['Card not found: Bogus'] })
  expect(await validateDecklist('60 Plains', undefined, async () => checked())).toEqual({
    ok: true,
  })
})

test('an engine failure becomes a retryable decklist error', async () => {
  expect(
    await validateDecklist('60 Plains', undefined, async () => {
      throw new Error('worker failed')
    }),
  ).toEqual({
    ok: false,
    errors: [
      'Could not check this decklist. Try again. If this browser keeps failing, update it, or use Chrome.',
    ],
    unavailable: 'checker_failed',
  })
})

test("a guest is not told to change browsers when the host's could not check the list", async () => {
  expect(await validateDecklist('60 Plains', undefined, async () => null)).toEqual({
    ok: false,
    errors: ['Could not check this decklist. Try again.'],
    unavailable: 'checker_invalid_reply',
  })
})

test('a browser that cannot run the engine is told to update, not to try again', async () => {
  const names = ['window', 'location', 'Worker', 'WebAssembly'] as const
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))
  const set = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  try {
    set('window', { isSecureContext: true, location: { href: 'https://forgeweb.app/' } })
    set('location', { hostname: 'forgeweb.app' })
    set('Worker', class {})
    set('WebAssembly', undefined)
    const stopped = async () => {
      throw new Error('worker failed')
    }
    expect(await validateDecklist('60 Plains', undefined, stopped)).toEqual({
      ok: false,
      errors: [UPDATE_BROWSER],
      unavailable: 'browser_unsupported',
    })
  } finally {
    names.forEach((name, i) => {
      const old = before[i]
      if (old) {
        Object.defineProperty(globalThis, name, old)
      } else {
        Reflect.deleteProperty(globalThis, name)
      }
    })
  }
})

test('a lone commander-capable sideboard of a 100-card list becomes the command zone', () => {
  const row = (name: string, quantity: number) => ({
    grpId: name.length,
    quantity,
    card: {
      grpId: name.length,
      name,
      colors: [],
      manaCost: null,
      typeLine: null,
      rarity: null,
      setCode: null,
      collectorNumber: null,
      score: null,
    },
  })
  const leaders = (name: string) => name.startsWith('Krenko') || name.startsWith('Isamaru')
  const deck = (main: number, sideboard: ReturnType<typeof row>[]) => ({
    mainboard: [row('Mountain', main)],
    sideboard,
    commandZone: [],
  })

  expect(commandersFromSideboard(deck(99, [row('Krenko, Mob Boss', 1)]), leaders)).toEqual({
    mainboard: [row('Mountain', 99)],
    sideboard: [],
    commandZone: [row('Krenko, Mob Boss', 1)],
  })
  const partners = [row('Krenko, Mob Boss', 1), row('Isamaru, Hound of Konda', 1)]
  expect(commandersFromSideboard(deck(98, partners), leaders).commandZone).toEqual(partners)
  for (const unchanged of [
    deck(99, [row('Lightning Bolt', 1)]),
    deck(60, [row('Krenko, Mob Boss', 1)]),
    deck(60, [row('Mountain', 40)]),
    deck(100, []),
  ]) {
    expect(commandersFromSideboard(unchanged, leaders)).toBe(unchanged)
  }
})

test('only a validated Commander report supplies a minimum bracket', async () => {
  const bracket = { minimum: 4, explanation: 'Blasphemous Act + Repercussion' }
  expect(
    await commanderBracket('list', async (...args) => {
      expect(args).toEqual(['list', 'commander', false])
      return checked({ bracket })
    }),
  ).toEqual(bracket)
  for (const response of [
    checked(),
    checked({ bracket: null }),
    checked({ bracket, errors: ['invalid'] }),
    checked({ bracket: { ...bracket, minimum: 0 } }),
  ]) {
    expect(await commanderBracket('list', async () => response)).toBeNull()
  }
})

test('the engine path keeps valid editions and ignores a different name or an older reply', async () => {
  installCardIndexForTest(
    testCardIndex(
      [
        { grpId: 10, name: 'Forest' },
        { grpId: 11, name: 'Island' },
      ],
      [],
      { 'p:ABC:1': ['Forest', '1|abcd|Artist'] },
    ),
  )
  const printing = { setCode: 'ABC', collectorNumber: '1' }
  const result = await parseDecklist('Deck', async () =>
    checked({
      mainboard: [
        { name: 'Forest', quantity: 2, printing },
        { name: 'Island', quantity: 3, printing },
      ],
    }),
  )
  expect(result.ok && result.deck.mainboard.map((row) => row.card.printing)).toEqual([
    printing,
    undefined,
  ])
})
