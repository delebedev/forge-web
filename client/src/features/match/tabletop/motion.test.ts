import { expect, test } from 'bun:test'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PresentationMove } from '@engine/state/presentation-policy'
import { presentationZoneDuration } from '@engine/state/presentation-policy'
import { createFixture } from '../catalogue/fixture-builder'
import { transfers } from './motion'

const { board, land, card } = createFixture(9000)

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
