import { ParameterType, ZoneType, type GREToClientMessage } from '../generated/gre'
import { OPTIONAL_PROMPTS } from '../generated/optional-prompts'
import { objectVisibleToViewer } from './gre-zone-queries'
import { objectZoneType, type GreTables } from './gre-tables'

export function visibleDecisionObject(id: number, tables: GreTables, viewerSeatId: number) {
  const card = tables.objects.get(id)
  if (!card || card.isFacedown) {
    return
  }
  if (card.visibility != null) {
    return objectVisibleToViewer(card, viewerSeatId) ? card : undefined
  }
  // Older messages omit visibility on public objects.
  const zone = tables.zones.get(card.zoneId ?? 0)?.type ?? objectZoneType(id, tables)
  if (zone === ZoneType.Library || zone === ZoneType.Hand || zone === ZoneType.Sideboard) {
    return
  }
  return card
}

/** Both a count and a card arrive as a numeric CardId in slot two. Only a card can be a recipient. */
export function decodeOptionalDecision(message: GREToClientMessage) {
  const request = message.optionalActionMessage
  const prompt = message.prompt
  if (!request || !prompt) {
    return
  }
  const shape = OPTIONAL_PROMPTS.get(prompt.promptId ?? 0)
  if (!shape) {
    return
  }

  const recipients = request.recipientIds ?? []
  if ('amount' in shape && shape.amount !== 'parameter') {
    if (recipients.length || prompt.parameters?.[1]) {
      return
    }
    return { kind: shape.kind, amount: shape.amount }
  }

  const parameter = prompt.parameters?.[1]
  if (parameter?.type !== ParameterType.Number || parameter.parameterName !== 'CardId') {
    return
  }
  const second = parameter.numberValue ?? 0
  if (!Number.isSafeInteger(second) || second < 1) {
    return
  }
  if ('amount' in shape) {
    if (recipients.length) {
      return
    }
    return { kind: shape.kind, amount: second }
  }
  // Older messages can omit the recipient list.
  if (recipients.length && (recipients.length !== 1 || recipients[0] !== second)) {
    return
  }
  return { kind: shape.kind, recipientId: second }
}

export function optionalDecisionQuestion(
  message: GREToClientMessage,
  visibleName: (id: number) => string | undefined,
): { title: string; choiceLabels: { accept: string; decline: string } } | undefined {
  const decision = decodeOptionalDecision(message)
  if (!decision) {
    return
  }
  switch (decision.kind) {
    case 'gainLife': {
      const action = `Gain ${decision.amount} life`
      return { title: `${action}?`, choiceLabels: { accept: action, decline: 'Don’t gain life' } }
    }
    case 'sacrifice': {
      const name = visibleName(decision.recipientId)
      return {
        title: `Sacrifice ${name || 'this permanent'}?`,
        choiceLabels: { accept: 'Sacrifice', decline: 'Don’t sacrifice' },
      }
    }
  }
}
