import { ActionType, ZoneType } from '@engine/generated/gre'
import { layoutViews } from '@shared/cards/ComposedCardBody.stories.fixtures'
import { expect, test } from 'bun:test'
import { openingHandBoard } from '../catalogue/fixtures'
import { createFixture } from '../catalogue/fixture-builder'
import {
  battlefield,
  changedCost,
  card as tableCard,
  exileLabel,
  handFace,
  unpricedTax,
} from './cards'
import { createTable } from './engine'
import { project } from './projection'
import type { TableFrame } from './session'
import { turnDecision, turnFacts } from './turns'

test('only opening decisions replace the generic replay prompt with the deal', () => {
  const board = openingHandBoard()
  function replay() {
    const phase = turnDecision(board, 'replay')
    return project(board, phase, '', 0, undefined, true)
  }
  expect(replay()).toMatchObject({ phase: 'mulligan', recordedPrompt: null })
  const group = {
    kind: 'group' as const,
    interactionKey: 2,
    message: 'Group cards',
    groupCandidates: [],
    groupSpecs: [],
  }
  board.prompt = { ...group, mulliganBottom: 0 }
  expect(replay()).toMatchObject({ phase: 'bottom', recordedPrompt: null })
  board.prompt = group
  expect(replay()).toMatchObject({ phase: 'watch', recordedPrompt: group })
})

test('the hand reflects a single offered price and leaves multiple prices to the menu', () => {
  const { board, card, action } = createFixture(200)
  const growth = { ...card('Giant Growth'), manaCost: '{G}' }
  const offer = { ...action('Cast', { card: growth }), manaCost: '{1}{G}' }
  const state = board({ hand: [growth], legalActions: [offer] })
  const held = project(state, 'priority', '').hand[0]!
  expect(handFace(held)).toMatchObject({ manaCost: '{1}{G}', modifiedCost: true })
  expect(held.face.manaCost).toBe('{G}')
  state.legalActions.push({ ...offer, manaCost: '{2}{G}', hasAlternativeCost: true })
  expect(project(state, 'priority', '').hand[0]?.offeredCost).toBeUndefined()
  expect(growth.manaCost).toBe('{G}')
})

test('only a changed price marks the symbols, including an inactive commander', () => {
  const { board, card } = createFixture(220)
  const commander = {
    ...card('Arabella'),
    manaCost: '{R}{W}',
    inactiveCastCost: '{2}{W}{R}',
    commanderTax: 2,
  }
  const state = { ...board({}), commandZone: [commander] }
  const held = project(state, 'priority', '').outside[0]!
  expect(handFace(held)).toMatchObject({ manaCost: '{2}{W}{R}', modifiedCost: true })
  expect(held.face.manaCost).toBe('{R}{W}')
  expect(handFace({ ...held, offeredCost: '{W}{R}' }).modifiedCost).toBe(false)
})

test('a commander keeps its tax mark only while no price includes the tax', () => {
  const { board, card } = createFixture(230)
  const commander = { ...card('Arabella'), manaCost: '{R}{W}', commanderTax: 2 }
  const outside = (view: typeof commander & { inactiveCastCost?: string }) =>
    project({ ...board({}), commandZone: [view] }, 'priority', '').outside[0]!
  const unpriced = outside(commander)
  expect(handFace(unpriced).manaCost).toBe('{R}{W}')
  expect(unpricedTax(unpriced)).toBe(2)
  expect(unpricedTax(outside({ ...commander, inactiveCastCost: '{2}{R}{W}' }))).toBe(0)
  // A reduction can cancel the tax, so the price equals the printed cost.
  const reduced = outside({ ...commander, inactiveCastCost: '{R}{W}' })
  expect(unpricedTax(reduced)).toBe(0)
  expect(changedCost(reduced)).toBeUndefined()
  // The price of an ability is not the price of the commander.
  const offer = { cast: false, name: 'Arabella', label: 'Activate', cost: '{1}{G}' }
  expect(handFace({ ...unpriced, outsideOffer: offer }).manaCost).toBe('{R}{W}')
  expect(unpricedTax({ ...unpriced, outsideOffer: offer })).toBe(2)
  expect(unpricedTax({ ...unpriced, outsideOffer: { ...offer, cast: true } })).toBe(0)
})

