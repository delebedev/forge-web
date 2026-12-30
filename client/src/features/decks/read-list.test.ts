import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { installCardIndexForTest, loadedCardIndex } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { importFailure, ListRefused, readList } from './read-list'

const legend = { types: 'Legendary Creature', canBeCommander: true }
beforeAll(() =>
  installCardIndexForTest(
    testCardIndex([
      { grpId: 1, name: 'Vorinclex', ...legend },
      { grpId: 2, name: 'Thrasios', ...legend },
      { grpId: 3, name: 'Llanowar Elves', types: 'Creature' },
      { grpId: 4, name: 'Forest', types: 'Basic Land' },
      { grpId: 5, name: 'One Card', searchNames: ['Shared Face'] },
      { grpId: 6, name: 'Other Card', searchNames: ['Shared Face'] },
    ]),
  ),
)
afterAll(() => installCardIndexForTest(null))

/** An engine that reads "quantity name" lines and refuses the whole list over one bad line. */
const engine = async (text: string) => {
  const lines = text.split('\n').filter(Boolean)
  const known = ['Vorinclex', 'Thrasios', 'Llanowar Elves', 'Forest']
  const errors = lines.flatMap((line) => {
    const name = /^\d+ (.+)$/.exec(line)?.[1]
    if (!name) {
      return [`Unrecognized line: ${line}`]
    }
    return known.includes(name) ? [] : [`Card not found: ${name}`]
  })
  const mainboard = errors.length
    ? []
    : lines.map((line) => {
        const [quantity, ...name] = line.split(' ')
        return { name: name.join(' '), quantity: Number(quantity) }
      })
  return { mainboard, sideboard: [], commandZone: [], errors }
}

test.each([
  [
    'https://moxfield.com/decks/example',
    'moxfield',
    'Moxfield’s terms don’t allow link imports. Paste the list as text.',
  ],
  [
    'https://archidekt.com/decks/example',
    'archidekt',
    'Archidekt’s terms don’t allow link imports. Paste the list as text.',
  ],
  [
    'https://mtggoldfish.com/deck/example',
    'mtggoldfish',
    'mtggoldfish.com links aren’t supported. Paste the list as text.',
  ],
  [
    'https://unknown.example/private?order=1',
    'other',
    'unknown.example links aren’t supported. Paste the list as text.',
  ],
  ['http://127.0.0.1:4100/private', 'other', 'Paste the deck list itself, not the link.'],
  ['https://lists.example:bad/decks/example', 'other', 'Paste the deck list itself, not the link.'],
])('refuses %s before touching the checker', async (input, linkHost, message) => {
  let checks = 0
  const result = await readList(input, undefined, async () => {
    checks++
    return {}
  }).catch((error: unknown) => error)
  expect(result).toHaveProperty('message', message)
  expect(result).toHaveProperty('details', { linkHost })
  expect(checks).toBe(0)
})

test('distinguishes a checker failure from an invalid reply without keeping either detail', async () => {
  for (const [checker, unavailable] of [
    [
      async () => {
        throw new Error('checker detail')
      },
      'checker_failed',
    ],
    [async () => ({ detail: 'checker detail' }), 'checker_invalid_reply'],
  ] as const) {
    const result = await readList('60 Forest # basics', undefined, checker).catch(
      (error: unknown) => error,
    )
    expect(result).toMatchObject({
      message: 'Could not check this decklist. Try again.',
      errors: ['Could not check this decklist. Try again.'],
      details: { unavailable },
    })
  }
})

test('reports a failed catalog load before asking the checker', async () => {
  const index = loadedCardIndex()
  const fetch = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('catalog request detail'))
  installCardIndexForTest(null)
  let checks = 0
  try {
    const result = await readList('60 Forest', undefined, async () => {
      checks++
      return {}
    }).catch((error: unknown) => error)
    expect(result).toMatchObject({
      message: 'Could not load card details. Try again.',
      errors: ['Could not load card details. Try again.'],
      details: { unavailable: 'catalog_load_failed' },
    })
    expect(checks).toBe(0)
  } finally {
    fetch.mockRestore()
    installCardIndexForTest(index)
  }
})

