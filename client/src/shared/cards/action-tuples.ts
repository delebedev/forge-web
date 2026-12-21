import type { LegalAction } from '@engine/state/gre-view-types'

// Each tuple belongs to one offer, including its cost and ability variants.
export function actionTuples(actions?: readonly LegalAction[]) {
  return (
    actions
      ?.flatMap((action) => [
        `${action.actionType}:${Number(action.hasAlternativeCost)}`,
        ...(action.alternativeKeyword
          ? [
              `${action.actionType}:keyword:${action.alternativeKeyword}`,
              ...(action.abilityGrpId
                ? [
                    `${action.actionType}:keyword:${action.alternativeKeyword}:${action.abilityGrpId}`,
                  ]
                : []),
            ]
          : []),
        ...(action.abilityGrpId
          ? [
              `${action.actionType}:ability:${action.abilityGrpId}`,
              `${action.actionType}:${Number(action.hasAlternativeCost)}:${action.abilityGrpId}`,
            ]
          : []),
      ])
      .join(' ') || undefined
  )
}
