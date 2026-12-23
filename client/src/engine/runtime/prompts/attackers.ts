import type { AttackersPromptView } from '@engine/state/gre-prompt-types'
import {
  attackCandidateView,
  attackOptionKey,
  damageRecipientIdentity,
  damageRecipientLabel,
} from '@engine/state/gre-candidates'
import type { RequiredAttack } from '@engine/state/gre-view-types'
import type { GREToClientMessage } from '@engine/generated/gre'
import { objectIsPhasedOut, objectLabel } from '@engine/state/gre-tables'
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
  // A row that must attack offers only the recipients that meet its requirement.
  // Name them when another attacker, or the same one by its own choice, has more.
  const everyRecipient = new Set(
    [...rows, ...(req.qualifiedAttackers ?? [])].flatMap((row) =>
      (row.legalDamageRecipients ?? []).map(damageRecipientIdentity),
    ),
  )
  const required = (context: PromptContext): RequiredAttack[] => {
    const unmet = new Set((req.attackWarnings ?? []).map((warning) => warning.instanceId ?? 0))
    const ids = new Set([
      ...rows.filter((row) => row.mustAttack).map((row) => row.attackerInstanceId ?? 0),
      ...unmet,
    ])
    return [...ids]
      .filter((id) => id > 0 && available(id, context))
      .map((id) => {
        const recipients =
          rows.find((row) => row.attackerInstanceId === id && row.mustAttack)
            ?.legalDamageRecipients ?? []
        return {
          attackerInstanceId: id,
          name: objectLabel(id, context.tables, context.cardMeta, 'Creature'),
          met: !unmet.has(id),
          recipients:
            recipients.length < everyRecipient.size
              ? recipients.map((recipient) => ({
                  ...(recipient.playerSystemSeatId ? { seatId: recipient.playerSystemSeatId } : {}),
                  name: damageRecipientLabel(
                    recipient,
                    context.viewerSeatId,
                    context.tables,
                    context.cardMeta,
                  ),
                }))
              : [],
        }
      })
  }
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
        required: required(context),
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
  const refusal = attackRefusal(prompt)
  if (refusal) {
    return refusal
  }
  const selected = (prompt.attackers ?? []).filter((attacker) => attacker.selected).length
  return `${selected} ${selected === 1 ? 'attacker' : 'attackers'} selected. Choose attackers, then submit.`
}

/** "must attack", and whom. `seatName` replaces the plain seat label where the table knows a better one. */
export function requiredAttackText(
  attack: RequiredAttack,
  seatName: (seatId: number) => string | undefined = () => undefined,
): string {
  const names = attack.recipients.map(
    ({ seatId, name }) => (seatId ? seatName(seatId) : undefined) ?? name,
  )
  return ['must attack', names.join(' or ')].filter(Boolean).join(' ')
}

/** The same on the card itself, short enough to tell two tokens of one name apart. */
export function requiredAttackLabel(
  attack: RequiredAttack,
  seatName?: (seatId: number) => string | undefined,
): string {
  const [only, other] = attack.recipients
  if (!only || other) {
    return 'Must attack'
  }
  const name = (only.seatId ? seatName?.(only.seatId) : undefined) ?? only.name
  return `Attack ${name}`
}

const MAX_REASONS = 3
const MAX_NAMES = 3

/** "Ox", "2 × Goblin and Ox", "Ox, Elk, Cat and 2 more". */
function creatureList(names: string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const all = [...counts].map(([name, count]) => ({
    text: count > 1 ? `${count} × ${name}` : name,
    count,
  }))
  const rest = all.slice(MAX_NAMES).reduce((sum, { count }) => sum + count, 0)
  const parts = [
    ...all.slice(0, MAX_NAMES).map(({ text }) => text),
    ...(rest ? [`${rest} more`] : []),
  ]
  const last = parts.pop()!
  return parts.length ? `${parts.join(', ')} and ${last}` : last
}

/** Why the declaration cannot be confirmed yet, or nothing when it can. */
export function attackRefusal(
  prompt: AttackersPromptView,
  seatName?: (seatId: number) => string | undefined,
): string | undefined {
  if (prompt.canSubmit !== false || prompt.waiting) {
    return undefined
  }
  const unmet = (prompt.required ?? []).filter((attack) => !attack.met)
  if (!unmet.length) {
    return 'This attack isn’t legal. Add or remove attackers, or change who they attack.'
  }
  // One sentence for everything with the same requirement.
  const reasons = new Map<string, string[]>()
  for (const attack of unmet) {
    const text = requiredAttackText(attack, seatName)
    reasons.set(text, [...(reasons.get(text) ?? []), attack.name])
  }
  const all = [...reasons]
  const rest = all.slice(MAX_REASONS).reduce((sum, [, names]) => sum + names.length, 0)
  return [
    ...all.slice(0, MAX_REASONS).map(([text, names]) => `${creatureList(names)} ${text}.`),
    ...(rest ? [`${rest} more must attack.`] : []),
  ].join(' ')
}
