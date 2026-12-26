import { expect, test } from 'bun:test'
import { columnsFor, deckPiles, pileColumns } from './deck-piles'

const card = (name: string, manaCost: string | null, typeLine: string) => ({
  name,
  manaCost,
  typeLine,
  quantity: 1,
  grpId: null,
  colors: [],
  rarity: null,
  setCode: null,
  collectorNumber: null,
})
const cards = [
  card('Forest', null, 'Basic Land — Forest'),
  card('Elves', '{G}', 'Creature — Elf'),
  card('Ornithopter', '{0}', 'Artifact Creature — Thopter'),
  card('Growth', '{G}', 'Instant'),
  card('Ring', '{1}', 'Artifact'),
  card('Titan', '{4}{G}{G}', 'Creature — Giant'),
  card('Behemoth', '{5}{G}{G}{G}', 'Creature — Beast'),
  card('Aura', '{1}{G}', 'Enchantment — Aura'),
]
const layout = (sort: 'mana' | 'type', columns: number) =>
  deckPiles(cards, sort, columns).map(
    (pile) => `${pile.label}: ${pile.cards.map((one) => one.name).join(', ')}`,
  )

test('six columns on a tablet and seven on a desktop', () => {
  expect(columnsFor(1180).columns).toBe(6)
  expect(columnsFor(1440).columns).toBe(7)
  expect(columnsFor(390).columns).toBe(2)
})

test('one pile for each mana value, the dearest together and lands apart', () => {
  expect(layout('mana', 7)).toEqual([
    '0–1: Ornithopter, Elves, Growth, Ring',
    '2: Aura',
    '3: ',
    '4: ',
    '5: ',
    '6+: Titan, Behemoth',
    'Lands: Forest',
  ])
  // With one column less the last two piles become one.
  expect(layout('mana', 6).slice(3)).toEqual(['4: ', '5+: Titan, Behemoth', 'Lands: Forest'])
})

test('by type, a land or a creature that is also an artifact is filed once', () => {
  expect(layout('type', 7)).toEqual([
    'Creatures: Ornithopter, Elves, Titan, Behemoth',
    'Spells: Growth',
    'Artifacts: Ring',
    'Other: Aura',
    'Lands: Forest',
  ])
})

test('every pile starts a column while there are columns, then goes under the shortest', () => {
  const piles = deckPiles(cards, 'mana', 7)
  expect(pileColumns(piles, 7)).toEqual([0, 1, 2, 3, 4, 5, 6])
  expect(pileColumns(piles, 6)).toEqual([0, 1, 2, 3, 4, 5, 2])
})
