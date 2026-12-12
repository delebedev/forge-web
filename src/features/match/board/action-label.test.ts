import { expect, test } from 'bun:test'
import { actionCostSuffix } from './action-label'

test('an action states its cost once', () => {
  expect(actionCostSuffix({ label: 'Wizard’s Staff — Equip {3}', manaCost: '{3}' })).toBe('')
  expect(actionCostSuffix({ label: 'Cast Shock', manaCost: '{R}' })).toBe('{R}')
  expect(actionCostSuffix({ label: 'Equip—Pay 2 life', manaCost: '' })).toBe('')
  expect(actionCostSuffix({ label: 'Activate {t}: Add {G}', manaCost: '{T}' })).toBe('')
})
