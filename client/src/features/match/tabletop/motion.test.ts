import { expect, test } from 'bun:test'
import { ZoneType } from '@engine/generated/gre'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PresentationMove } from '@engine/state/presentation-policy'
import { presentationZoneDuration } from '@engine/state/presentation-policy'
import { createFixture } from '../catalogue/fixture-builder'
import { transfers } from './motion'
import { arrivalStart } from './transfers'

const { action, board, land, card } = createFixture(9000)

function step(
  base: BoardSnapshot,
  seq: number,
  next: Partial<BoardSnapshot>,
  moves: PresentationMove[] = [],
) {
  return {
    ...base,
    ...next,
    presentation: {
      seq,
      lagging: false,
      hints: [],
      moves,
    },
  }
}

test('two identical departing cards use the public id changes for their different destinations', () => {
  const a = land('Island', { id: 81 })
  const b = { ...a, instanceId: 82 }
  const before = step(board({ battlefield: [a, b] }), 1, {})
  const move = { from: 'battlefield', fromOwnerSeatId: 1, toOwnerSeatId: 1, hidden: false } as const
  const after = step(
    before,
    2,
    { battlefield: [], graveyard: [{ ...a, instanceId: 83 }], exile: [{ ...b, instanceId: 84 }] },
    [
      { ...move, key: 'bury', to: 'graveyard', instanceId: 83, previousInstanceId: 82 },
      { ...move, key: 'banish', to: 'exile', instanceId: 84, previousInstanceId: 81 },
    ],
  )
  expect(transfers(before, after)).toMatchObject([
    { from: 82, zone: 'graveyard' },
    { from: 81, zone: 'exile' },
  ])
})

test('an exiled card travels under the permanent that holds it and back from there', () => {
  const bears = card('Grizzly Bears', { id: 91, owner: 'opponent' })
  const trap = card('Memory Trap', { id: 92 })
  const exiled = { ...bears, instanceId: 93 }
  const holding = { ...trap, exiledCards: [exiled] }
  const before = step(board({ battlefield: [trap], opponentBattlefield: [bears] }), 1, {})
  const move = { fromOwnerSeatId: 2, toOwnerSeatId: 2, hidden: false }
  const after = step(
    before,
    2,
    { battlefield: [holding], opponentBattlefield: [], opponentExile: [exiled] },
    [
      {
        ...move,
        key: 'exile',
        from: 'battlefield',
        to: 'exile',
        instanceId: 93,
        previousInstanceId: 91,
      },
    ],
  )
  expect(transfers(before, after)).toMatchObject([{ from: 91, to: 93, zone: 'exile' }])
  const returned = step(
    after,
    3,
    { battlefield: [], opponentBattlefield: [{ ...bears, instanceId: 94 }], opponentExile: [] },
    [
      {
        ...move,
        key: 'return',
        from: 'exile',
        to: 'battlefield',
        instanceId: 94,
        previousInstanceId: 93,
      },
    ],
  )
  expect(transfers(after, returned)).toMatchObject([{ from: 93, to: 94, zone: 'battlefield' }])
})

test('an exiled card its permanent offers for play travels to the exile pile', () => {
  const bears = card('Grizzly Bears', { id: 95, grpId: 9095 })
  const exiled = { ...bears, instanceId: 97 }
  const trap = card('Memory Trap', { id: 96 })
  const before = step(board({ battlefield: [trap, bears] }), 1, {})
  const after = step(before, 2, {
    battlefield: [{ ...trap, exiledCards: [exiled] }],
    exile: [exiled],
    nonHandActionCards: [
      { card: exiled, action: action('Cast', { card: exiled, zoneType: ZoneType.Exile }) },
    ],
  })
  const [route] = transfers(before, after)
  expect(route).toMatchObject({ from: 95, zone: 'exile' })
  expect(route).not.toHaveProperty('to')
})