test('uses checked row resolution and does not invent it for a reply without rows', async () => {
  const refused = {
    mainboard: [],
    sideboard: [],
    commandZone: [],
    errors: ['Card not found: Unlisted Example'],
  }
  const initial = '1 Unlisted Example'
  const reject = (text: string, reply: unknown) =>
    readList(text, undefined, async () => reply).catch((error: unknown) => error)
  expect(await reject(initial, refused)).toMatchObject({
    details: { rowResolution: undefined },
  })
  const row = { name: 'Unlisted Example', quantity: 1, section: 'main', resolved: false }
  const partial = { ...refused, partial: [row] }
  expect(await reject(initial, partial)).toMatchObject({
    details: { rowResolution: 'none_resolved' },
  })
  const some = { ...refused, partial: [row, { ...row, name: 'Forest', resolved: true }] }
  expect(await reject(`60 Forest\n${initial}`, some)).toMatchObject({
    details: { rowResolution: 'some_resolved' },
  })
})

test('a bad line is left out and the rest opens', async () => {
  const read = await readList('59 Forest\nsomething else', undefined, engine)
  expect(read.leftOut).toBe(1)
  expect(read.deck.cards.map((card) => card.name)).toEqual(['Forest', 'something else'])
  expect(read.startsOpen).toBe(true)
})

test('a mistyped name is corrected and said', async () => {
  const read = await readList('4 Llanowar Elfs\n56 Forest', undefined, engine)
  expect(read.fixed).toEqual([{ was: 'Llanowar Elfs', name: 'Llanowar Elves' }])
  expect(read.leftOut).toBe(0)
})

test.each([
  'Set,Name,Quantity\nABC,Forest,60\nABC,Unlisted Example,2',
  'Name,Quantity\nForest,60\nUnlisted Example,2',
  'Quantity,Name\n60,Forest\n2,Unlisted Example',
])('a partial CSV import preserves exact quantities: %s', async (input) => {
  const known = { mainboard: [{ name: 'Forest', quantity: 60 }], sideboard: [], commandZone: [] }
  const read = await readList(input, undefined, async (list) =>
    list === input
      ? {
          mainboard: [],
          sideboard: [],
          commandZone: [],
          errors: ['Card not found: Unlisted Example'],
          partial: [
            { name: 'Forest', quantity: 60, section: 'main', resolved: true },
            { name: 'Unlisted Example', quantity: 2, section: 'main', resolved: false },
          ],
        }
      : { ...known, errors: [] },
  )
  expect(read.deck.cards.map(({ name, quantity }) => ({ name, quantity }))).toEqual([
    { name: 'Forest', quantity: 60 },
    { name: 'Unlisted Example', quantity: 2 },
  ])
  expect(read.leftOut).toBe(1)
  expect(read.startsOpen).toBe(true)
})

test('parsed rows keep every repair and unresolved name in its section', async () => {
  const forest = { name: 'Forest', quantity: 60 }
  const text =
    'Name,Quantity\nForest,60\n"Unlisted, Example",2\n[Sideboard]\n"Unlisted, Example",3\nLlanowar Elfs,4\nVorinclex,1'
  const read = await readList(text, undefined, async (list) => {
    if (list === text) {
      return {
        mainboard: [],
        sideboard: [],
        commandZone: [],
        errors: ['Card not found: Unlisted, Example', 'Card not found: Llanowar Elfs'],
        partial: [
          { ...forest, section: 'main', resolved: true },
          { name: 'Unlisted, Example', quantity: 2, section: 'main', resolved: false },
          { name: 'Unlisted, Example', quantity: 3, section: 'sideboard', resolved: false },
          { name: 'Llanowar Elfs', quantity: 4, section: 'sideboard', resolved: false },
          { name: 'Vorinclex', quantity: 1, section: 'sideboard', resolved: true },
        ],
      }
    }
    expect(list).toBe('[Deck]\n60 Forest\n[Sideboard]\n4 Llanowar Elves\n1 Vorinclex')
    return {
      mainboard: [forest],
      sideboard: [
        { name: 'Llanowar Elves', quantity: 4 },
        { name: 'Vorinclex', quantity: 1 },
      ],
      commandZone: [],
      errors: [],
    }
  })
  expect(read.deck.cards).toMatchObject([forest, { name: 'Unlisted, Example', quantity: 2 }])
  expect(read.deck.sideboard).toMatchObject([
    { name: 'Llanowar Elves', quantity: 4 },
    { name: 'Vorinclex', quantity: 1 },
    { name: 'Unlisted, Example', quantity: 3 },
  ])
  expect(read.fixed).toEqual([{ was: 'Llanowar Elfs', name: 'Llanowar Elves' }])
  expect(read.leftOut).toBe(1)
})

