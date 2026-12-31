import { afterEach, expect, spyOn, test } from 'bun:test'
import * as browserRelease from '@engine/worker/browser-release'
import {
  installCardNamesForTest,
  loadCardNames,
  namesOfCards,
  suggestCardNames,
} from './card-names'

const CARDS = [
  {
    name: 'Fire // Ice',
    linkedFaces: [{ name: 'Fire' }, { name: 'Ice' }],
    searchNames: ['Fire', 'Ice'],
  },
  {
    name: 'Bonecrusher Giant',
    linkedFaces: [{ name: 'Stomp' }],
    searchNames: ['Stomp', 'Bonecrusher Giant // Stomp'],
  },
  { name: 'Lim-Dûl the Necromancer' },
  { name: 'Zilortha, Strength Incarnate', searchNames: ['Godzilla, King of the Monsters'] },
  { name: 'Lightning Bolt' },
  { name: 'Boltwing Marauder' },
  { name: 'Firebolt' },
  { name: 'Wasteland' },
  { name: 'Waste Land' },
  { name: 'A-Symmetry Sage' },
  { name: 'Symmetry Sage' },
]
const names = namesOfCards(CARDS)
const suggest = (query: string, seen?: Set<string>) => suggestCardNames(names, query, seen)

afterEach(() => installCardNamesForTest(null))

test('offers each face by its own name, the only form Forge accepts', () => {
  expect(suggest('ice')).toEqual(['Ice'])
  expect(suggest('stomp')).toEqual(['Stomp'])
  expect(suggest('bonecrusher')).toEqual(['Bonecrusher Giant'])
  expect(names.filter(({ name }) => name.includes('//'))).toEqual([])
})

test('ignores capitals, accents and punctuation, and finds a card by another printed name', () => {
  expect(suggest('LIM DUL')).toEqual(['Lim-Dûl the Necromancer'])
  expect(suggest('godzilla')).toEqual(['Zilortha, Strength Incarnate'])
  expect(suggest('symmetry')).toEqual(['Symmetry Sage'])
})

test("finds a back face by that face's other printed name", () => {
  const hauken = namesOfCards([
    {
      name: 'Jacob Hauken, Inspector',
      linkedFaces: [{ name: "Hauken's Insight" }],
      searchNames: [
        "Hauken's Insight",
        "Jacob Hauken, Inspector // Hauken's Insight",
        'Jonathan Harker',
        "Harker's Obsessive Inquiry",
        "Jonathan Harker // Harker's Obsessive Inquiry",
      ],
    },
  ])
  expect(suggestCardNames(hauken, 'harkers obsessive')).toEqual(["Hauken's Insight"])
  expect(suggestCardNames(hauken, 'jonathan harker')).toEqual(['Jacob Hauken, Inspector'])
})

test('keeps a single name that has slashes in it', () => {
  const spider = namesOfCards([{ name: 'SP//dr, Piloted by Peni' }])
  expect(suggestCardNames(spider, 'spdr')).toEqual(['SP//dr, Piloted by Peni'])
})

test('puts the typed name first, then names seen in the game, then names that start with it', () => {
  expect(suggest('fire')).toEqual(['Fire', 'Firebolt'])
  expect(suggest('bolt')).toEqual(['Boltwing Marauder', 'Firebolt', 'Lightning Bolt'])
  expect(suggest('bolt', new Set(['Lightning Bolt']))[0]).toBe('Lightning Bolt')
  expect(suggest('wasteland')).toEqual(['Wasteland', 'Waste Land'])
  expect(suggest('waste land')).toEqual(['Waste Land', 'Wasteland'])
})

test('ranks a card found by another printed name below the names that start with the search', () => {
  const alternate = namesOfCards([
    { name: 'Isshin, Two Heavens as One', searchNames: ['Lightning, Lone Commando'] },
    { name: 'Lightning Bolt' },
  ])
  expect(suggestCardNames(alternate, 'light')).toEqual([
    'Lightning Bolt',
    'Isshin, Two Heavens as One',
  ])
})

test('offers nothing for an empty search and stops at the limit', () => {
  expect(suggest(' - ')).toEqual([])
  expect(suggestCardNames(names, 'i', undefined, 3)).toHaveLength(3)
})

test('reads the names once, and again after a failed read', async () => {
  const bytes = spyOn(browserRelease, 'releaseAssetBytes').mockRejectedValue(new Error('404'))
  try {
    expect(await loadCardNames().catch((error: Error) => error.message)).toBe('404')
    bytes.mockResolvedValue(new TextEncoder().encode(JSON.stringify({ cards: CARDS })))
    expect(await loadCardNames()).toEqual(names)
    await loadCardNames()
    expect(bytes).toHaveBeenCalledTimes(2)
  } finally {
    bytes.mockRestore()
  }
})