test("the player's land travels from the hand piece to its lane", () => {
  const plains = land('Plains', { id: 9001 })
  const before = step(board({ hand: [plains] }), 1, {})
  const after = step(before, 2, { hand: [], battlefield: [plains] })
  expect(transfers(before, after)).toEqual([
    {
      from: plains.instanceId,
      to: plains.instanceId,
      zone: 'battlefield',
      own: true,
      duration: presentationZoneDuration('PlayLand'),
    },
  ])
})

// The presentation cursor can fold the land's own step into a later one, so
// neither a hint nor a move names it.
test("the opponent's land travels from their zones to their lane", () => {
  const mountain = land('Mountain', { id: 9002, owner: 'opponent' })
  const before = step(board(), 1, {})
  const after = step(before, 2, { opponentBattlefield: [mountain] })
  expect(transfers(before, after)).toEqual([
    {
      from: undefined,
      to: mountain.instanceId,
      zone: 'battlefield',
      own: false,
      duration: presentationZoneDuration('PlayLand'),
    },
  ])
})

test('a land put onto the battlefield from the library travels from that zone', () => {
  const forest = land('Forest', { id: 9003 })
  const before = step(board(), 1, {})
  const move: PresentationMove = {
    key: '2:9003:library:battlefield',
    instanceId: forest.instanceId,
    from: 'library',
    to: 'battlefield',
    fromOwnerSeatId: 1,
    toOwnerSeatId: 0,
    card: forest,
    hidden: false,
  }
  const after = step(before, 2, { battlefield: [forest] }, [move])
  expect(transfers(before, after)).toMatchObject([
    { to: forest.instanceId, own: true, zone: 'battlefield' },
  ])
})

test('a resolving permanent leaves its arrival to the stack and the lane stays still', () => {
  const bear = card('Grizzly Bears', { id: 9004, pt: '2/2' })
  const forest = land('Forest', { id: 9005 })
  const before = step(board({ battlefield: [forest] }), 1, { stack: [bear], stackCount: 1 })
  const resolved = step(before, 2, { stack: [], stackCount: 0, battlefield: [forest, bear] }, [
    {
      key: '2:9004:stack:battlefield',
      instanceId: bear.instanceId,
      from: 'stack',
      to: 'battlefield',
      fromOwnerSeatId: 0,
      toOwnerSeatId: 0,
      card: bear,
      category: 'Resolve',
      hidden: false,
    },
  ])
  expect(transfers(before, resolved)).toEqual([])
})

test("the player's land keeps its hand-card identity when the engine gives it a new id", () => {
  const inHand = land('Plains', { id: 9006, grpId: 77 })
  const played = { ...inHand, instanceId: 9007 }
  const before = step(board({ hand: [inHand] }), 1, {})
  const after = step(before, 2, { hand: [], battlefield: [played] })
  expect(transfers(before, after)).toMatchObject([
    { from: inHand.instanceId, to: played.instanceId, own: true, zone: 'battlefield' },
  ])
})

test('a creature returned from the graveyard travels from that zone', () => {
  const bear = card('Grizzly Bears', { id: 9008, pt: '2/2' })
  const before = step(board({ graveyard: [bear] }), 1, {})
  const after = step(before, 2, { graveyard: [], battlefield: [bear] }, [
    {
      key: '2:9008:graveyard:battlefield',
      instanceId: bear.instanceId,
      from: 'graveyard',
      to: 'battlefield',
      fromOwnerSeatId: 0,
      toOwnerSeatId: 0,
      card: bear,
      hidden: false,
    },
  ])
  expect(transfers(before, after)).toMatchObject([
    { to: bear.instanceId, own: true, zone: 'battlefield' },
  ])
})

test('an arrival from a hand piece starts at the hand piece size', () => {
  const from = { x: 0, y: 0, z: 0, w: 100, h: 140, yaw: 0, fit: 1.1 }
  const to = { ...from, w: 70, h: 98, fit: 1 }
  const entry = { start: 0, duration: 300, from, to, token: false }
  expect(arrivalStart({ ...entry, width: 100 }, 70).fit).toBeCloseTo((1.1 * 100) / 70)
  expect(arrivalStart(entry, 70)).toBe(from)
})
