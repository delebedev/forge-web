import { expect, test } from 'bun:test'
import type { DraftCard } from '@shared/api/contracts'
import { testCardIndex } from './card-index-test-fixtures'
import { canPair, commanderColors } from './commander'

const card = (
  name: string,
  rulesText: string,
  typeLine = 'Legendary Creature — Human',
): DraftCard => ({
  grpId: null,
  name,
  manaCost: null,
  typeLine,
  rulesText,
  rarity: null,
  colors: [],
  setCode: null,
  collectorNumber: null,
})

test('partners pair with their own kind only', () => {
  const thrasios = card('Thrasios', '{4}: Scry 1.\nPartner (You can have two commanders.)')
  const tymna = card('Tymna', 'Lifelink\nPartner')
  const friend = card('Cecily', 'Friends forever (You can have two commanders.)')
  const survivor = card('Ellie', 'Partner—Survivors')
  const plain = card('Vorinclex', 'Trample')
  expect(canPair(thrasios, tymna)).toBe(true)
  expect(canPair(thrasios, plain)).toBe(false)
  expect(canPair(plain, plain)).toBe(false)
  expect(canPair(thrasios, friend)).toBe(false)
  expect(canPair(thrasios, survivor)).toBe(false)
  expect(canPair(thrasios, thrasios)).toBe(false)
})

test('a named partner, a Background and the Doctor pair both ways', () => {
  const pir = card('Pir', 'Partner with Toothy, Imaginary Friend (When this enters, ...)')
  const toothy = card('Toothy, Imaginary Friend', 'Partner with Pir')
  const pairs: [DraftCard, DraftCard][] = [
    [pir, toothy],
    [
      card('Wilson', 'Choose a Background'),
      card('Cloakwood Hermit', '', 'Legendary Enchantment — Background'),
    ],
    [
      card('Clara', 'Doctor’s companion'),
      card('The Tenth Doctor', '', 'Legendary Creature — Time Lord Doctor'),
    ],
  ]
  for (const [one, two] of pairs) {
    expect(canPair(one, two)).toBe(true)
    expect(canPair(two, one)).toBe(true)
  }
  expect(canPair(pir, card('Tymna', 'Partner'))).toBe(false)
})

const index = testCardIndex(
  [
    { grpId: 1, name: 'Ajani', canBeCommander: true },
    { grpId: 2, name: 'Isamaru', canBeCommander: true },
    { grpId: 3, name: 'Kozilek', canBeCommander: true },
    { grpId: 4, name: 'Daxiver', canBeCommander: true },
    { grpId: 5, name: 'Clara', canBeCommander: true },
    { grpId: 6, name: 'Swamp' },
    { grpId: 7, name: 'Lifelinker' },
  ],
  [],
  {},
  // Ajani is red and white, though his red is only a color indicator on the back face.
  { colorIdentity: '910a344', offIdentity: { 2: [5], 3: [5, 1] }, openIdentity: [4] },
)
const colors = (...names: string[]) => {
  const found = commanderColors(
    names.map((name) => ({ name })),
    index,
  )
  return found && [[...found.identity].join(''), [...found.also]]
}

test('commanders allow their colors together and the cards on either one’s list', () => {
  expect(colors('Ajani')).toEqual(['WR', []])
  expect(colors('Isamaru')).toEqual(['W', []])
  expect(colors('Kozilek')).toEqual(['', ['Swamp']])
  expect(colors('Ajani', 'Daxiver')).toEqual(['WRU', ['Swamp', 'Lifelinker']])
})

test('a lone commander brings the cards that can join it, and two bring none', () => {
  const pairs = testCardIndex(
    [
      { grpId: 1, name: 'Thrasios', canBeCommander: true, rulesText: 'Partner' },
      { grpId: 2, name: 'Tymna', canBeCommander: true, rulesText: 'Partner' },
      { grpId: 3, name: 'Token Partner', rulesText: 'Partner' },
      { grpId: 4, name: 'Krenko', canBeCommander: true },
    ],
    [],
    {},
    { colorIdentity: 'i541', offIdentity: {}, openIdentity: [] },
  )
  const partners = (...names: string[]) => [
    ...commanderColors(
      names.map((name) => ({ name })),
      pairs,
    )!.partners,
  ]
  expect(partners('Thrasios')).toEqual(['Tymna'])
  expect(partners('Thrasios', 'Tymna')).toEqual([])
  expect(partners('Krenko')).toEqual([])
})

test('nothing narrows by color without a commander or while its colors are not known', () => {
  expect(colors()).toBeNull()
  expect(colors('Clara')).toBeNull()
  expect(colors('Ajani', 'Clara')).toBeNull()
  expect(colors('A name no card has')).toBeNull()
  expect(commanderColors([{ name: 'Ajani' }], null)).toBeNull()
  const older = testCardIndex([{ grpId: 1, name: 'Ajani', canBeCommander: true }])
  expect(commanderColors([{ name: 'Ajani' }], older)).toBeNull()
})
