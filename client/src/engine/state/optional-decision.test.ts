import { expect, test } from 'bun:test'
import { ParameterType, Visibility, type GREToClientMessage } from '../generated/gre'
import type { GreTables } from './gre-tables'
import { optionalActionPresentation } from './gre-view'
import { decodeOptionalDecision } from './optional-decision'

function offer(promptId: number, second?: number, recipientIds: number[] = []): GREToClientMessage {
  const card = (numberValue: number) => ({
    type: ParameterType.Number,
    parameterName: 'CardId',
    numberValue,
  })
  return {
    prompt: { promptId, parameters: second === undefined ? [card(40)] : [card(40), card(second)] },
    optionalActionMessage: { sourceId: 40, recipientIds },
  }
}

test('fixed and parameterized life gain have the same meaning and controls', () => {
  const tables: GreTables = { objects: new Map(), zones: new Map(), players: new Map() }
  for (const [id, amount] of [
    [1056, 1],
    [1191, 2],
    [1955, 3],
    [13172, 5],
  ] as const) {
    const message = offer(id, id === 13172 ? amount : undefined)
    expect(decodeOptionalDecision(message)).toEqual({ kind: 'gainLife', amount })
    expect(optionalActionPresentation(message, tables, new Map())).toMatchObject({
      title: `Gain ${amount} life?`,
      choiceLabels: { accept: `Gain ${amount} life`, decline: 'Don’t gain life' },
    })
  }
})

test('the same numeric slot may name a permanent visible only to the deciding seat', () => {
  const tables: GreTables = {
    objects: new Map([
      [5, { instanceId: 5, grpId: 7, visibility: Visibility.Private, viewers: [2] }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const meta = new Map([[7, { grpId: 7, name: 'Dreamcatcher' }]])
  const message = {
    ...offer(12211, 5, [5]),
    optionalActionMessage: { sourceId: 5, recipientIds: [5] },
  }
  expect(decodeOptionalDecision(message)).toEqual({ kind: 'sacrifice', recipientId: 5 })
  expect(optionalActionPresentation(message, tables, meta, 2).title).toBe('Sacrifice Dreamcatcher?')
  const other = optionalActionPresentation(message, tables, meta, 1)
  expect(other.title).toBe('Sacrifice this permanent?')
  expect(other.detail).not.toContain('Dreamcatcher')
  tables.objects.set(5, {
    instanceId: 5,
    grpId: 7,
    isFacedown: true,
    visibility: Visibility.Public,
  })
  expect(optionalActionPresentation(message, tables, meta, 2).title).toBe(
    'Sacrifice this permanent?',
  )
})

test('other families, unknown prompts and contradictory arguments fall back', () => {
  const badType = offer(13172, 5)
  badType.prompt!.parameters![1]!.type = ParameterType.NonLocalizedString
  for (const message of [
    { prompt: offer(1056).prompt, selectNReq: {} },
    offer(99999),
    offer(13172),
    offer(13172, 0),
    offer(13172, 5, [5]),
    offer(12211, 5, [6]),
    offer(1056, 5),
    badType,
  ]) {
    expect(decodeOptionalDecision(message)).toBeUndefined()
  }
})

test('payments, drawing, milling and discarding the hand share the optional decoder', () => {
  const tables: GreTables = { objects: new Map(), zones: new Map(), players: new Map() }
  for (const [message, title] of [
    [offer(1150), 'Pay 2 energy?'],
    [offer(8167, 4), 'Pay 4 life?'],
    [offer(1001), 'Draw a card?'],
    [offer(6356, 3), 'Draw 3 cards?'],
    [offer(9114), 'Mill 4 cards?'],
    [offer(14697, 5), 'Mill 5 cards?'],
    [offer(8606), 'Discard your hand?'],
  ] as const) {
    expect(optionalActionPresentation(message, tables, new Map()).title).toBe(title)
  }
  expect(decodeOptionalDecision(offer(8606, 5))).toBeUndefined()
  expect(decodeOptionalDecision(offer(1150, 3))).toBeUndefined()
})

test('the untap step asks whether to leave the permanent tapped', () => {
  const tables: GreTables = {
    objects: new Map([[40, { instanceId: 40, grpId: 8, visibility: Visibility.Public }]]),
    zones: new Map(),
    players: new Map(),
  }
  const meta = new Map([[8, { grpId: 8, name: 'The Blackstaff of Waterdeep' }]])
  expect(optionalActionPresentation(offer(137, undefined, [40]), tables, meta)).toMatchObject({
    title: 'Untap The Blackstaff of Waterdeep?',
    choiceLabels: { accept: 'Untap', decline: 'Leave tapped' },
  })
  expect(decodeOptionalDecision(offer(137))).toBeUndefined()
  expect(decodeOptionalDecision(offer(137, 5, [40]))).toBeUndefined()
})

test('tap and untap name the target even when the source is a different card', () => {
  const tables: GreTables = {
    objects: new Map([
      [40, { instanceId: 40, grpId: 8, visibility: Visibility.Public }],
      [5, { instanceId: 5, grpId: 7, visibility: Visibility.Public }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const meta = new Map([
    [7, { grpId: 7, name: 'Dreamcatcher' }],
    [8, { grpId: 8, name: 'Sewer-veillance Cam' }],
  ])
  expect(optionalActionPresentation(offer(13947, 5, [5]), tables, meta).title).toBe(
    'Tap Dreamcatcher?',
  )
  expect(optionalActionPresentation(offer(11874, 5, [5]), tables, meta).title).toBe(
    'Untap Dreamcatcher?',
  )
})
