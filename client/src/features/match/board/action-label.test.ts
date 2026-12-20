import { expect, test } from 'bun:test'
import { actionCostSuffix } from './action-label'

test('an action states its cost once', () => {
  expect(actionCostSuffix({ label: 'Wizard’s Staff — Equip {3}', manaCost: '{3}' })).toBe('')
  expect(actionCostSuffix({ label: 'Cast Shock', manaCost: '{R}' })).toBe('{R}')
  expect(actionCostSuffix({ label: 'Equip—Pay 2 life', manaCost: '' })).toBe('')
  expect(actionCostSuffix({ label: 'Activate {t}: Add {G}', manaCost: '{T}' })).toBe('')
})

test('a cost that differs from the one in the label is still shown', () => {
  expect(actionCostSuffix({ label: 'Cast Elvish Scout {2}{G}', manaCost: '{G}' })).toBe('{G}')
  expect(actionCostSuffix({ label: 'Cast Elvish Scout {G}{G}', manaCost: '{G}' })).toBe('{G}')
  expect(actionCostSuffix({ label: 'Cycling {2}{G}', manaCost: '{2}{G}' })).toBe('')
})
