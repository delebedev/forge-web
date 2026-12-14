import { expect, test } from 'bun:test'
import { abilityLead, stackAbilityRules } from './ability-text'

test('the stack uses only the printed clause that introduces the catalog child modes', () => {
  const text = 'When this enters, ABILITY'
  const modes = [{ text: 'Scry 2.' }, { text: 'You gain 3 life.' }]
  const printed = [
    'When this enters, choose one —',
    '• Draw a card.',
    '• Discard a card.',
    'When this enters, choose up to one —',
    '• Scry 2.',
    '• You gain 3 life.',
  ].join('\n')
  expect(stackAbilityRules(text, modes, printed)).toBe(
    'When this enters, choose up to one —\n• Scry 2.\n• You gain 3 life.',
  )
  expect(stackAbilityRules(text, modes, null)).toBe(
    'When this enters\n• Scry 2.\n• You gain 3 life.',
  )
  expect(stackAbilityRules(text, [], printed)).toBe('When this enters')
})

test('a choice group uses its trigger clause and leaves ordinary ability text intact', () => {
  expect(abilityLead('When this dies, ABILITY')).toBe('When this dies')
  const ordinary = 'When this dies, create a Treasure token.'
  expect(abilityLead(ordinary)).toBe(ordinary)
  expect(stackAbilityRules(ordinary)).toBe(ordinary)
})

test('a nonmodal trigger keeps its own condition without modal metadata', () => {
  expect(stackAbilityRules('Whenever Hoarding Ogre attacks, ABILITY')).toBe(
    'Whenever Hoarding Ogre attacks',
  )
  expect(stackAbilityRules('ABILITY')).toBe('')
})