test('a commander on the battlefield is named as one, unless it is face down', () => {
  const { card } = createFixture(240)
  const bear = card('Grizzly Bears', { pt: '2/2' })
  expect(tableCard({ ...bear, commander: true }).restrictions).toEqual(['Commander'])
  expect(tableCard(bear).restrictions).toEqual([])
  expect(tableCard({ ...bear, commander: true, faceDown: true }).restrictions).toEqual([])
})

test('a prepared creature and its spell name each other', () => {
  const { card } = createFixture(250)
  const page = card('Honorbound Page')
  const restrictions = (c: Partial<typeof page>) => tableCard({ ...page, ...c }).restrictions
  expect(restrictions({ prepared: { spell: "Forum's Favor" } })).toEqual([
    "Prepared · Forum's Favor",
  ])
  expect(restrictions({ prepared: {} })).toEqual(['Prepared'])
  expect(restrictions({ prepared: {}, faceDown: true })).toEqual([])
  expect(exileLabel({ kind: 'prepared', name: 'Honorbound Page' })).toBe(
    'Prepared spell · Honorbound Page',
  )
  expect(exileLabel({ kind: 'permission' })).toBe('Play permission')
  expect(exileLabel({ kind: 'linked', temporary: false })).toBe('Linked')
  expect(exileLabel({ kind: 'linked', temporary: true })).toBe('Temporary exile')
})

test('pile tops follow visibility and never substitute the next known card', () => {
  const { board, card } = createFixture(310)
  const bear = card('Grizzly Bears')
  const state = board({
    libraryTop: bear,
    opponentGraveyard: [card('Shock'), card('Forest')],
    exile: [{ ...card('Opt'), faceDown: true }],
  })
  const piles = () => project(state, 'priority', '').piles
  expect(piles().map((p) => p.top?.name)).toEqual([
    'Grizzly Bears',
    undefined,
    undefined,
    undefined,
    'Shock',
    undefined,
  ])
  state.libraryTop = null
  state.opponentGraveyard.shift()
  expect(piles().every((p) => !p.top)).toBe(true)
  expect(piles().find((p) => p.name === 'Exile' && p.own)?.cards[0]?.name).toBe('Face-down card')
})

test('pod attackers retain the name of their defending seat or permanent', () => {
  const { board, card } = createFixture(100)
  const attacking = (
    controllerSeatId: number,
    attackTargetId: number,
    attackTargetName?: string,
  ) => ({
    ...card('Goblin', { pt: '1/1', attacking: true }),
    controllerSeatId,
    attackTargetId,
    attackTargetName,
  })
  const state = board({
    battlefield: [attacking(1, 4)],
    opponentBattlefield: [attacking(3, 1), attacking(3, 4), attacking(3, 150, 'Jace')],
  })
  const field = battlefield(
    state,
    new Map([
      [1, 'You'],
      [4, 'Krenko, Mob Boss'],
    ]),
  )
  expect(field.blockers.map((c) => c.attackTarget)).toEqual(['Krenko, Mob Boss'])
  expect(field.attackers.map((c) => c.attackTarget)).toEqual(['You', 'Krenko, Mob Boss', 'Jace'])
})

