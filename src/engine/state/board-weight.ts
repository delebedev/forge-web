import { GameObjectType, ZoneType } from '../generated/gre'
import type { GreTables } from './gre-tables'
import { battlefieldSeat } from './gre-zone-queries'

/** How many permanents the battlefield holds, and how many of them are tokens, by side. */
export type BoardWeight = {
  permanents: number
  tokens: number
  /** Permanents the viewer controls. */
  ownPermanents: number
  /** Tokens the viewer controls. */
  ownTokens: number
}

/** Counts the battlefield the page holds; public objects only, so both seats count the same. */
export function boardWeight(tables: GreTables, viewerSeatId: number): BoardWeight {
  const weight: BoardWeight = { permanents: 0, tokens: 0, ownPermanents: 0, ownTokens: 0 }
  for (const zone of tables.zones.values()) {
    if (zone.type !== ZoneType.Battlefield) {
      continue
    }
    for (const id of zone.objectInstanceIds) {
      const object = tables.objects.get(id)
      if (!object || object.type === GameObjectType.Ability) {
        continue
      }
      const token = object.type === GameObjectType.Token
      const own = battlefieldSeat(object) === viewerSeatId
      weight.permanents += 1
      weight.tokens += token ? 1 : 0
      weight.ownPermanents += own ? 1 : 0
      weight.ownTokens += own && token ? 1 : 0
    }
  }
  return weight
}
