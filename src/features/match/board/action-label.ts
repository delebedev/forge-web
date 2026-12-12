import type { LegalAction } from '@engine/state/gre-view-types'

/**
 * The cost to show after an action's label: none when the label already states it, as a
 * keyword ability such as "Equip {3}" does. Costs only the label carries (Equip—Pay 2 life)
 * stay in the label.
 */
export function actionCostSuffix(action: Pick<LegalAction, 'label' | 'manaCost'>): string {
  const cost = action.manaCost?.trim()
  return cost && !action.label.toUpperCase().includes(cost.toUpperCase()) ? cost : ''
}
