import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { type CardView, type LegalAction } from '@engine/state/gre-view-types'
import { companionOffer } from '@engine/state/gre-labels'
import { ZoneType } from '@engine/generated/gre'
export type NonHandActionEntry = {
  card: CardView
  zone: 'Companion' | 'Graveyard' | 'Exile' | 'Command zone' | 'Library top' | 'Opponent hand'
  zoneType: number
  actions: LegalAction[]
}

function entryKey(entry: NonHandActionEntry): string {
  return `${entry.zoneType}:${entry.card.instanceId}`
}

type NonHandActionBoard = Pick<BoardSnapshot, 'nonHandActionCards'> & {
  companion?: CardView
  commandZone?: CardView[]
  preparedSpells?: CardView[]
  playableHeldCards?: CardView[]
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
  // These stay in view while no action is offered, such as during another spell.
  if (board.companion) {
    const entry: NonHandActionEntry = {
      card: board.companion,
      zone: 'Companion',
      zoneType: ZoneType.Sideboard,
      actions: [],
    }
    entries.set(entryKey(entry), entry)
  }
  const standing = [
    ...(board.commandZone ?? []).map((card) => ({ card, zoneType: ZoneType.Command })),
    ...[...(board.preparedSpells ?? []), ...(board.playableHeldCards ?? [])].map((card) => ({
      card,
      zoneType: ZoneType.Exile,
    })),
  ]
  for (const { card, zoneType } of standing) {
    const entry = { card, zone: zoneLabel(zoneType)!, zoneType, actions: [] }
    entries.set(entryKey(entry), entry)
  }

  for (const { action, card } of board.nonHandActionCards) {
    const zone =
      action.zoneType === ZoneType.Sideboard && companionOffer(action)
        ? 'Companion'
        : zoneLabel(action.zoneType)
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
