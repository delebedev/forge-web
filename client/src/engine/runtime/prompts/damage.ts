import { playerSeatIds } from '@engine/state/gre-constants'
import type { DamagePromptView } from '@engine/state/gre-prompt-types'
import { damageAssignerCandidateView, damageAssignmentKey } from '@engine/state/gre-candidates'
import type { DamageAssigner, DamageAssignment, GREToClientMessage } from '@engine/generated/gre'
import type { PromptContext, PromptFamily } from './family'

export function damagePrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.assignDamageReq
  if (!req) {
    return null
  }
  const rows = req.damageAssigners ?? []
  const slots = (row: DamageAssigner) => row.assignments ?? []
  const draft = new Map<string, number>()
  for (const row of rows) {
    for (const slot of slots(row)) {
      draft.set(
        damageAssignmentKey(row.instanceId ?? 0, slot.instanceId ?? 0),
        slot.assignedDamage ?? 0,
      )
    }
  }
  // Declining to assign as though unblocked shows the division; the request stays the same.
  let keptBlockers = false
  const asksIgnoreBlockers = () => !keptBlockers && rows.some((row) => row.canIgnoreBlockers)
  const amount = (row: DamageAssigner, slot: DamageAssignment) =>
    draft.get(damageAssignmentKey(row.instanceId ?? 0, slot.instanceId ?? 0)) ?? 0
  const valid = ({ tables }: PromptContext) => {
    const seats = playerSeatIds(tables.players.keys())
    return (
      rows.length > 0 &&
      rows.every((row) => {
        const assignments = slots(row)
        const isDefender = (slot: DamageAssignment) => seats.has(slot.instanceId ?? 0)
        const damagesDefender = assignments.some(
          (slot) => isDefender(slot) && amount(row, slot) > 0,
        )
        return (
          (row.instanceId ?? 0) > 0 &&
          assignments.length > 0 &&
          assignments.reduce((total, slot) => total + amount(row, slot), 0) ===
            (row.totalDamage ?? 0) &&
          assignments.every((slot) => {
            const assigned = amount(row, slot)
            const maximum = slot.maxDamage ?? 0
            return (
              (slot.instanceId ?? 0) > 0 &&
              assigned >= 0 &&
              (maximum <= 0 || assigned <= maximum) &&
              (!damagesDefender || isDefender(slot) || assigned >= (slot.minDamage ?? 0))
            )
          })
        )
      })
    )
  }
  const response = (damage: (row: DamageAssigner, slot: DamageAssignment) => number) => ({
    type: 'AssignDamageResp_097b' as const,
    payload: {
      assignDamageResp: {
        assigners: rows.map((row) => ({
          instanceId: row.instanceId ?? 0,
          ...(row.canIgnoreBlockers
            ? { totalDamage: row.totalDamage ?? 0, canIgnoreBlockers: true }
            : {}),
          assignments: slots(row).map((slot) => ({
            instanceId: slot.instanceId ?? 0,
            assignedDamage: damage(row, slot),
          })),
        })),
      },
    },
  })
  return {
    kind: 'assignDamage',
    project(context, interactionKey) {
      const { tables, cardMeta, viewerSeatId } = context

      const view: DamagePromptView = {
        kind: 'assignDamage',
        interactionKey,
        message: 'AssignDamageReq',
        canSubmit: !asksIgnoreBlockers() && valid(context),
        asksIgnoreBlockers: asksIgnoreBlockers(),
        damageAssigners: rows
          .map((row) =>
            damageAssignerCandidateView(row, draft, tables, cardMeta, viewerSeatId, interactionKey),
          )
          .filter((row) => row != null),
      }
      return { ...view, instruction: damageInstruction({ ...view, waiting: context.waiting }) }
    },
    bind(view, scope) {
      if (view.kind !== 'assignDamage') {
        return null
      }
      return {
        kind: 'assignDamage',
        view,
        controls: scope && {
          adjust: (assigner, assignment, delta) =>
            scope.edit(() => {
              const row = rows.find((row) => (row.instanceId ?? 0) === assigner.instanceId)
              const slot =
                row && slots(row).find((slot) => (slot.instanceId ?? 0) === assignment.instanceId)
              if (
                assigner.interactionKey !== view.interactionKey ||
                assignment.interactionKey !== view.interactionKey ||
                !row ||
                !slot ||
                !Number.isSafeInteger(delta)
              ) {
                return false
              }
              const maximum =
                (slot.maxDamage ?? 0) > 0 ? (slot.maxDamage ?? 0) : (row.totalDamage ?? 0)
              const next = Math.max(0, Math.min(maximum, amount(row, slot) + delta))
              if (next === amount(row, slot)) {
                return false
              }
              draft.set(damageAssignmentKey(assigner.instanceId, assignment.instanceId), next)
              return true
            }),
          submit: () =>
            scope.submit(() =>
              !asksIgnoreBlockers() && valid(scope.context()) ? response(amount) : null,
            ),
          // The last slot is what the attacker attacks; it takes all of the damage.
          ignoreBlockers: () =>
            scope.submit(() =>
              asksIgnoreBlockers()
                ? response((row, slot) => (slot === slots(row).at(-1) ? (row.totalDamage ?? 0) : 0))
                : null,
            ),
          keepBlockers: () => {
            if (!asksIgnoreBlockers()) {
              return Promise.resolve(false)
            }
            // With no blockers left, no assigns no damage.
            if (rows.every((row) => slots(row).length === 1)) {
              return scope.submit(() => (asksIgnoreBlockers() ? response(() => 0) : null))
            }
            const lone = rows.every(
              (row) => slots(row).length === 2 && amount(row, slots(row)[1]) === 0,
            )
            if (lone) {
              return scope.submit(() => (valid(scope.context()) ? response(amount) : null))
            }
            return Promise.resolve(scope.edit(() => (keptBlockers = true)))
          },
        },
      }
    },
  }
}

export function damageInstruction(prompt: DamagePromptView): string {
  if (prompt.asksIgnoreBlockers) {
    return 'Choose whether it assigns its combat damage as though it weren’t blocked.'
  }
  const assigners = prompt.damageAssigners ?? []
  const assigned = assigners.reduce((sum, assigner) => sum + assigner.assignedTotal, 0)
  const total = assigners.reduce((sum, assigner) => sum + assigner.totalDamage, 0)
  return `${assigned} of ${total} damage assigned. Assign all damage, then submit.`
}