type Rows = { name: string; quantity: number }[]

/** The engine's reply to a list with an unknown name, and then to the repaired list by its headers. */
const engineWithUnknown =
  (partial: ({ section: string; resolved: boolean; sourceLine: number } & Rows[number])[]) =>
  async (list: string) => {
    const deck: Record<string, Rows> = { Commander: [], Deck: [], Sideboard: [] }
    let rows = deck['Deck']!
    if (!list.startsWith('[')) {
      return { mainboard: [], sideboard: [], commandZone: [], errors: ['refused'], partial }
    }
    for (const line of list.split('\n')) {
      const [, header, quantity, name] = /^(?:\[(\w+)\]|(\d+) (.+))$/.exec(line)!
      if (header) {
        rows = deck[header]!
      } else {
        rows.push({ name: name!, quantity: Number(quantity) })
      }
    }
    return {
      mainboard: deck['Deck'],
      sideboard: deck['Sideboard'],
      commandZone: deck['Commander'],
      errors: [],
    }
  }

test.each([
  ['an unknown name', 'Unlisted Example', 'Unlisted Example', 1, 0],
  ['a corrected name', 'Llanowar Elfs', 'Llanowar Elves', 0, 1],
])(
  '%s in the deck leaves a headerless sideboard where it was',
  async (_, was, name, out, fixed) => {
    const read = await readList(
      `56 Forest\n4 ${was}\n\n15 Vorinclex`,
      undefined,
      engineWithUnknown([
        { name: 'Forest', quantity: 56, section: 'main', resolved: true, sourceLine: 0 },
        { name: was, quantity: 4, section: 'main', resolved: false, sourceLine: 1 },
        { name: 'Vorinclex', quantity: 15, section: 'sideboard', resolved: true, sourceLine: 3 },
      ]),
    )
    expect(read.deck.cards).toMatchObject([
      { name: 'Forest', quantity: 56 },
      { name, quantity: 4 },
    ])
    expect(read.deck.sideboard).toMatchObject([{ name: 'Vorinclex', quantity: 15 }])
    expect([read.leftOut, read.fixed.length]).toEqual([out, fixed])
  },
)

test('a repaired list keeps the printing and marks of every row', async () => {
  const asked: string[] = []
  const reply = engineWithUnknown([
    { name: 'Forest', quantity: 59, section: 'main', resolved: true, sourceLine: 0 },
    { name: 'Llanowar Elfs', quantity: 1, section: 'main', resolved: false, sourceLine: 1 },
    { name: 'Vorinclex', quantity: 1, section: 'sideboard', resolved: true, sourceLine: 3 },
  ])
  await readList(
    '59 Forest (FDN) 280 *F*\r\n1 Llanowar Elfs (FDN) 227 [Ramp]\r\n\r\n1 Vorinclex (MOM) 213',
    undefined,
    (list) => {
      asked.push(list)
      return reply(asked.length === 1 ? list : '[Deck]\n60 Forest')
    },
  )
  expect(asked[1]).toBe(
    '[Deck]\n59 Forest (FDN) 280 *F*\n1 Llanowar Elves (FDN) 227 [Ramp]\n[Sideboard]\n1 Vorinclex (MOM) 213',
  )
})

test('leaving out an unknown name does not turn the end of the deck into a sideboard', async () => {
  const read = await readList(
    '60 Forest\n\n15 Llanowar Elves\n1 Unlisted Example',
    undefined,
    engineWithUnknown([
      { name: 'Forest', quantity: 60, section: 'main', resolved: true, sourceLine: 0 },
      { name: 'Llanowar Elves', quantity: 15, section: 'main', resolved: true, sourceLine: 2 },
      { name: 'Unlisted Example', quantity: 1, section: 'main', resolved: false, sourceLine: 3 },
    ]),
  )
  expect(read.deck.cards.map(({ quantity }) => quantity)).toEqual([60, 15, 1])
  expect(read.deck.sideboard).toEqual([])
})

