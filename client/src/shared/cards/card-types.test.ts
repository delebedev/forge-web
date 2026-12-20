import { expect, test } from 'bun:test'
import { cardTypesLabel } from './card-types'

test('names every card type a permanent has, in type-line order', () => {
  expect(cardTypesLabel('Land Creature — Forest Dryad', 'CARD')).toBe('LAND CREATURE')
  expect(cardTypesLabel('Artifact Creature — Vehicle', 'CARD')).toBe('ARTIFACT CREATURE')
  expect(cardTypesLabel('Legendary Enchantment Creature — God', 'CARD')).toBe(
    'ENCHANTMENT CREATURE',
  )
  expect(cardTypesLabel('Basic Land — Forest', 'CARD')).toBe('LAND')
  expect(cardTypesLabel('Creature — Human-Werewolf', 'CARD')).toBe('CREATURE')
  expect(cardTypesLabel('Emblem', 'SPELL')).toBe('SPELL')
  expect(cardTypesLabel(undefined, 'CARD')).toBe('CARD')
})
