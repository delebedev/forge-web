import { afterAll, beforeAll, expect, test } from 'bun:test'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { readList } from './read-list'

const legend = { types: 'Legendary Creature', canBeCommander: true }
beforeAll(() =>
  installCardIndexForTest(
    testCardIndex([
      { grpId: 1, name: 'Vorinclex', ...legend },
      { grpId: 2, name: 'Thrasios', ...legend },
      { grpId: 3, name: 'Llanowar Elves', types: 'Creature' },
      { grpId: 4, name: 'Forest', types: 'Basic Land' },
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

test('parsed rows preserve sideboard repairs and combine unresolved duplicates', async () => {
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
  expect(read.deck.cards).toMatchObject([forest, { name: 'Unlisted, Example', quantity: 5 }])
  expect(read.deck.sideboard).toMatchObject([
    { name: 'Llanowar Elves', quantity: 4 },
    { name: 'Vorinclex', quantity: 1 },
  ])
  expect(read.fixed).toEqual([{ was: 'Llanowar Elfs', name: 'Llanowar Elves' }])
  expect(read.leftOut).toBe(1)
})

test('the checker can infer a headerless sideboard after removing an unresolved row', async () => {
  const main = { name: 'Forest', quantity: 60 }
  const side = { name: 'Llanowar Elves', quantity: 15 }
  const known = '60 Forest\n\n15 Llanowar Elves'
  const input = `${known}\n1 Unlisted Example`
  const read = await readList(input, undefined, async (list) =>
    list === input
      ? {
          mainboard: [],
          sideboard: [],
          commandZone: [],
          errors: ['Card not found: Unlisted Example'],
          partial: [
            { ...main, section: 'main', resolved: true, sourceLine: 0 },
            { ...side, section: 'main', resolved: true, sourceLine: 2 },
            {
              name: 'Unlisted Example',
              quantity: 1,
              section: 'main',
              resolved: false,
              sourceLine: 3,
            },
          ],
        }
      : {
          mainboard: list === known ? [main] : [main, side],
          sideboard: list === known ? [side] : [],
          commandZone: [],
          errors: [],
        },
  )
  expect(read.deck.cards).toMatchObject([main, { name: 'Unlisted Example', quantity: 1 }])
  expect(read.deck.sideboard).toMatchObject([side])
  expect(read.leftOut).toBe(1)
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