test.each([
  ['deck', 'main'],
  ['sideboard', 'sideboard'],
])('no legend from the %s replaces a commander with an unknown name', async (_, section) => {
  const read = await readList(
    'Commander\n1 Unlisted Example\n\nDeck\n98 Forest\n1 Vorinclex',
    undefined,
    engineWithUnknown([
      {
        name: 'Unlisted Example',
        quantity: 1,
        section: 'commander',
        resolved: false,
        sourceLine: 1,
      },
      { name: 'Forest', quantity: 98, section: 'main', resolved: true, sourceLine: 4 },
      { name: 'Vorinclex', quantity: 1, section, resolved: true, sourceLine: 5 },
    ]),
  )
  expect(read.deck.commandZone).toEqual([])
  expect(read.deck.format).toBe('Commander')
  expect(read.leftOut).toBe(1)
})

test('an unknown name does not keep a commander in the sideboard', async () => {
  const read = await readList(
    '98 Forest\n1 Unlisted Example\n\n1 Vorinclex',
    undefined,
    engineWithUnknown([
      { name: 'Forest', quantity: 98, section: 'main', resolved: true, sourceLine: 0 },
      { name: 'Unlisted Example', quantity: 1, section: 'main', resolved: false, sourceLine: 1 },
      { name: 'Vorinclex', quantity: 1, section: 'sideboard', resolved: true, sourceLine: 3 },
    ]),
  )
  expect(read.deck.commandZone).toMatchObject([{ name: 'Vorinclex', quantity: 1 }])
  expect(read.deck.sideboard).toEqual([])
  expect(read.deck.format).toBe('Commander')
})

test('the only card that can lead is the commander, and the first line settles two', async () => {
  const one = await readList('98 Forest\n1 Vorinclex', undefined, engine)
  expect(one.deck.commandZone.map((card) => card.name)).toEqual(['Vorinclex'])
  const first = await readList('1 Thrasios\n1 Vorinclex\n98 Forest', undefined, engine)
  expect(first.deck.commandZone.map((card) => card.name)).toEqual(['Thrasios'])
  const none = await readList('98 Forest\n1 Thrasios\n1 Vorinclex', undefined, engine)
  expect(none.deck.commandZone).toEqual([])
})

test.each([39, 40, 99])('a Limited import uses a 40-card main deck with %i cards', async (size) => {
  const text = `${size - 5} Forest\n5 Llanowar Elves\n\nSideboard\n1 Vorinclex`
  const read = await readList(text, 'Limited', async (list) => {
    const [main, sideboard] = list.split('\n\nSideboard\n') as [string, string]
    const result = await engine(main)
    return { ...result, sideboard: (await engine(sideboard)).mainboard }
  })
  expect(read.deck.format).toBe('Limited')
  expect(read.deck.cards.find(({ name }) => name === 'Llanowar Elves')?.quantity).toBe(5)
  expect(read.deck.sideboard.find(({ name }) => name === 'Vorinclex')?.quantity).toBe(1)
  expect(read.deck.commandZone).toEqual([])
  expect(read.startsOpen).toBe(size < 40)
})

test('an unknown designated companion cannot be silently repaired into a different card', async () => {
  const read = async () => ({
    mainboard: [],
    commandZone: [],
    sideboard: [],
    errors: ['Card not found: Vorincle'],
    partial: [{ name: 'Vorincle', quantity: 1, section: 'companion', resolved: false }],
  })
  const result = await readList('Companion\n1 Vorincle', 'Commander', read).catch(
    (error: unknown) => error,
  )
  expect(result).toMatchObject({ message: expect.stringContaining('Unknown companion') })
})

test('a readable list its commander makes illegal opens whole, with what is wrong', async () => {
  const error = "Commander deck has cards outside its commanders' color identity: Forest."
  const read = await readList(
    '[Commander]\n1 Thrasios\n[Deck]\n99 Forest',
    undefined,
    async () => ({
      mainboard: [{ name: 'Forest', quantity: 99 }],
      sideboard: [],
      commandZone: [{ name: 'Thrasios', quantity: 1 }],
      errors: [error],
    }),
  )
  expect(read.deck.commandZone).toMatchObject([{ name: 'Thrasios', quantity: 1 }])
  expect(read.deck.cards).toMatchObject([{ name: 'Forest', quantity: 99 }])
  expect(read.startsOpen).toBe(true)
  expect(read.problems).toEqual([error])
})

