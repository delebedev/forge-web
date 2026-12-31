import { expect, test } from 'bun:test'
import { Phase } from '@engine/generated/gre'
import { splitDefenceBoard } from '../catalogue/prompt-kinds-fixture'
import { tableBoard } from '../catalogue/table-fixtures'
import { attackRoutes } from './attack-routes'
import { combatSummary } from './combat-summary'
import { project } from './projection'

test('a split draft keeps the unblocked attacks and a dashed route only for the blocked trampler', () => {
  const scene = project(splitDefenceBoard(), 'block', '')
  const [giant, dinosaur, goblin, wurm] = scene.attackers
  expect(attackRoutes(scene)).toEqual([
    { from: dinosaur!.id, to: 'self', kind: 'trample', own: false },
    { from: goblin!.id, to: 'self', kind: 'attack', own: false },
    { from: wurm!.id, to: 'self', kind: 'attack', own: false },
  ])
  expect(combatSummary(scene).map((row) => row.text)).toEqual([
    'Colossal Dreadmaw · 1 blocker · Trample',
    'Raging Goblin · Unblocked',
    'Craw Wurm · Unblocked',
    'Hill Giant · 2 blockers',
  ])
  expect(combatSummary(scene).at(-1)?.settled).toBe(true)

  // The current draft takes precedence over a previous assignment on the object.
  const attackers = [
    { ...giant!, view: { ...giant!.view, blocked: true } },
    dinosaur!,
    goblin!,
    wurm!,
  ]
  const pairs = scene.pairs.filter(([, to]) => to !== giant!.id)
  expect(attackRoutes({ ...scene, attackers, pairs })[0]).toMatchObject({
    from: giant!.id,
    kind: 'attack',
  })
})

test('a removed blocker does not reopen a confirmed ordinary attack and granted trample retains the target', () => {
  const scene = project(splitDefenceBoard('skipped'), 'priority', '')
  const [giant, dinosaur, ...others] = scene.attackers
  const target = 700
  const attackers = [
    { ...giant!, view: { ...giant!.view, blocked: true } },
    {
      ...dinosaur!,
      attackTargetId: target,
      keywords: [],
      granted: ['Trample'],
      view: { ...dinosaur!.view, blocked: true, activeTrample: true as const },
    },
    ...others,
  ]
  expect(attackRoutes({ ...scene, attackers })).toEqual([
    { from: dinosaur!.id, to: target, kind: 'trample', own: false },
    ...others.map(({ id }) => ({ from: id, to: 'self', kind: 'attack', own: false }) as const),
  ])
  expect(combatSummary({ ...scene, attackers })).toContainEqual({
    text: 'Hill Giant · Blocked',
    settled: true,
  })
})

test('a printed trample mark alone does not give a blocked creature another route', () => {
  const scene = project(splitDefenceBoard(), 'block', '')
  const attackers = scene.attackers.map((card) => ({
    ...card,
    view: { ...card.view, activeTrample: undefined },
  }))
  const dinosaur = attackers.find((card) => card.name === 'Colossal Dreadmaw')!
  expect(dinosaur.keywords).toContain('Trample')
  expect(attackRoutes({ ...scene, attackers }).some(({ from }) => from === dinosaur.id)).toBe(false)
  expect(combatSummary({ ...scene, attackers })).toContainEqual({
    text: 'Colossal Dreadmaw · 1 blocker',
    settled: true,
  })
})

test('an attack keeps its destination when there is no block picker', () => {
  const scene = project(splitDefenceBoard('skipped'), 'priority', '')
  expect(scene.promptKind).toBeUndefined()
  expect(attackRoutes(scene)).toEqual(
    scene.attackers.map(
      ({ id }) => ({ from: id, to: 'self', kind: 'attack', own: false }) as const,
    ),
  )
})

test('the default route for your own duel attack stays implicit', () => {
  const scene = project(splitDefenceBoard('skipped'), 'priority', '')
  const [creature] = scene.blockers
  const ownAttacker = { ...creature!, attacking: true, attackTargetId: scene.opponentSeatId }
  expect(attackRoutes({ ...scene, attackers: [], blockers: [ownAttacker] })).toEqual([])
})

test('matching threats share a summary row and keep their individual routes', () => {
  const scene = project(splitDefenceBoard('crowded'), 'block', '')
  const soldiers = scene.attackers.filter(({ name }) => name === 'Soldier').map(({ id }) => id)
  expect(soldiers).toHaveLength(6)
  expect(combatSummary(scene).map(({ text }) => text)).toContain('Soldier ×6 · Unblocked')
  expect(attackRoutes(scene).filter((route) => soldiers.includes(route.from))).toHaveLength(6)

  const attackers = scene.attackers.map((card) =>
    soldiers.slice(0, 2).includes(card.id)
      ? { ...card, attackTargetId: 700, attackTarget: 'Liliana of the Veil' }
      : card,
  )
  const divided = combatSummary({ ...scene, attackers }).map(({ text }) => text)
  expect(divided).toContain('Soldier ×2 · Unblocked → Liliana of the Veil')
  expect(divided).toContain('Soldier ×4 · Unblocked → You')
})

test('attacks at a friends table point at their own recipients', () => {
  const board = tableBoard({ active: 2, phase: Phase.Combat })
  const seatBoards = board.seatBoards!.map((seat) => {
    if (seat.player.seatId !== 2) {
      return seat
    }
    const [creature] = seat.battlefield
    return {
      ...seat,
      battlefield: [
        { ...creature!, attacking: true, attackTargetId: 3 },
        { ...creature!, instanceId: 210, attacking: true, attackTargetId: board.viewerSeatId },
      ],
    }
  })
  const scene = project({ ...board, seatBoards, stepName: 'DeclareBlock' }, 'priority', '')
  expect(attackRoutes(scene)).toEqual([
    { from: 102, to: 3, kind: 'attack', own: false },
    { from: 210, to: 'self', kind: 'attack', own: false },
  ])
  expect(combatSummary(scene).map(({ text }) => text)).toEqual(['Grizzly Bears · Unblocked'])
})
