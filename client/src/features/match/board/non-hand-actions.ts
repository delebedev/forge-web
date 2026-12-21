import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { type CardView, type LegalAction } from '@engine/state/gre-view-types'
import { ZoneType } from '@engine/generated/gre'
export type NonHandActionEntry = {
  card: CardView
  zone: 'Graveyard' | 'Exile' | 'Command zone' | 'Library top' | 'Opponent hand'
  zoneType: number
  actions: LegalAction[]
}

function entryKey(entry: NonHandActionEntry): string {
  return `${entry.zoneType}:${entry.card.instanceId}`
}

type NonHandActionBoard = Pick<BoardSnapshot, 'nonHandActionCards'> & {
  commandZone?: CardView[]
}

function zoneLabel(zoneType: number): NonHandActionEntry['zone'] | null {
  return zoneType === ZoneType.Graveyard
    ? 'Graveyard'
    : zoneType === ZoneType.Exile
      ? 'Exile'
      : zoneType === ZoneType.Command
        ? 'Command zone'
        : zoneType === ZoneType.Library
          ? 'Library top'
          : zoneType === ZoneType.Hand
            ? 'Opponent hand'
            : null
}

export function nonHandActionEntries(board: NonHandActionBoard): NonHandActionEntry[] {
  const entries = new Map<string, NonHandActionEntry>()
  const commandZone = board.commandZone ?? []
  for (const card of commandZone) {
    entries.set(entryKey({ card, zone: 'Command zone', zoneType: ZoneType.Command, actions: [] }), {
      card,
      zone: 'Command zone',
      zoneType: ZoneType.Command,
      actions: [],
    })
  }

  for (const { action, card } of board.nonHandActionCards) {
    const zone = zoneLabel(action.zoneType)
    if (!zone) {
      continue
    }
    const key = entryKey({ card, zone, zoneType: action.zoneType, actions: [] })
    const entry = entries.get(key)
    if (entry) {
      entry.actions.push(action)
    } else {
      entries.set(key, { card, zone, zoneType: action.zoneType, actions: [action] })
    }
  }
  return [...entries.values()]
}
