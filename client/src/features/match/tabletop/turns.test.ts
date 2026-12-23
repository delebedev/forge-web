import { expect, test } from 'bun:test'
import { openingHandBoard } from '../catalogue/fixtures'
import { createFixture } from '../catalogue/fixture-builder'
import { battlefield, handFace } from './cards'
import { project } from './projection'
import { turnDecision } from './turns'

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
