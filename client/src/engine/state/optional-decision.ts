import { CardMechanicType, ParameterType, type GREToClientMessage } from '../generated/gre'
import { OPTIONAL_PROMPTS } from '../generated/prompt-catalog'
import { promptCardId } from './gre-tables'

/** A numeric CardId in slot two can be a count or a recipient. The untap step uses slot one. */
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
  if (shape.kind === 'untapForTurn') {
    const recipientId = recipients[0]
    if (
      recipients.length === 1 &&
      recipientId &&
      recipientId > 0 &&
      request.sourceId === recipientId &&
      request.optionalActionTypes?.length === 1 &&
      request.optionalActionTypes[0] === CardMechanicType.UntapPermanent &&
      prompt.parameters?.length === 1 &&
      promptCardId(prompt) === recipientId
    ) {
      return { kind: shape.kind, recipientId }
    }
    return
  }
  if (shape.argument === 'none') {
    if (recipients.length || prompt.parameters?.[1]) {
      return
    }
    return { kind: shape.kind }
  }
  if (shape.argument === 'amount' && shape.amount !== 'parameter') {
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
  if (shape.argument === 'amount') {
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
  sourceName: string,
):
  | {
      title: string
      detail?: string
      choiceLabels: { accept: string; decline: string }
      untapTargetId?: number
    }
  | undefined {
  const decision = decodeOptionalDecision(message)
  if (!decision) {
    return
  }
  function question(title: string, accept: string, decline: string) {
    return { title, choiceLabels: { accept, decline } }
  }
  switch (decision.kind) {
    case 'payMana':
      return question('Pay the mana cost?', 'Pay', 'Don’t pay')
    case 'searchBasicLand':
      return question('Search your library for a basic land card?', 'Search', 'Don’t search')
    case 'searchBasicLands':
      return question('Search your library for basic land cards?', 'Search', 'Don’t search')
    case 'searchCreature':
      return question('Search your library for a creature card?', 'Search', 'Don’t search')
    case 'searchCard':
      return question('Search your library for a card?', 'Search', 'Don’t search')
    case 'copySpell':
      return question('Copy that spell?', 'Copy spell', 'Don’t copy')
    case 'copyAbility':
      return question('Copy that ability?', 'Copy ability', 'Don’t copy')
    case 'copyIt':
      return question('Copy it?', 'Copy', 'Don’t copy')
    case 'exileTopCard':
      return question('Exile the top card of your library?', 'Exile', 'Don’t exile')
    case 'revealFromTop':
      return question('Reveal cards from the top of your library?', 'Reveal', 'Don’t reveal')
    case 'revealThatCard':
      return question(
        `Reveal ${visibleName(decision.recipientId) || 'that card'}?`,
        'Reveal',
        'Don’t reveal',
      )
    case 'returnCreatureToHand':
      return question(
        'Return the targeted creature card from your graveyard to your hand?',
        'Return to hand',
        'Don’t return',
      )
    case 'returnCardToHand':
      return question(
        'Return the targeted card from your graveyard to your hand?',
        'Return to hand',
        'Don’t return',
      )
    case 'returnArtifactToHand':
      return question(
        'Return the targeted artifact card from your graveyard to your hand?',
        'Return to hand',
        'Don’t return',
      )
    case 'repeatProcess':
      return question('Repeat this process?', 'Repeat', 'Stop')
    case 'shuffle':
      return {
        ...question('Shuffle the library?', 'Shuffle', 'Keep order'),
        detail: 'Keep the chosen order if you skip the shuffle.',
      }
    case 'returnInsteadOfLearning':
      return question(
        `Return ${sourceName || 'this card'} to the battlefield instead of learning?`,
        'Return to battlefield',
        'Learn',
      )
    case 'plusOneCounters': {
      const counters =
        decision.amount === 1 ? 'a +1/+1 counter' : `${decision.amount} +1/+1 counters`
      return question(
        `Put ${counters} on ${sourceName || 'this card'}?`,
        'Put counters',
        'Don’t put counters',
      )
    }
    case 'exileIt':
      return question(
        `Exile ${visibleName(decision.recipientId) || 'this card'}?`,
        'Exile',
        'Don’t exile',
      )
    case 'putItIntoGraveyard':
      return question(
        `Put ${visibleName(decision.recipientId) || 'this card'} into your graveyard?`,
        'Put in graveyard',
        'Don’t move',
      )
    case 'transformIt':
      return question(
        `Transform ${visibleName(decision.recipientId) || 'this card'}?`,
        'Transform',
        'Don’t transform',
      )
    case 'returnItselfToHand':
    case 'returnItToHand':
      return question(
        `Return ${visibleName(decision.recipientId) || 'this card'} to its owner’s hand?`,
        'Return to hand',
        'Don’t return',
      )
    case 'gainLife': {
      const action = `Gain ${decision.amount} life`
      return question(`${action}?`, action, 'Don’t gain life')
    }
    case 'payLife':
    case 'payEnergy': {
      const action = `Pay ${decision.amount} ${decision.kind === 'payLife' ? 'life' : 'energy'}`
      return question(`${action}?`, action, 'Don’t pay')
    }
    case 'draw':
    case 'mill': {
      const cards = decision.amount === 1 ? 'a card' : `${decision.amount} cards`
      return decision.kind === 'draw'
        ? question(`Draw ${cards}?`, 'Draw', 'Don’t draw')
        : question(`Mill ${cards}?`, 'Mill', 'Don’t mill')
    }
    case 'discardHand':
      return question('Discard your hand?', 'Discard hand', 'Keep hand')
    case 'sacrifice':
      return question(
        `Sacrifice ${visibleName(decision.recipientId) || 'this permanent'}?`,
        'Sacrifice',
        'Don’t sacrifice',
      )
    case 'tap':
    case 'untap': {
      const target = visibleName(decision.recipientId) || 'this permanent'
      return decision.kind === 'tap'
        ? question(`Tap ${target}?`, 'Tap', 'Don’t tap')
        : question(`Untap ${target}?`, 'Untap', 'Don’t untap')
    }
    case 'untapForTurn':
      return {
        ...question(
          `Untap ${visibleName(decision.recipientId) || 'this permanent'}?`,
          'Untap',
          'Leave tapped',
        ),
        detail: '',
        untapTargetId: decision.recipientId,
      }
  }
}