test('All attack works beside creatures that must attack one player', () => {
  const { board } = createFixture(100)
  const option = (attackerInstanceId: number, seat: number) => ({
    attackerInstanceId,
    optionIndex: attackerInstanceId,
    damageRecipient: { type: 1 as const, playerSystemSeatId: seat },
    damageRecipientKey: '1:0:' + seat + ':0',
    damageRecipientName: 'Seat ' + seat,
    name: 'Creature',
    grpId: 1,
    selected: false,
  })
  const facts = (rows: [number, number[]][], required: number[]) => {
    const state = board({})
    state.prompt = {
      kind: 'attackers',
      interactionKey: 1,
      message: '',
      canSubmit: false,
      attackers: rows.flatMap(([id, seats]) => seats.map((seat) => option(id, seat))),
      required: required.map((attackerInstanceId) => ({
        attackerInstanceId,
        name: 'Creature',
        met: false,
        recipients: [],
      })),
    }
    return turnFacts(state)
  }
  // The rest share a defender choice, so they lead it.
  const mixed: [number, number[]][] = [
    [1, [2]],
    [2, [3]],
    [3, [2, 3, 4]],
    [4, [2, 3, 4]],
  ]
  expect(facts(mixed, [1, 2])).toMatchObject({
    canAttackAll: true,
    multipleDefenders: true,
    attackLead: 3,
  })
  expect(facts(mixed, []).canAttackAll).toBe(false)
  // Nothing is left to choose when each may only go one way.
  expect(facts(mixed.slice(0, 2), [1, 2])).toMatchObject({
    canAttackAll: true,
    multipleDefenders: false,
  })
})

/** The rows a declaration sends for a board of `attackers`, or 'all' for the shared default. */
function declaring(attackers: ReturnType<typeof attackRow>[], required: number[]) {
  const view = {
    kind: 'attackers' as const,
    interactionKey: 1,
    message: '',
    canSubmit: false,
    attackers,
    required: required.map((attackerInstanceId) => ({
      attackerInstanceId,
      name: 'Creature',
      met: false,
      recipients: [],
    })),
  }
  const sent: unknown[] = []
  const controls = { all: () => sent.push('all'), choose: (rows: unknown) => sent.push(rows) }
  const table = createTable()
  table.update({
    board: { ...createFixture(100).board({}), prompt: view },
    commands: { binding: { kind: 'attackers', view, controls } },
  } as unknown as TableFrame)
  return { table, sent }
}

function attackRow(
  attackerInstanceId: number,
  damageRecipient: { type: number; playerSystemSeatId?: number; planeswalkerInstanceId?: number },
) {
  return {
    attackerInstanceId,
    optionIndex: attackerInstanceId,
    damageRecipient,
    damageRecipientKey: JSON.stringify(damageRecipient),
    damageRecipientName: 'Defender',
    name: 'Creature',
    grpId: 1,
    selected: false,
  }
}

test('All attack sends each creature to the defender it must attack, not all at the player', () => {
  const player = { type: 1, playerSystemSeatId: 2 }
  const walker = { type: 2, planeswalkerInstanceId: 150 }
  const selectAll = (rows: ReturnType<typeof attackRow>[]) => {
    const { table, sent } = declaring(rows, [1, 2])
    void table.editAttack()
    return sent
  }
  const split = [attackRow(1, player), attackRow(2, walker)]
  expect(selectAll(split)).toEqual([split])
  expect(selectAll([attackRow(1, player), attackRow(2, player)])).toEqual(['all'])
})

test('a picked defender takes the free creatures, and the required ones go where they must', () => {
  const seat = (id: number, playerSystemSeatId: number) =>
    attackRow(id, { type: 1, playerSystemSeatId })
  const rows = [
    seat(1, 2),
    seat(2, 3),
    ...[3, 4].flatMap((id) => [2, 3, 4].map((s) => seat(id, s))),
  ]
  const picked = seat(3, 4).damageRecipientKey
  const { table, sent } = declaring(rows, [1, 2])
  void table.attack([1, 2, 3, 4], picked)
  expect(sent).toEqual([[seat(1, 2), seat(2, 3), seat(3, 4), seat(4, 4)]])
  // One creature on its own goes only where the player sends it.
  void table.attack([1], picked)
  expect(sent).toHaveLength(1)
})

