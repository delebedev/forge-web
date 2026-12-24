import { expect, test } from 'bun:test'
import { openingHandBoard } from '../catalogue/fixtures'
import { createFixture } from '../catalogue/fixture-builder'
import { battlefield, handFace } from './cards'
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
  expect(handFace(held).manaCost).toBe('{1}{G}')
  expect(held.face.manaCost).toBe('{G}')
  state.legalActions.push({ ...offer, manaCost: '{2}{G}', hasAlternativeCost: true })
  expect(project(state, 'priority', '').hand[0]?.offeredCost).toBeUndefined()
  expect(growth.manaCost).toBe('{G}')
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

test('Select all works beside creatures that must attack one player', () => {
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

test('Select all sends each creature to the defender it must attack, not all at the player', () => {
  const { board } = createFixture(100)
  const state = board({})
  const row = (
    attackerInstanceId: number,
    damageRecipient: { type: number; playerSystemSeatId?: number; planeswalkerInstanceId?: number },
  ) => ({
    attackerInstanceId,
    optionIndex: attackerInstanceId,
    damageRecipient,
    damageRecipientKey: JSON.stringify(damageRecipient),
    damageRecipientName: 'Defender',
    name: 'Creature',
    grpId: 1,
    selected: false,
  })
  const player = { type: 1, playerSystemSeatId: 2 }
  const walker = { type: 2, planeswalkerInstanceId: 150 }
  const selectAll = (attackers: ReturnType<typeof row>[]) => {
    const view = {
      kind: 'attackers' as const,
      interactionKey: 1,
      message: '',
      canSubmit: false,
      attackers,
      required: attackers.map(({ attackerInstanceId }) => ({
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
      board: { ...state, prompt: view },
      commands: { binding: { kind: 'attackers', view, controls } },
    } as unknown as TableFrame)
    void table.editAttack()
    return sent
  }
  const split = [row(1, player), row(2, walker)]
  expect(selectAll(split)).toEqual([split])
  expect(selectAll([row(1, player), row(2, player)])).toEqual(['all'])
})
