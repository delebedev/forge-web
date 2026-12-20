import { expect, it } from 'bun:test'
import { GameObjectType, ZoneType } from '../generated/gre'
import { boardWeight } from './board-weight'
import { applyGsmToTables, type GreTables } from './gre-tables'

const empty: GreTables = { objects: new Map(), zones: new Map(), players: new Map() }

it('counts permanents and tokens by controller, battlefield only', () => {
  const tables = applyGsmToTables(empty, {
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101, 102, 103, 104] },
      { zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [200] },
    ],
    gameObjects: [
      { instanceId: 100, type: GameObjectType.Card, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 101, type: GameObjectType.Token, ownerSeatId: 1, controllerSeatId: 1 },
      // Stolen: the controller decides the side.
      { instanceId: 102, type: GameObjectType.Token, ownerSeatId: 1, controllerSeatId: 2 },
      { instanceId: 103, type: GameObjectType.Card, ownerSeatId: 2 },
      { instanceId: 104, type: GameObjectType.Ability, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 200, type: GameObjectType.Card, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })

  expect(boardWeight(tables, 1)).toEqual({
    permanents: 4,
    tokens: 2,
    ownPermanents: 2,
    ownTokens: 1,
  })
  expect(boardWeight(tables, 2)).toEqual({
    permanents: 4,
    tokens: 2,
    ownPermanents: 2,
    ownTokens: 1,
  })
  expect(boardWeight(empty, 1)).toEqual({
    permanents: 0,
    tokens: 0,
    ownPermanents: 0,
    ownTokens: 0,
  })
})
