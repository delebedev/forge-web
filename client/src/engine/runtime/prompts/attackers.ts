import type { AttackersPromptView } from '@engine/state/gre-prompt-types'
import {
  attackCandidateView,
  attackOptionKey,
  damageRecipientIdentity,
} from '@engine/state/gre-candidates'
import type { GREToClientMessage } from '@engine/generated/gre'
import { objectIsPhasedOut } from '@engine/state/gre-tables'
import type { PromptContext, PromptFamily, PromptResponse } from './family'

/** `DeclareAttackersReq` carries no prompt id; the key was always `0` and stays so. */
const ATTACKERS_CONTINUATION_KEY = '0'

export function attackersPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.declareAttackersReq
  if (!req) {
    return null
  }
  const rows = req.attackers ?? []
  const selected = new Set<string>()
  rows.forEach((row, index) => {
    if (row.selectedDamageRecipient) {
      selected.add(attackOptionKey(row.attackerInstanceId ?? 0, index, row.selectedDamageRecipient))
    }
  })
  const available = (id: number, context: PromptContext) => !objectIsPhasedOut(id, context.tables)
  const candidates = (context: PromptContext) =>
    rows.flatMap((row, index) => {
      const recipients = [...(row.legalDamageRecipients ?? [])]
      const current = row.selectedDamageRecipient
      if (
        current &&
        !recipients.some(
          (recipient) => damageRecipientIdentity(recipient) === damageRecipientIdentity(current),
        )
      ) {
        recipients.push(current)
      }
      return recipients.flatMap((recipient) => {
        const candidate = attackCandidateView(
          row,
          index,
          recipient,
          context.viewerSeatId,
          selected,
          context.tables,
          context.cardMeta,
        )
        return candidate ? [candidate] : []
      })
    })
  const legal = (context: PromptContext) =>
    req.canSubmitAttackers === true &&
    !candidates(context).some(
      (candidate) =>
        candidate.selected &&
        (!available(candidate.attackerInstanceId, context) ||
          !available(candidate.damageRecipient.planeswalkerInstanceId ?? 0, context)),
    )
  const completion = (context: PromptContext): PromptResponse | null =>
    legal(context) ? { type: 'SubmitAttackersReq', payload: {} } : null
  return {
    kind: 'attackers',
    continuation: { key: ATTACKERS_CONTINUATION_KEY, automaticResponse: () => null },
    project(context, interactionKey) {
      const view: AttackersPromptView = {
        kind: 'attackers',
        interactionKey,
        message: context.waitingFor ? 'Confirming attackers…' : 'Declare attackers',
        attackers: candidates(context).filter(
          (candidate) =>
            available(candidate.attackerInstanceId, context) &&
            available(candidate.damageRecipient.planeswalkerInstanceId ?? 0, context),
        ),
        canSubmit: legal(context),
      }
      return { ...view, instruction: attackersInstruction({ ...view, waiting: context.waiting }) }
    },
    bind(view, scope) {
      if (view.kind !== 'attackers') {
        return null
      }
      return {
        kind: 'attackers',
        view,
        controls: scope && {
          choose: (candidate) =>
            scope.continue(() => {
              // A pile and a cleared declaration are each one reversible edit.
              // Resolve every descriptor again against this exact prompt.
              const changes = Array.isArray(candidate) ? candidate : [candidate]
              if (
                !changes.length ||
                new Set(changes.map((c) => c.attackerInstanceId)).size !== changes.length
              ) {
                return null
              }
              const context = scope.context()
              const offers = candidates(context)
              const selectedAttackers = []
              for (const change of changes) {
                const offered = offers.find(
                  (item) =>
                    item.optionIndex === change.optionIndex &&
                    item.attackerInstanceId === change.attackerInstanceId &&
                    item.damageRecipientKey === change.damageRecipientKey,
                )
                if (
                  !offered ||
                  !available(offered.attackerInstanceId, context) ||
                  !available(offered.damageRecipient.planeswalkerInstanceId ?? 0, context)
                ) {
                  return null
                }
                const { selectedDamageRecipient: _selected, ...descriptor } =
                  rows[offered.optionIndex]!
                selectedAttackers.push(
                  offered.selected
                    ? descriptor
                    : { ...descriptor, selectedDamageRecipient: offered.damageRecipient },
                )
              }
              return {
                type: 'DeclareAttackersResp_097b',
                payload: { declareAttackersResp: { selectedAttackers } },
              }
            }, 'request'),
          all: () =>
            scope.continue(
              () =>
                candidates(scope.context()).length > 0 &&
                candidates(scope.context()).every(
                  (candidate) =>
                    available(candidate.attackerInstanceId, scope.context()) &&
                    available(
                      candidate.damageRecipient.planeswalkerInstanceId ?? 0,
                      scope.context(),
                    ),
                )
                  ? {
                      type: 'DeclareAttackersResp_097b',
                      payload: { declareAttackersResp: { autoDeclare: true } },
                    }
                  : null,
              'request',
            ),
          submit: () => scope.continue(() => completion(scope.context()), 'confirmation'),
        },
      }
    },
  }
}

export function attackersInstruction(prompt: AttackersPromptView): string {
  if (prompt.waiting) {
    return 'Waiting for the game to confirm your attackers.'
  }
  const selected = (prompt.attackers ?? []).filter((attacker) => attacker.selected).length
  return `${selected} ${selected === 1 ? 'attacker' : 'attackers'} selected. Choose attackers, then submit.`
}
