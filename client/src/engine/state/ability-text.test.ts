import { expect, test } from 'bun:test'
import { abilityLead, distributedUnit, stackAbilityRules } from './ability-text'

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

test('an ability names what it distributes in its own text', () => {
  for (const [text, unit] of [
    [
      'At the beginning of each end step, if you gained life this turn, distribute up to that many +1/+1 counters among any number of other target creatures.',
      '+1/+1 counters',
    ],
    ['Distribute two -1/-1 counters among one or two target creatures.', '-1/-1 counters'],
    [
      'When this enters, distribute three stun counters among any number of target creatures.',
      'stun counters',
    ],
    ['It deals 4 damage divided as you choose among any number of targets.', 'damage'],
    ['Put a +1/+1 counter on target creature.', undefined],
    ['Draw a card. Distribute is not a word here.', undefined],
  ] as const) {
    expect(distributedUnit(text)).toBe(unit)
  }
})
