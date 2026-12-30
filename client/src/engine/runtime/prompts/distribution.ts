import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import { playerLabel } from '@engine/state/gre-constants'
/**
 * Owns amounts over the intersection of offered and selected target IDs.
 * Each target starts at its minimum, and a lone target at the minimum total, so a
 * split with one legal answer opens at it; edits respect that minimum and the total
 * ceiling. Submission rechecks all amounts and total bounds under FamilyScope.
 * Viewer identity affects labels only; transport and lifetime remain outside.
 */
import type { DistributionPromptView } from '@engine/state/gre-prompt-types'
import type { GREToClientMessage } from '@engine/generated/gre'
import { distributedUnit } from '@engine/state/ability-text'
import { objectLabel } from '@engine/state/gre-tables'
import type { PromptContext, PromptFamily } from './family'
import { promptAbilityText } from './targeting'

// Without the source ability's text, the request's prompt says what is divided.
// Divided prevention reuses the damage prompt; the counter prompt does not name a kind.
const DISTRIBUTION_UNITS: Record<number, string> = {
  [PROMPT_IDS.DISTRIBUTE_DAMAGE]: 'damage',
  [PROMPT_IDS.DISTRIBUTE_COUNTERS]: 'counters',
}

export function distributionPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.distributionReq
  if (!req) {
    return null
  }
  const selected = new Set(req.validSelectedTargetIds ?? [])
  const ids = (req.targetIds ?? []).filter(
    (id) => Number.isInteger(id) && id > 0 && selected.has(id),
  )
  const sourceId = req.sourceId ?? 0
  const minimum = Math.max(0, req.minPerTarget ?? 0)
  const minTotal = Math.max(0, req.minAmount ?? 0)
  const maxTotal = Math.max(minTotal, req.maxAmount ?? 0)
  const start = ids.length === 1 ? Math.max(minimum, minTotal) : minimum
  const amounts = new Map(ids.map((id) => [id, start]))
  const total = () => Array.from(amounts.values()).reduce((sum, amount) => sum + amount, 0)
  const valid = () =>
    Number.isInteger(minimum) &&
    Number.isInteger(minTotal) &&
    Number.isInteger(maxTotal) &&
    Array.from(amounts.values()).every((amount) => Number.isInteger(amount) && amount >= minimum) &&
    total() >= minTotal &&
    total() <= maxTotal

  function project(context: PromptContext, interactionKey: number): DistributionPromptView {
    const unit =
      distributedUnit(promptAbilityText(context, sourceId)) ??
      DISTRIBUTION_UNITS[message.prompt?.promptId ?? 0]
    const view: DistributionPromptView = {
      kind: 'distribution',
      interactionKey,
      message: unit ? 'Distribute ' + unit : 'Distribute the amount',
      ...(unit && { unit }),
      distributionCandidates: Array.from(amounts, ([instanceId, amount]) => {
        const grpId = context.tables.objects.get(instanceId)?.grpId ?? 0
        const isPlayer = context.tables.players.has(instanceId)
        return {
          instanceId,
          ...(isPlayer ? { isPlayer } : {}),
          grpId,
          name: isPlayer
            ? playerLabel(instanceId, context.viewerSeatId, context.tables.players.size)
            : objectLabel(instanceId, context.tables, context.cardMeta, 'Target'),
          amount,
          minAmount: minimum,
        }
      }),
      minSelect: minTotal,
      maxSelect: maxTotal,
      canSubmit: valid(),
    }
    return {
      ...view,
      instruction: distributionInstruction({ ...view, waiting: context.waiting }),
    }
  }
  return {
    kind: 'distribution',
    project,
    bind(view, scope) {
      if (view.kind !== 'distribution') {
        return null
      }
      return {
        kind: 'distribution',
        view,
        controls: scope && {
          adjust: (id, delta) =>
            scope.edit(() => {
              const current = amounts.get(id)
              if (current == null || !Number.isInteger(delta) || delta === 0) {
                return false
              }
              const next = current + delta
              if (!Number.isInteger(next) || next < minimum || total() + delta > maxTotal) {
                return false
              }
              amounts.set(id, next)
              return true
            }),
          submit: () =>
            scope.submit(() =>
              valid()
                ? {
                    type: 'DistributionResp_097b',
                    payload: {
                      distributionResp: {
                        distributions: Array.from(amounts, ([instanceId, amount]) => ({
                          instanceId,
                          amount,
                        })),
                      },
                    },
                  }
                : null,
            ),
        },
      }
    },
  }
}

export function distributionInstruction(prompt: DistributionPromptView): string {
  if (prompt.waiting) {
    return 'Waiting for the game to confirm your distribution.'
  }
  const total = prompt.distributionCandidates.reduce((sum, candidate) => sum + candidate.amount, 0)
  const unit = prompt.unit ? ' ' + prompt.unit : ''
  return `${total}${unit} assigned. Assign ${prompt.minSelect === prompt.maxSelect ? prompt.maxSelect : `${prompt.minSelect}–${prompt.maxSelect}`}${unit} total, then submit.`
}
