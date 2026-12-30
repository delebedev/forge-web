import type { BlockersPromptView } from '@engine/state/gre-prompt-types'
import { blockCandidateView } from '@engine/state/gre-candidates'
import { BlockWarningType, type GREToClientMessage } from '@engine/generated/gre'
import type { RequiredBlock } from '@engine/state/gre-view-types'
import { objectIsPhasedOut, objectLabel } from '@engine/state/gre-tables'
import type { PromptContext, PromptFamily, PromptResponse } from './family'
import { requirementReasons } from './requirement-text'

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
  const warned = (type: BlockWarningType) =>
    (req.blockWarnings ?? [])
      .filter((warning) => warning.type === type)
      .map((warning) => warning.instanceId ?? 0)
  const insufficientBlockers = warned(BlockWarningType.InsufficientBlockers)
  const byAnyOne = warned(BlockWarningType.MustBeBlocked)
  const byAll = warned(BlockWarningType.MustBeBlockedByAll)
  const cannotBlockAlone = warned(BlockWarningType.CannotBlockAlone)
  // No type stands for a limit on how many creatures block: each one over it has an untyped warning.
  const overLimit = (req.blockWarnings ?? []).filter((warning) => !warning.type).length
  const requiredRows = rows.filter((row) => row.mustBlock)
  // A row with no room left does not list the attackers it could block instead.
  const mayOweBlock = (row: (typeof rows)[number], attacker: number) =>
    row.attackerInstanceIds?.length
      ? row.attackerInstanceIds.includes(attacker)
      : !row.selectedAttackerInstanceIds?.includes(attacker)
  // So whom a full row owes is certain only when a single attacker is left.
  const owes = (row: (typeof rows)[number], attackers: number[]) =>
    row.attackerInstanceIds?.length || attackers.length === 1
      ? attackers.filter((attacker) => mayOweBlock(row, attacker))
      : []
  /** Each creature that still has to block, and whom; an empty list means any attacker. */
  const owed = new Map<number, number[]>(
    warned(BlockWarningType.MustBlock).map((id) => {
      const row = rows.find((row) => row.blockerInstanceId === id)
      return [id, row ? owes(row, byAll) : []]
    }),
  )
  for (const attacker of byAnyOne) {
    const [only, other] = requiredRows.filter((row) => mayOweBlock(row, attacker))
    const id =
      !other && only && owes(only, byAnyOne).includes(attacker) ? only.blockerInstanceId : 0
    if (id) {
      owed.set(id, [...(owed.get(id) ?? []), attacker])
    }
  }
  const unblocked = [...new Set([...byAnyOne, ...byAll])]
  const required = (context: PromptContext): RequiredBlock[] => {
    const name = (id: number) => objectLabel(id, context.tables, context.cardMeta, 'Creature')
    const blocker = (id: number, met: boolean, attackers: number[] = []): RequiredBlock => ({
      instanceId: id,
      name: name(id),
      met,
      label: 'Must block',
      text: ['must block', attackers.map(name).join(' or ')].filter(Boolean).join(' '),
    })
    return [
      ...[...owed].map(([id, attackers]) => blocker(id, false, attackers)),
      ...unblocked.map((id): RequiredBlock => ({
        instanceId: id,
        name: name(id),
        met: false,
        label: 'Must be blocked',
        text: 'must be blocked',
      })),
      ...requiredRows
        .filter(
          (row) =>
            row.selectedAttackerInstanceIds?.length &&
            !byAnyOne.some((attacker) => mayOweBlock(row, attacker)),
        )
        .map((row) => row.blockerInstanceId ?? 0)
        .filter((id) => !owed.has(id))
        .map((id) => blocker(id, true)),
    ]
  }
  const requirementInstruction = (context: PromptContext) => {
    // An attacker needs its own sentence only when no creature's sentence names it.
    const said = new Set([...owed.values()].flat())
    return requirementReasons(
      required(context).filter((entry) => !entry.met && !said.has(entry.instanceId)),
      'must block or be blocked',
    )
  }
  const restrictionInstruction = (context: PromptContext) => {
    const blocking = rows.filter((row) => row.selectedAttackerInstanceIds?.length).length
    const text = blocking > 1 ? "can't block with only these creatures" : "can't block alone"
    const limit = blocking - overLimit
    return [
      requirementReasons(
        cannotBlockAlone.map((id) => ({
          name: objectLabel(id, context.tables, context.cardMeta, 'Creature'),
          text,
        })),
        "can't block",
      ),
      overLimit && `No more than ${limit} ${limit === 1 ? 'creature' : 'creatures'} can block.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  const warningInstruction = (context: PromptContext) =>
    [
      requirementInstruction(context),
      restrictionInstruction(context),
      ...insufficientBlockers.map((id) => {
        const attacker = candidates(context)
          .flatMap((blocker) => blocker.attackers)
          .find((candidate) => candidate.attackerInstanceId === id)
        return `${attacker?.name ?? 'An attacking creature'} needs more blockers. Assign more creatures to it or remove its block.`
      }),
    ]
      .filter(Boolean)
      .join(' ')
  const available = (id: number, context: PromptContext) => !objectIsPhasedOut(id, context.tables)
  const legal = (context: PromptContext) =>
    insufficientBlockers.length === 0 &&
    cannotBlockAlone.length === 0 &&
    overLimit === 0 &&
    unblocked.length === 0 &&
    owed.size === 0 &&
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
        awaitingEdit: context.waitingFor === 'request' || undefined,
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
        required: required(context),
        refusal: warningInstruction(context) || undefined,
        canSubmit: legal(context),
      }
      return {
        ...view,
        instruction: view.refusal || blockersInstruction({ ...view, waiting: context.waiting }),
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
          clear: () =>
            scope.continue(() => {
              const blocking = rows.filter((row) => row.selectedAttackerInstanceIds?.length)
              return blocking.length
                ? {
                    type: 'DeclareBlockersResp_097b',
                    payload: {
                      declareBlockersResp: {
                        selectedBlockers: blocking.map((row) => ({
                          ...row,
                          attackerInstanceIds: [],
                          selectedAttackerInstanceIds: [],
                        })),
                      },
                    },
                  }
                : null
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
