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

test('the only card that can lead is the commander, and the first line settles two', async () => {
  const one = await readList('98 Forest\n1 Vorinclex', undefined, engine)
  expect(one.deck.commandZone.map((card) => card.name)).toEqual(['Vorinclex'])
  const first = await readList('1 Thrasios\n1 Vorinclex\n98 Forest', undefined, engine)
  expect(first.deck.commandZone.map((card) => card.name)).toEqual(['Thrasios'])
  const none = await readList('98 Forest\n1 Thrasios\n1 Vorinclex', undefined, engine)
  expect(none.deck.commandZone).toEqual([])
})
