import type { LegalAction } from '@engine/state/gre-view-types'

export function actionLabelWithFace(
  { label, cardName }: Pick<LegalAction, 'label' | 'cardName'>,
  faceName: string,
): string {
  return cardName ? label.replace(cardName, () => faceName) : `${faceName} · ${label}`
}

/**
 * The cost to show after an action's label: none when the label already states that cost, as a
 * keyword ability such as "Equip {3}" does. A cost that is only part of the one in the label (a
 * reduced {G} against a printed {2}{G}) is a different cost and is still shown. Costs only the
 * label carries (Equip—Pay 2 life) stay in the label.
 */
export function actionCostSuffix(action: Pick<LegalAction, 'label' | 'manaCost'>): string {
  const cost = action.manaCost?.trim()
  if (!cost) {
    return ''
  }
  const label = action.label.toUpperCase()
  const needle = cost.toUpperCase()
  for (let at = label.indexOf(needle); at !== -1; at = label.indexOf(needle, at + 1)) {
    // The whole run of symbols, not a slice of a longer one.
    if (label[at - 1] !== '}' && label[at + needle.length] !== '{') {
      return ''
    }
  }
  return cost
}
