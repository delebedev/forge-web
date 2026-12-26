import { expect, test } from 'bun:test'
import type { DraftCard } from '@shared/api/contracts'
import { canPair, colorIdentity } from './commander'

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

test('color identity counts costs, rules symbols and land types, not reminder text', () => {
  expect(
    colorIdentity({
      manaCost: '{2}{W}',
      typeLine: 'Creature',
      rulesText: '{B}: Gain flying.\nExtort (You may pay {R}.)',
    }),
  ).toEqual(['W', 'B'])
  expect(
    colorIdentity({ manaCost: null, typeLine: 'Land — Island Mountain', rulesText: '' }),
  ).toEqual(['U', 'R'])
})