test.each([
  ['60 Forest # basics', 'layout'],
  ['Companion\n1 Vorinclex\n\nDeck\n60 Forest', 'companion'],
  ['60 Forest\n1 Llanowar Elfs', 'unknown_name'],
  ['60 Forest\n1 Shared Face', 'shared_name'],
] as const)('hands %j to the engine as it was pasted: %s', async (input, handOver) => {
  const asked: unknown[] = []
  const read = await readList(input, undefined, async (...question) => {
    asked.push(question)
    return {
      mainboard: [{ name: 'Forest', quantity: 60 }],
      sideboard: [],
      commandZone: [],
      errors: [],
    }
  })
  expect(asked).toEqual([[input, undefined, true]])
  expect(read.handOver).toBe(handOver)
})

test('a plain list opens without a word from the engine', async () => {
  const text = 'Commander\n1 Thrasios\n\n99 Forest\n\nSideboard\n2 Llanowar Elves'
  const read = await readList(text, undefined, () => Promise.reject(new Error('asked')))
  expect(read.handOver).toBeUndefined()
  expect(read.deck).toMatchObject({
    name: 'Thrasios',
    format: 'Commander',
    commandZone: [{ name: 'Thrasios', quantity: 1 }],
    cards: [{ name: 'Forest', quantity: 99 }],
    sideboard: [{ name: 'Llanowar Elves', quantity: 2 }],
  })
  expect(read).toMatchObject({ startsOpen: false, problems: [], fixed: [], leftOut: 0 })
})

test('a commander pasted as the only sideboard leads a deck the page reads', async () => {
  const read = await readList('Deck\n99 Forest\n\nSideboard\n1 Vorinclex')
  expect(read.deck.commandZone).toMatchObject([{ name: 'Vorinclex', quantity: 1 }])
  expect(read.deck.sideboard).toEqual([])
})

test('a text without a single card is not a deck list', async () => {
  const reply = {
    mainboard: [],
    sideboard: [],
    commandZone: [],
    errors: ['No cards found in decklist'],
  }
  const result = await readList('Deck', undefined, async () => reply).catch(
    (error: unknown) => error,
  )
  expect(result).toMatchObject({ message: 'That does not look like a deck list.' })
})

test('rebuilding partial rows without line numbers keeps the edition for the second check', async () => {
  const text = '1 Forest (NEO) 301\n1 Unlisted Example\nMaybeboard\n1 Island'
  const checked: string[] = []
  await readList(text, undefined, async (list) => {
    checked.push(list)
    if (list === text) {
      return {
        mainboard: [],
        sideboard: [],
        commandZone: [],
        errors: ['Card not found: Unlisted Example'],
        partial: [
          {
            name: 'Forest',
            quantity: 1,
            section: 'main',
            resolved: true,
            printing: { setCode: 'NEO', collectorNumber: '301' },
          },
          { name: 'Unlisted Example', quantity: 1, section: 'main', resolved: false },
        ],
      }
    }
    return {
      mainboard: [{ name: 'Forest', quantity: 1 }],
      sideboard: [],
      commandZone: [],
      errors: [],
    }
  })
  expect(checked[1]).toBe('[Deck]\n1 Forest (NEO) 301')
})

test('a failed import is the list’s fault, ours, a link, or an unsupported browser’s own message', () => {
  const refused = (errors: string[], details = {}) =>
    importFailure(new ListRefused(undefined, errors, details))
  expect(importFailure(new Error('unexpected'))).toEqual(['broke', 'exception'])
  expect(refused([], { linkHost: 'moxfield' })).toEqual(['link'])
  expect(refused(['Card not found: Nope'])).toEqual(['refused'])
  expect(refused(['Card details are unavailable: Forest'])).toEqual([
    'broke',
    'card_details_missing',
  ])
  expect(refused([], { unavailable: 'checker_failed' })).toEqual(['broke', 'checker_failed'])
  expect(refused([], { unavailable: 'browser_unsupported' })).toBeNull()
})