test('the reason and the marks name each opponent so that no two read the same', () => {
  const { board } = createFixture(100)
  const state = board({})
  const seat = (seatId: number, commander: string) => ({
    player: { ...state.viewer, seatId, isViewer: seatId === 1, isActive: seatId === 1 },
    libraryTop: null,
    emblems: [],
    dungeon: null,
    dungeonCard: null,
    commanderNames: [commander],
    battlefield: [],
    commanders: [],
    hand: [],
    graveyard: [],
    exile: [],
  })
  const names = (...commanders: string[]) => {
    const scene = project(
      {
        ...state,
        seatBoards: ['Tajic', ...commanders].map((name, i) => seat(i + 1, name)),
        prompt: {
          kind: 'attackers',
          interactionKey: 1,
          message: '',
          canSubmit: false,
          attackers: [],
          required: [2, 3].map((seatId) => ({
            attackerInstanceId: 100 + seatId,
            name: 'Jubilation',
            met: false,
            recipients: [{ seatId, name: 'Seat ' + seatId }],
          })),
        },
      },
      'attack',
      '',
    )
    return [scene.refusal, ...[...scene.requirements.values()].map((r) => r.label)]
  }
  expect(names('Krenko, Mob Boss', 'Talrand, Sky Summoner')).toEqual([
    'Jubilation must attack Krenko. Jubilation must attack Talrand.',
    'Attack Krenko',
    'Attack Talrand',
  ])
  const bySeat = [
    'Jubilation must attack Seat 2. Jubilation must attack Seat 3.',
    'Attack Seat 2',
    'Attack Seat 3',
  ]
  expect(names('Krenko, Mob Boss', 'Krenko, Tin Street Kingpin')).toEqual(bySeat)
  expect(names('Krenko, Mob Boss', 'Krenko, Mob Boss')).toEqual(bySeat)
})

test('a required block reaches the table as a reason and a mark on each creature', () => {
  const { board } = createFixture(100)
  const refusal = 'Lions must block Colossal Dreadmaw.'
  const lions = { met: false, label: 'Must block' as const, text: 'must block Colossal Dreadmaw' }
  const dreadmaw = { met: false, label: 'Must be blocked' as const, text: 'must be blocked' }
  const bears = { met: true, label: 'Must block' as const, text: 'must block' }
  const scene = project(
    {
      ...board({}),
      prompt: {
        kind: 'blockers',
        interactionKey: 1,
        message: '',
        canSubmit: false,
        blockers: [],
        refusal,
        required: [
          { instanceId: 103, name: 'Lions', ...lions },
          { instanceId: 100, name: 'Colossal Dreadmaw', ...dreadmaw },
          { instanceId: 101, name: 'Grizzly Bears', ...bears },
        ],
      },
    },
    'block',
    '',
  )
  expect(scene.refusal).toBe(refusal)
  expect(scene.requirements.get(103)).toMatchObject(lions)
  expect(scene.requirements.get(100)).toMatchObject(dreadmaw)
  expect(scene.requirements.get(101)).toMatchObject(bears)
})

test('an outside Adventure tile shows the spell its single click casts, or both choices', () => {
  const { board, action } = createFixture(400)
  const giant = layoutViews.find((c) => c.faceLayout === 'Adventure')!
  const tile = (...types: ActionType[]) => {
    const legalActions = types.map((actionType) => ({
      ...action('Cast', { card: giant }),
      actionType,
      zoneType: ZoneType.Exile,
      manaCost: actionType === ActionType.CastAdventure ? '{1}{G}' : '{6}{G}',
    }))
    const state = {
      ...board({ legalActions }),
      nonHandActionCards: legalActions.map((action) => ({ action, card: giant })),
    }
    return handFace(project(state, 'priority', '').outside[0]!)
  }
  expect(tile(ActionType.CastAdventure)).toMatchObject({
    layout: 'ordinary',
    name: 'Fertile Footsteps',
    manaCost: '{1}{G}',
    modifiedCost: true,
  })
  expect(tile(ActionType.CastAdventure, ActionType.Cast)).toMatchObject({
    layout: 'split',
    mode: 'Adventure',
  })
  expect(tile(ActionType.Cast)).toMatchObject({
    layout: 'ordinary',
    name: 'Beanstalk Giant',
    rulesText: giant.rulesText,
  })
})
