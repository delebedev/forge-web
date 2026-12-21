import type { BlockersPromptView } from '@engine/state/gre-prompt-types'
import { blockCandidateView } from '@engine/state/gre-candidates'
import { BlockWarningType, type GREToClientMessage } from '@engine/generated/gre'
import { objectIsPhasedOut } from '@engine/state/gre-tables'
import type { PromptContext, PromptFamily, PromptResponse } from './family'

/** `DeclareBlockersReq` carries no prompt id; the key was always `0` and stays so. */
const BLOCKERS_CONTINUATION_KEY = '0'

export function blockersPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.declareBlockersReq
  if (!req) {
    return null
  }
  const rows = req.blockers ?? []
  const candidates = (context: PromptContext) =>
    rows.flatMap((row) => {
      const candidate = blockCandidateView(row, new Map(), context.tables, context.cardMeta)
      return candidate ? [candidate] : []
    })
  const insufficientBlockers = (req.blockWarnings ?? [])
    .filter((warning) => warning.type === BlockWarningType.InsufficientBlockers)
    .map((warning) => warning.instanceId ?? 0)
  const warningInstruction = (context: PromptContext) =>
    insufficientBlockers
      .map((id) => {
        const attacker = candidates(context)
          .flatMap((blocker) => blocker.attackers)
          .find((candidate) => candidate.attackerInstanceId === id)
        return `${attacker?.name ?? 'An attacking creature'} needs more blockers. Assign more creatures to it or remove its block.`
      })
      .join(' ')
  const available = (id: number, context: PromptContext) => !objectIsPhasedOut(id, context.tables)
  const legal = (context: PromptContext) =>
    insufficientBlockers.length === 0 &&
    !candidates(context).some((blocker) =>
      blocker.attackers.some(
        (attacker) =>
          attacker.selected &&
          (!available(blocker.blockerInstanceId, context) ||
            !available(attacker.attackerInstanceId, context)),
      ),
    )
  const completion = (context: PromptContext): PromptResponse | null =>
    legal(context) ? { type: 'SubmitBlockersReq', payload: {} } : null
  return {
    kind: 'blockers',
    continuation: { key: BLOCKERS_CONTINUATION_KEY, automaticResponse: () => null },
    project(context, interactionKey) {
      const offered = candidates(context)

      const view: BlockersPromptView = {
        kind: 'blockers',
        interactionKey,
        message: context.waitingFor
          ? 'Confirming blockers…'
          : `Declare blockers (${offered.filter((blocker) => blocker.attackers.some((attacker) => attacker.selected)).length} assigned)`,
        blockers: offered
          .filter((blocker) => available(blocker.blockerInstanceId, context))
          .map((blocker) => ({
            ...blocker,
            attackers: blocker.attackers.filter((attacker) =>
              available(attacker.attackerInstanceId, context),
            ),
          }))
          .filter((blocker) => blocker.attackers.length > 0),
        canSubmit: legal(context),
      }
      return {
        ...view,
        instruction:
          warningInstruction(context) || blockersInstruction({ ...view, waiting: context.waiting }),
      }
    },
    bind(view, scope) {
      if (view.kind !== 'blockers') {
        return null
      }
      return {
        kind: 'blockers',
        view,
        controls: scope && {
          choose: (candidate, attackerInstanceId) =>
            scope.continue(() => {
              const offered = candidates(scope.context()).find(
                (blocker) => blocker.blockerInstanceId === candidate.blockerInstanceId,
              )
              const attacker = offered?.attackers.find(
                (attacker) => attacker.attackerInstanceId === attackerInstanceId,
              )
              const row = rows.find(
                (row) => (row.blockerInstanceId ?? 0) === candidate.blockerInstanceId,
              )
              if (
                !offered ||
                !attacker ||
                !row ||
                !available(offered.blockerInstanceId, scope.context()) ||
                !available(attackerInstanceId, scope.context())
              ) {
                return null
              }
              return {
                type: 'DeclareBlockersResp_097b',
                payload: {
                  declareBlockersResp: {
                    selectedBlockers: [
                      {
                        ...row,
                        attackerInstanceIds: [],
                        // A row names the blocker's whole selection, except that one
                        // attacker it does not block yet is added while it has room.
                        selectedAttackerInstanceIds: attacker.selected
                          ? offered.attackers
                              .filter(
                                (other) =>
                                  other.selected && other.attackerInstanceId !== attackerInstanceId,
                              )
                              .map((other) => other.attackerInstanceId)
                          : [attackerInstanceId],
                      },
                    ],
                  },
                },
              }
            }, 'request'),
          submit: () => scope.continue(() => completion(scope.context()), 'confirmation'),
        },
      }
    },
  }
}

export function blockersInstruction(prompt: BlockersPromptView): string {
  const selected = (prompt.blockers ?? []).filter((blocker) =>
    blocker.attackers.some((attacker) => attacker.selected),
  ).length
  return `${selected} ${selected === 1 ? 'blocker' : 'blockers'} assigned. Choose what each creature blocks, then submit.`
}
