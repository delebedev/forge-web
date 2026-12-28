import type { ReplacementPromptView } from '@engine/state/gre-prompt-types'
/**
 * Required ordinary choices resolve an interaction-local ID to its complete
 * offered descriptor. Optional or object-selection shapes remain visible but
 * cannot be answered here. Metadata changes presentation, never response identity.
 */
import {
  SelectReplacementsType,
  type GREToClientMessage,
  type ReplacementEffect,
} from '@engine/generated/gre'
import { objectLabel, presentationGrpId } from '@engine/state/gre-tables'
import type { FamilyRequest } from './family'

export function replacementPrompt(message: GREToClientMessage): FamilyRequest {
  const req = message.selectReplacementReq
  if (!req) {
    return null
  }
  const replacements: ReplacementEffect[] = req.replacements ?? []
  const ids = replacements.map((row) => row.replacementEffectId ?? 0)
  const supported =
    replacements.length > 0 &&
    !req.isOptional &&
    (req.replacementsType ?? 0) === SelectReplacementsType.None &&
    (req.gameObjectSelections ?? []).length === 0 &&
    ids.every((id) => Number.isInteger(id) && id > 0) &&
    new Set(ids).size === ids.length &&
    replacements.every((row) =>
      [row.objectInstance, row.uniqueAbilityId, row.abilityGrpId, row.affectedObject].every(
        (id) => Number.isInteger(id ?? 0) && (id ?? 0) > 0,
      ),
    )
  if (!supported) {
    return {
      kind: 'unsupported',
      message: 'This replacement choice is not supported yet.',
      diagnostic: 'SelectReplacementReq: unsupported shape',
    }
  }
  return {
    kind: 'replacement',
    project(context, interactionKey) {
      const { tables, cardMeta } = context

      const view: ReplacementPromptView = {
        kind: 'replacement',
        interactionKey,
        message: 'SelectReplacementReq',
        replacementCandidates: replacements.map((row) => {
          const sourceInstanceId = row.objectInstance ?? 0
          const source = tables.objects.get(sourceInstanceId)
          const name = objectLabel(sourceInstanceId, tables, cardMeta, 'Replacement effect')
          return {
            replacementEffectId: row.replacementEffectId ?? 0,
            sourceInstanceId,
            name,
            detail:
              cardMeta.get(presentationGrpId(source, tables))?.abilities?.[row.abilityGrpId ?? 0]
                ?.text ?? `Apply ${name}'s replacement effect first.`,
          }
        }),
      }
      return {
        ...view,
        instruction: replacementInstruction({ ...view, waiting: context.waiting }),
      }
    },
    bind(view, scope) {
      if (view.kind !== 'replacement') {
        return null
      }
      return {
        kind: 'replacement',
        view,
        controls: scope && {
          choose: (id) =>
            scope.submit(() => {
              const replacement = replacements.find((row) => row.replacementEffectId === id)
              return replacement
                ? {
                    type: 'SelectReplacementResp_097b',
                    payload: { selectReplacementResp: { replacement } },
                  }
                : null
            }),
        },
      }
    },
  }
}

export function replacementInstruction(prompt: ReplacementPromptView): string {
  return prompt.waiting
    ? 'Waiting for the game to apply your choice.'
    : 'Choose which replacement effect applies first.'
}
